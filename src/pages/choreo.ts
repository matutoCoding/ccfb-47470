/** 页面 4：飞行编排工作台 —— 关键帧编辑、绳长反解、3D 预演、实时间距、急停估算、时间轴。 */
import { h, button, numberField, textField, badge, clear } from '../ui/dom';
import { store } from '../app/store';
import { StageScene } from '../three/StageScene';
import { getTrajectory } from '../core/rigging';
import { checkAtTime, clearanceTimeline, type PairClearance } from '../core/collision';
import { estimateActorSwing, type SwingEstimate } from '../core/swing';
import { SAFETY_LIMITS, type Keyframe, type Vec3 } from '../core/types';
import { deg2rad, rad2deg } from '../core/math3d';
import { drawLineChart } from '../ui/charts';
import { toast } from '../ui/toast';

export function mountChoreoPage(root: HTMLElement): () => void {
  const project = store.project;
  const duration = project.show.duration;
  let selectedActorId = project.show.actors[0]?.id ?? 'ac-a';
  let selectedKfIndex = 0;
  let time = 0;
  let playing = true;
  let speed = 1;
  let loop = true;
  let raf = 0;
  let lastTs = performance.now();
  let panelAcc = 0;
  let chartAcc = 0;
  let clearCurve: Array<{ t: number; clearance: number }> | null = null;
  let swingResults: SwingEstimate[] | null = null;
  let disposed = false;

  /* ---------- DOM 骨架 ---------- */
  const statusChip = h('div', { class: 'flex', style: { gap: '8px' } });
  const timeLabel = h('span', { class: 't-time mono', text: `0.00 / ${duration.toFixed(1)} s` });
  const playBtn = button('⏸ 暂停', () => togglePlay(), { kind: 'primary' });
  const stopBtn = button('⏹', () => { playing = false; time = 0; syncTransport(); scene?.setTime(0); }, { kind: 'sm', title: '停止并回到起点' });
  const scrub = h('input', { type: 'range', class: 'scrub', min: '0', max: String(duration), step: '0.01', value: '0',
    on: { input: () => { time = parseFloat((scrub as HTMLInputElement).value); timeLabel.textContent = `${time.toFixed(2)} / ${duration.toFixed(1)} s`; scene?.setTime(time); } } }) as HTMLInputElement;
  const speedGroup = h('div', { class: 'btn-group' }, [0.5, 1, 2].map((s) =>
    button(`${s}×`, () => { speed = s; syncSpeedButtons(); }, { kind: 'sm' })));
  const loopBtn = button('🔁 循环', () => { loop = !loop; syncLoop(); }, { kind: 'sm' });

  const actorTabs = h('div', { class: 'flex', style: { gap: '8px', flexWrap: 'wrap' } });
  const kfListHost = h('div', { class: 'kf-list' });
  const kfEditorHost = h('div');
  const clearHost = h('div', { class: 'clear-list' });
  const minBadgeHost = h('div');
  const chartCanvas = h('canvas', { class: 'chart-box', style: { height: '120px' } }) as HTMLCanvasElement;
  const swingHost = h('div', { class: 'small' });

  const stageHost = h('div', { style: { position: 'absolute', inset: '0' } });
  const viewport = h('div', { class: 'wb-viewport' }, [
    stageHost,
    h('div', { class: 'wb-overlay-tl' }, [statusChip]),
    h('div', { class: 'wb-overlay-tr' }, [
      button('全景', () => scene?.resetCamera(), { kind: 'sm' }),
      button('台口', () => scene?.setCamera([0, 6.2, 15], [0, 5.2, -3]), { kind: 'sm' }),
      button('侧视', () => scene?.setCamera([19, 7.5, -1.5], [0, 5, -3]), { kind: 'sm' }),
    ]),
    h('div', { class: 'wb-hint', text: '左键拖拽关键帧球可改 X/Z · 滚轮缩放 · 右键旋转 · 中键平移' }),
  ]);

  const left = h('aside', { class: 'wb-left' }, [
    section('演员', actorTabs),
    section('关键帧编排', h('div', {}, [
      h('div', { class: 'flex mb-8', style: { justifyContent: 'space-between' } }, [
        h('span', { class: 'small muted', text: '点击列表或 3D 中的关键帧球选中' }),
        h('div', { class: 'flex', style: { gap: '6px' } }, [
          button('＋ 在当前时刻加帧', () => addKeyframeAtTime(), { kind: 'sm', icon: '＋' }),
          button('删除选中帧', () => deleteSelectedKeyframe(), { kind: 'sm' }),
        ]),
      ]),
      kfListHost,
      h('div', { class: 'divider' }),
      kfEditorHost,
    ])),
    section('实时间距校核（绳 × 灯杆/布景/结构）', h('div', {}, [
      h('div', { class: 'flex mb-8', style: { justifyContent: 'space-between' } }, [minBadgeHost, h('span', { class: 'small muted', text: `警告线 ${(SAFETY_LIMITS.warnClearance * 1000).toFixed(0)}mm` })]),
      clearHost,
      h('div', { class: 'divider' }),
      h('div', { class: 'small muted mb-8', text: '全剧最小净距曲线（60Hz）与当前游标' }),
      chartCanvas,
    ])),
    section('急停摆动估算', h('div', {}, [
      h('div', { class: 'flex', style: { gap: '8px', flexWrap: 'wrap' } }, [
        button('⚡ 估算当前时刻急停', () => runEStop(), { kind: 'danger' }),
        button('清除摆弧', () => { swingResults = null; scene?.setSwingOverlay(null); clear(swingHost); swingHost.appendChild(h('div', { class: 'muted', text: '点击按钮在当前播放时刻估算急停摆动包络。' })); }, { kind: 'sm' }),
      ]),
      h('div', { style: { marginTop: '10px' } }, [swingHost]),
    ])),
  ]);

  const timeline = h('div', { class: 'wb-timeline' }, [
    h('div', { class: 'transport' }, [playBtn, stopBtn, timeLabel, scrub, speedGroup, loopBtn]),
  ]);

  const page = h('div', { class: 'workbench' }, [left, viewport, timeline]);
  root.appendChild(page);

  /* ---------- 3D 场景 ---------- */
  let scene: StageScene | null = null;
  scene = new StageScene(stageHost, project, {
    onKeyframeSelect: (actorId, index) => {
      if (actorId !== selectedActorId) { selectedActorId = actorId; syncActorTabs(); }
      selectedKfIndex = index;
      pause();
      renderKfList(); renderEditor();
      scene?.setSelectedKeyframe(index);
    },
    onKeyframeDrag: (actorId, index, pos) => {
      store.updateSilent((p) => {
        const tr = p.show.tracks.find((t) => t.actorId === actorId);
        const kf = tr?.keyframes[index];
        if (kf) kf.pos = [pos[0], kf.pos[1], pos[2]];
      });
      // 拖拽中不重建轨迹（Scene 已移动标记球）；结束时 onKeyframeDragEnd 统一刷新
      const xIn = kfEditorHost.querySelector<HTMLInputElement>('[data-kf="pos0"]');
      const zIn = kfEditorHost.querySelector<HTMLInputElement>('[data-kf="pos2"]');
      if (xIn) xIn.value = pos[0].toFixed(2);
      if (zIn) zIn.value = pos[2].toFixed(2);
    },
    onKeyframeDragEnd: (actorId, index) => {
      store.commit();
      renderKfList(); renderEditor();
      scene?.setSelectedActor(actorId);
      scene?.setSelectedKeyframe(index);
      toast('关键帧位置已更新并保存');
    },
  });
  scene.setSelectedActor(selectedActorId);
  scene.setSelectedKeyframe(0);
  scene.setTime(0);

  /* ---------- 演员标签 ---------- */
  function syncActorTabs(): void {
    clear(actorTabs);
    for (const a of project.show.actors) {
      const b = button(`${a.name}（${a.ropeIds.length}绳）`, () => {
        selectedActorId = a.id;
        selectedKfIndex = 0;
        syncActorTabs();
        renderKfList(); renderEditor();
        scene?.setSelectedActor(a.id);
        scene?.setSelectedKeyframe(0);
      }, { kind: 'sm' });
      b.classList.toggle('active', a.id === selectedActorId);
      b.style.borderColor = a.id === selectedActorId ? a.color : '';
      b.prepend(h('span', { style: { width: '9px', height: '9px', borderRadius: '50%', background: a.color, display: 'inline-block' } }));
      actorTabs.appendChild(b);
    }
  }

  /* ---------- 关键帧列表/编辑器 ---------- */
  function currentTrack() {
    return project.show.tracks.find((t) => t.actorId === selectedActorId)!;
  }
  function currentKf(): Keyframe | undefined {
    return currentTrack().keyframes[selectedKfIndex];
  }

  function renderKfList(): void {
    clear(kfListHost);
    const kfs = currentTrack().keyframes;
    kfs.forEach((kf, i) => {
      const item = h('div', {
        class: `kf-item${i === selectedKfIndex ? ' active' : ''}`,
        on: { click: () => { selectedKfIndex = i; time = kf.t; scrub.value = String(kf.t); timeLabel.textContent = `${kf.t.toFixed(2)} / ${duration.toFixed(1)} s`; pause(); renderKfList(); renderEditor(); scene?.setSelectedKeyframe(i); scene?.setTime(kf.t); } },
      }, [
        h('span', { class: 'kf-t', text: `${kf.t.toFixed(1)}s` }),
        h('div', {}, [
          h('div', { class: 'kf-label', text: kf.label ?? `关键帧 ${i + 1}` }),
          h('div', { class: 'kf-coord', text: `XYZ ${kf.pos.map((x) => x.toFixed(2)).join(' / ')} · 翻 ${(kf.pitch / Math.PI).toFixed(1)}π` }),
        ]),
        h('span', { class: 'small muted', text: i === selectedKfIndex ? '●' : '' }),
      ]);
      kfListHost.appendChild(item);
    });
  }

  function renderEditor(): void {
    clear(kfEditorHost);
    const kf = currentKf();
    if (!kf) { kfEditorHost.appendChild(h('div', { class: 'empty', text: '无关键帧' })); return; }
    const commit = (mut: (k: Keyframe) => void) => {
      store.update((p) => {
        const tr = p.show.tracks.find((t) => t.actorId === selectedActorId)!;
        const k = tr.keyframes[selectedKfIndex];
        if (k) mut(k);
      });
      renderKfList();
      scene?.setSelectedActor(selectedActorId);
      scene?.setSelectedKeyframe(selectedKfIndex);
    };
    const degField = (label: string, rad: number, key: 'pitch' | 'yaw' | 'roll') =>
      numberField({ label: `${label} (°)`, value: rad2deg(rad), step: 5, digits: 1, width: '80px', onCommit: (v) => commit((k) => { k[key] = deg2rad(v); }) });
    const posField = (label: string, idx: 0 | 1 | 2) => {
      const f = numberField({ label, value: kf.pos[idx], step: 0.05, digits: 2, width: '80px',
        onCommit: (v) => commit((k) => { k.pos[idx] = v; }) });
      const input = f.querySelector('input') as HTMLInputElement;
      input.dataset.kf = `pos${idx}`;
      return f;
    };
    kfEditorHost.appendChild(h('div', { class: 'small muted mb-8', text: `编辑选中关键帧（#${selectedKfIndex + 1}）；3D 中可直接拖拽球改 X/Z` }));
    kfEditorHost.appendChild(h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(4,1fr)' } }, [
      numberField({ label: '时间 t (s)', value: kf.t, step: 0.1, min: 0, max: duration, digits: 2, width: '80px', onCommit: (v) => {
        const ref = currentKf();
        store.update((p) => {
          const tr = p.show.tracks.find((t) => t.actorId === selectedActorId)!;
          const k = tr.keyframes[selectedKfIndex];
          if (k) k.t = Math.max(0, Math.min(duration, v));
          tr.keyframes.sort((a, b) => a.t - b.t);
        });
        if (ref) selectedKfIndex = currentTrack().keyframes.indexOf(ref);
        time = ref?.t ?? time;
        scrub.value = String(time);
        timeLabel.textContent = `${time.toFixed(2)} / ${duration.toFixed(1)} s`;
        renderKfList(); renderEditor();
        scene?.setSelectedActor(selectedActorId);
        scene?.setSelectedKeyframe(selectedKfIndex);
      } }),
      posField('X', 0), posField('Y', 1), posField('Z', 2),
    ]));
    kfEditorHost.appendChild(h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(4,1fr)' } }, [
      degField('pitch 空翻', kf.pitch, 'pitch'),
      degField('yaw 偏航', kf.yaw, 'yaw'),
      degField('roll 滚转', kf.roll, 'roll'),
      textField({ label: '标签', value: kf.label ?? '', onCommit: (v) => commit((k) => { k.label = v; }) }),
    ]));
  }

  function addKeyframeAtTime(): void {
    const traj = getTrajectory(project, selectedActorId);
    const pose = traj.sample(time);
    const tr = currentTrack();
    const existing = tr.keyframes.find((k) => Math.abs(k.t - time) < 0.08);
    if (existing) {
      selectedKfIndex = tr.keyframes.indexOf(existing);
      renderKfList(); renderEditor(); scene?.setSelectedKeyframe(selectedKfIndex);
      toast('当前时刻附近已有关键帧，已选中它');
      return;
    }
    const kf: Keyframe = {
      t: Math.round(time * 100) / 100,
      pos: [pose.root[0], pose.root[1], pose.root[2]] as Vec3,
      pitch: pose.pitch, yaw: pose.yaw, roll: pose.roll,
      label: `帧 @${time.toFixed(1)}s`,
    };
    store.update((p) => {
      const t = p.show.tracks.find((x) => x.actorId === selectedActorId)!;
      t.keyframes.push(kf);
      t.keyframes.sort((a, b) => a.t - b.t);
    });
    selectedKfIndex = currentTrack().keyframes.indexOf(kf);
    renderKfList(); renderEditor();
    scene?.setSelectedActor(selectedActorId);
    scene?.setSelectedKeyframe(selectedKfIndex);
    toast(`已在 t=${kf.t}s 添加关键帧（捕获当前位姿）`);
  }

  function deleteSelectedKeyframe(): void {
    const tr = currentTrack();
    if (tr.keyframes.length <= 2) { toast('每名演员至少保留 2 个关键帧'); return; }
    store.update((p) => {
      const t = p.show.tracks.find((x) => x.actorId === selectedActorId)!;
      t.keyframes.splice(selectedKfIndex, 1);
    });
    selectedKfIndex = Math.min(selectedKfIndex, currentTrack().keyframes.length - 1);
    renderKfList(); renderEditor();
    scene?.setSelectedActor(selectedActorId);
    scene?.setSelectedKeyframe(selectedKfIndex);
    toast('关键帧已删除');
  }

  /* ---------- 播放控制 ---------- */
  function togglePlay(): void { playing = !playing; syncTransport(); }
  function pause(): void { playing = false; syncTransport(); }
  function syncTransport(): void {
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
    playBtn.classList.toggle('btn-primary', playing);
  }
  function syncSpeedButtons(): void {
    speedGroup.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', [0.5, 1, 2][i] === speed));
  }
  function syncLoop(): void { loopBtn.classList.toggle('active', loop); }
  syncSpeedButtons(); syncLoop(); syncTransport();

  /* ---------- 实时间距面板 ---------- */
  function updateClearPanel(): void {
    const checks: PairClearance[] = scene?.lastCheck?.length ? scene.lastCheck : checkAtTime(project, time);
    const sorted = [...checks].sort((a, b) => a.clearance - b.clearance);
    const min = sorted[0];
    clear(minBadgeHost);
    if (!min) return;
    if (min.status === 'collision') minBadgeHost.appendChild(badge('collision', `接触！最小 ${(min.clearance * 1000).toFixed(0)} mm`));
    else if (min.status === 'warning') minBadgeHost.appendChild(badge('warning', `最小净距 ${(min.clearance * 1000).toFixed(0)} mm`));
    else minBadgeHost.appendChild(badge('safe', `最小净距 ${(min.clearance * 1000).toFixed(0)} mm`));

    clear(clearHost);
    for (const p of sorted.slice(0, 7)) {
      const pct = Math.max(2, Math.min(100, (p.clearance / 1.0) * 100));
      const color = p.status === 'collision' ? 'var(--bad)' : p.status === 'warning' ? 'var(--warn)' : 'var(--ok)';
      const item = h('div', { class: `clear-item ${p.status === 'safe' ? '' : p.status}` }, [
        h('span', { class: 'ci-name', text: `${p.ropeName.replace(/（.*?）/g, '')} × ${p.colliderName}` }),
        h('span', { class: 'ci-val', style: { color }, text: `${(p.clearance * 1000).toFixed(0)}mm` }),
        h('div', { class: 'ci-bar' }, [h('i', { style: { width: `${pct}%`, background: color } })]),
      ]);
      clearHost.appendChild(item);
    }
    // 当前姿态读数
    const traj = getTrajectory(project, selectedActorId);
    const pose = traj.sample(time);
    statusChip.innerHTML = '';
    statusChip.appendChild(badge('accent', `${project.show.actors.find((a) => a.id === selectedActorId)?.name ?? ''} t=${time.toFixed(2)}s`));
    statusChip.appendChild(h('span', { class: 'pill mono', text: `pitch ${(pose.pitch / Math.PI).toFixed(2)}π` }));
    if (min.status !== 'safe') statusChip.appendChild(badge(min.status === 'collision' ? 'collision' : 'warning', min.status === 'collision' ? '绳-障碍接触' : '间距接近'));
  }

  /* ---------- 全剧最小净距曲线（一次性计算） ---------- */
  setTimeout(() => {
    if (disposed) return;
    const samples = 600;
    const curve: Array<{ t: number; clearance: number }> = [];
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * duration;
      const cs = checkAtTime(project, t);
      curve.push({ t, clearance: Math.min(...cs.map((c) => c.clearance)) });
    }
    clearCurve = curve;
    drawChart();
  }, 120);

  function drawChart(): void {
    if (!clearCurve) return;
    drawLineChart(chartCanvas, [{
      label: '全局最小净距', color: '#f0932b',
      points: clearCurve.map((c) => [c.t, c.clearance] as [number, number]),
      fill: true,
    }], {
      height: 120,
      yMin: -0.05, yMax: 1.0,
      thresholds: [{ value: SAFETY_LIMITS.warnClearance, color: '#f0932b', label: '警告 350mm' }, { value: 0, color: '#ef4444', label: '接触 0' }],
      cursorX: time,
      formatY: (v) => `${Math.round(v * 1000)}`,
    });
  }

  /* ---------- 急停 ---------- */
  function runEStop(): void {
    const results = estimateActorSwing(project, selectedActorId, time, 6);
    swingResults = results;
    const worst = [...results].sort((a, b) => (b.canLoop ? 1 : 0) - (a.canLoop ? 1 : 0) || b.horizontalAmplitude - a.horizontalAmplitude)[0];
    scene?.setSwingOverlay(worst.envelope, 0xffb020);
    clear(swingHost);
    swingHost.appendChild(h('div', { class: 'warn-box mb-8', html: `急停时刻 <b>t=${time.toFixed(2)}s</b>，对「${project.show.actors.find((a) => a.id === selectedActorId)?.name}」两根绳分别按单摆估算，3D 中橙色线为保守摆弧包络（6s 积分）。` }));
    for (const r of results) {
      const ok = !r.envelopeCollision;
      swingHost.appendChild(h('div', { class: 'vis-rope-row' }, [
        h('span', { class: 'vr-name mono', text: r.ropeId }),
        h('span', { class: 'small mono', style: { minWidth: '150px' },
          text: r.canLoop ? '能量足以整周！' : `θmax=${(r.thetaMax! * 180 / Math.PI).toFixed(1)}° 摆幅 ${(r.horizontalAmplitude * 1000).toFixed(0)}mm T=${r.period.toFixed(2)}s` }),
        ok ? badge('safe', `包络净距 ${(r.minEnvelopeClearance * 1000).toFixed(0)}mm`) : badge('collision', `包络接触 ${r.minEnvelopeCollider}`),
      ]));
    }
    toast('急停摆动估算完成，摆弧已叠加到 3D 场景');
  }

  /* ---------- 主循环 ---------- */
  const tick = (now: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    if (playing) {
      time += dt * speed;
      if (time >= duration) {
        if (loop) time = time % duration;
        else { time = duration; playing = false; syncTransport(); }
      }
      scrub.value = String(time);
      timeLabel.textContent = `${time.toFixed(2)} / ${duration.toFixed(1)} s`;
    }
    scene?.setTime(time);
    panelAcc += dt;
    if (panelAcc > 0.12) { panelAcc = 0; updateClearPanel(); }
    chartAcc += dt;
    if (chartAcc > 0.2) { chartAcc = 0; if (clearCurve) drawChart(); }
  };
  raf = requestAnimationFrame(tick);

  syncActorTabs();
  renderKfList();
  renderEditor();
  updateClearPanel();

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    scene?.dispose();
    page.remove();
  };
}

function section(title: string, body: HTMLElement): HTMLElement {
  return h('section', { class: 'card', style: { background: 'var(--panel)' } }, [
    h('div', { class: 'card-head', style: { padding: '10px 14px' } }, [h('h3', { class: 'card-title', style: { fontSize: '13px' }, text: title })]),
    h('div', { class: 'card-body', style: { padding: '12px 14px' } }, [body]),
  ]);
}
