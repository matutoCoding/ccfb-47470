/** 页面 5：观众视角预演 —— 座位图/下拉/3D 点选座位，座位相机，绳可见性逐采样分析，全座位热力扫描。 */
import { h, button, selectField, badge, clear } from '../ui/dom';
import { store } from '../app/store';
import { StageScene } from '../three/StageScene';
import { buildSeats, analyzeSeatVisibility, scanAllSeats, recommendSeats, type SeatScanRow, type SeatVisibilityResult } from '../core/visibility';
import type { SeatInfo } from '../core/types';
import { drawLineChart } from '../ui/charts';
import { toast } from '../ui/toast';

export function mountAudiencePage(root: HTMLElement): () => void {
  const project = store.project;
  const duration = project.show.duration;
  const seats = buildSeats(project);
  const stallSeats = seats.filter((s) => s.kind === 'stall');
  const boxSeats = seats.filter((s) => s.kind === 'box');

  let currentSeat: SeatInfo | null = seats.find((s) => s.id === 'st-r7-c2-3') ?? stallSeats[0] ?? null;
  let visResult: SeatVisibilityResult | null = null;
  let scanRows: SeatScanRow[] | null = null;
  let time = 8.2;
  let playing = false;
  let raf = 0;
  let lastTs = performance.now();
  let visAcc = 0;
  let disposed = false;

  /* ---------- 左侧面板 ---------- */
  const seatMapHost = h('div', { class: 'seat-map' });
  const seatSelectHost = h('div');
  const visHost = h('div');
  const summaryHost = h('div');
  const scanHost = h('div');
  const miniScrub = h('input', { type: 'range', class: 'scrub', min: '0', max: String(duration), step: '0.05', value: String(time),
    on: { input: () => { time = parseFloat((miniScrub as HTMLInputElement).value); timeLabel.textContent = `${time.toFixed(1)}s`; scene?.setTime(time); refreshVisibility(); } } }) as HTMLInputElement;
  const timeLabel = h('span', { class: 't-time mono small', text: `${time.toFixed(1)} s` });
  const playMini = button('▶', () => { playing = !playing; playMini.textContent = playing ? '⏸' : '▶'; }, { kind: 'sm', title: '播放/暂停' });
  const refocusBtn = button('🎯 回到该座位视点', () => { if (currentSeat) scene?.focusSeat(currentSeat, [0, 5.4, -3]); }, { kind: 'sm' });

  const left = h('aside', { class: 'aud-left' }, [
    card2('选择座位（池座 14 排 22 座/排 + 左右包厢各 6 座，共 ' + seats.length + ' 座）', h('div', {}, [
      seatSelectHost,
      h('div', { class: 'flex mt-8', style: { gap: '8px' } }, [refocusBtn, playMini, timeLabel, miniScrub]),
      h('div', { class: 'mt-12' }, [seatMapHost]),
      h('div', { class: 'flex mt-8', style: { gap: '12px', flexWrap: 'wrap', fontSize: '11px', color: 'var(--fg-3)' } }, [
        h('span', { class: 'flex', style: { gap: '4px' } }, [h('i', { style: { width: '12px', height: '12px', borderRadius: '3px', background: '#22b573', display: 'inline-block' } }), '绳低可见']),
        h('span', { class: 'flex', style: { gap: '4px' } }, [h('i', { style: { width: '12px', height: '12px', borderRadius: '3px', background: '#d9822b', display: 'inline-block' } }), '中等']),
        h('span', { class: 'flex', style: { gap: '4px' } }, [h('i', { style: { width: '12px', height: '12px', borderRadius: '3px', background: '#c0392b', display: 'inline-block' } }), '绳高可见']),
        h('span', { class: 'flex', style: { gap: '4px' } }, [h('i', { style: { width: '12px', height: '12px', borderRadius: '3px', background: '#ffc24b', display: 'inline-block' } }), '当前选中']),
      ]),
    ])),
    card2('该座位 · 当前时刻绳可见性', h('div', {}, [summaryHost, visHost])),
    card2('全座位 × 6 时刻扫描（绳可见风险排行）', scanHost),
  ]);

  const stageHost = h('div', { style: { position: 'absolute', inset: '0' } });
  const viewport = h('div', { class: 'wb-viewport' }, [
    stageHost,
    h('div', { class: 'wb-overlay-tl' }, [h('div', { id: 'aud-seat-label', class: 'badge badge-accent', text: currentSeat?.label ?? '未选择座位' })]),
    h('div', { class: 'wb-overlay-tr' }, [button('全景机位', () => scene?.resetCamera(), { kind: 'sm' })]),
    h('div', { class: 'wb-hint', text: '点击 3D 中的座椅可直接选座 · 切换座位后相机自动移到该座位眼睛高度' }),
  ]);

  const layout = h('div', { class: 'audience-layout' }, [left, viewport]);
  root.appendChild(layout);

  /* ---------- 3D ---------- */
  let scene: StageScene | null = null;
  scene = new StageScene(stageHost, project, {
    onSeatPick: (seat) => selectSeat(seat),
  });
  if (currentSeat) scene.focusSeat(currentSeat, [0, 5.4, -3]);
  scene.setTime(time);

  /* ---------- 座位下拉 ---------- */
  const groupedOptions: Array<{ value: string; label: string }> = [];
  const stallByRow = new Map<number, SeatInfo[]>();
  for (const s of stallSeats) {
    if (!stallByRow.has(s.row)) stallByRow.set(s.row, []);
    stallByRow.get(s.row)!.push(s);
  }
  // 用 optgroup 风格：selectField 不支持分组，直接按标签前缀排序选项
  const allOptions = [
    ...[...stallByRow.values()].flat().map((s) => ({ value: s.id, label: s.label })),
    ...boxSeats.map((s) => ({ value: s.id, label: s.label })),
  ];
  void groupedOptions;
  const sel = selectField<string>({
    label: '快速选座',
    value: currentSeat?.id ?? '',
    options: allOptions,
    onCommit: (id) => { const s = seats.find((x) => x.id === id); if (s) selectSeat(s); },
  });
  seatSelectHost.appendChild(sel);

  /* ---------- 座位图 ---------- */
  function renderSeatMap(risk?: Map<string, number>): void {
    clear(seatMapHost);
    seatMapHost.appendChild(h('div', { class: 'stage-strip', text: '▲ 舞台 / 台口' }));
    // 池座按行，每行按生成顺序（块 [8,6,8]）插过道
    for (let r = 1; r <= project.theater.seats.rows; r++) {
      const rowSeats = stallSeats.filter((s) => s.row === r);
      const rowEl = h('div', { class: 'seat-row' });
      rowSeats.forEach((s, i) => {
        if (i === 8 || i === 14) rowEl.appendChild(h('div', { class: 'aisle' }));
        const riskV = risk?.get(s.id);
        let riskCls = '';
        if (riskV !== undefined) riskCls = riskV >= 0.7 ? 'risk-h' : riskV >= 0.4 ? 'risk-m' : 'risk-l';
        const cell = h('div', {
          class: `seat-cell ${riskCls}${currentSeat?.id === s.id ? ' sel' : ''}`,
          title: `${s.label}（绳可见率 ${riskV !== undefined ? (riskV * 100).toFixed(0) + '%' : '待扫描'}）`,
          dataset: { seatId: s.id },
          on: { click: () => selectSeat(s) },
        });
        rowEl.appendChild(cell);
      });
      seatMapHost.appendChild(rowEl);
    }
    // 包厢
    for (const box of project.theater.boxes) {
      const bs = boxSeats.filter((s) => s.boxId === box.id);
      const wrap = h('div', { style: { width: '100%', marginTop: '6px' } }, [
        h('div', { class: 'small muted', style: { textAlign: 'center', marginBottom: '4px' }, text: box.name }),
      ]);
      const rowEl = h('div', { class: 'seat-row', style: { justifyContent: 'center' } });
      for (const s of bs) {
        const riskV = risk?.get(s.id);
        const riskCls = riskV !== undefined ? (riskV >= 0.7 ? 'risk-h' : riskV >= 0.4 ? 'risk-m' : 'risk-l') : '';
        rowEl.appendChild(h('div', {
          class: `seat-cell box ${riskCls}${currentSeat?.id === s.id ? ' sel' : ''}`,
          title: `${s.label}（绳可见率 ${riskV !== undefined ? (riskV * 100).toFixed(0) + '%' : '待扫描'}）`,
          on: { click: () => selectSeat(s) },
        }));
      }
      wrap.appendChild(rowEl);
      seatMapHost.appendChild(wrap);
    }
  }
  renderSeatMap();

  function selectSeat(s: SeatInfo): void {
    currentSeat = s;
    const labelEl = document.getElementById('aud-seat-label');
    if (labelEl) labelEl.textContent = s.label;
    const selectEl = seatSelectHost.querySelector('select') as HTMLSelectElement | null;
    if (selectEl) selectEl.value = s.id;
    renderSeatMap(scanRiskMap());
    scene?.focusSeat(s, [0, 5.4, -3]);
    refreshVisibility();
    toast(`视点切换：${s.label}（眼高 ${s.eye[1].toFixed(2)}m）`);
  }

  function scanRiskMap(): Map<string, number> | undefined {
    if (!scanRows) return undefined;
    const m = new Map<string, number>();
    for (const r of scanRows) m.set(r.seat.id, r.worstAvg);
    return m;
  }

  /* ---------- 可见性面板 ---------- */
  function refreshVisibility(): void {
    if (!currentSeat || !scene) return;
    visResult = analyzeSeatVisibility(project, currentSeat, time, 25);
    scene.setVisibilityOverlay(visResult);
    clear(summaryHost);
    clear(visHost);
    const r = visResult;
    const riskText = r.avgVisibleRatio >= 0.7 ? '绳很容易被看到（幻觉易穿帮）' : r.avgVisibleRatio >= 0.4 ? '部分绳段可见' : '绳大部分被台口/结构遮挡';
    summaryHost.appendChild(h('div', { class: 'flex mb-8', style: { justifyContent: 'space-between' } }, [
      badge(r.avgVisibleRatio >= 0.7 ? 'collision' : r.avgVisibleRatio >= 0.4 ? 'warning' : 'safe', `平均可见 ${(r.avgVisibleRatio * 100).toFixed(0)}%`),
      h('span', { class: 'small muted', text: `${r.visibleRopeCount}/4 根绳过半可见` }),
    ]));
    summaryHost.appendChild(h('div', { class: 'small', style: { lineHeight: '1.7', color: 'var(--fg-2)' }, text: riskText }));
    for (const rv of r.ropes) {
      const pct = rv.visibleRatio;
      const color = pct >= 0.6 ? 'var(--bad)' : pct >= 0.3 ? 'var(--warn)' : 'var(--ok)';
      visHost.appendChild(h('div', { class: 'vis-rope-row' }, [
        h('span', { class: 'vr-name', text: rv.ropeName }),
        h('div', { class: 'vis-bar' }, [h('i', { style: { width: `${pct * 100}%`, background: color } })]),
        h('span', { class: 'vis-pct', style: { color }, text: `${(pct * 100).toFixed(0)}%` }),
      ]));
      if (rv.mainBlocker) visHost.appendChild(h('div', { class: 'small muted', style: { margin: '-2px 0 6px 0', paddingLeft: '2px' }, text: `主要遮挡：${rv.mainBlocker}` }));
    }
  }

  /* ---------- 全座位扫描（异步，避免阻塞首屏） ---------- */
  scanHost.appendChild(h('div', { class: 'empty', text: '正在扫描 320 个座位 × 6 个时刻的视线…' }));
  setTimeout(() => {
    if (disposed) return;
    scanRows = scanAllSeats(project, [2, 6, 8.2, 11, 14, 17]);
    renderSeatMap(scanRiskMap());
    clear(scanHost);
    const top = scanRows.slice(0, 8);
    scanHost.appendChild(h('div', { class: 'small muted mb-8', text: '绳可见风险最高的座位（点击切换视点）：' }));
    scanHost.appendChild(h('div', { class: 'kf-list', style: { maxHeight: '220px' } }, top.map((r) =>
      h('div', { class: 'kf-item', on: { click: () => selectSeat(r.seat) } }, [
        h('span', { class: 'kf-t', text: `${(r.worstAvg * 100).toFixed(0)}%` }),
        h('div', {}, [h('div', { class: 'kf-label', text: r.seat.label }), h('div', { class: 'kf-coord', text: `最差时刻 t=${r.worstT}s · 高风险时刻 ${r.highRiskTimes}/6` })]),
        badge(r.worstAvg >= 0.7 ? 'collision' : r.worstAvg >= 0.4 ? 'warning' : 'safe', ''),
      ]))));
    const good = recommendSeats(scanRows, 5);
    scanHost.appendChild(h('div', { class: 'small muted mt-12 mb-8', text: '绳遮挡最好的推荐座位：' }));
    scanHost.appendChild(h('div', { class: 'tag-row' }, good.map((r) =>
      h('button', { class: 'btn btn-sm', text: `${r.seat.label} ${(r.worstAvg * 100).toFixed(0)}%`, on: { click: () => selectSeat(r.seat) } }))));
    // 小图表：座位风险分布
    const distCanvas = h('canvas', { class: 'chart-box', style: { height: '110px', marginTop: '10px' } }) as HTMLCanvasElement;
    scanHost.appendChild(distCanvas);
    const bins = [0, 0, 0, 0, 0];
    for (const r of scanRows) bins[Math.min(4, Math.floor(r.worstAvg * 5))]++;
    drawLineChart(distCanvas, [{
      label: '座位数', color: '#5b8cff',
      points: bins.map((n, i) => [i + 0.5, n] as [number, number]),
      fill: true,
    }], { height: 110, legend: false, formatY: (v) => String(Math.round(v)), xLabel: '可见率区间' });
  }, 80);

  refreshVisibility();

  /* ---------- 播放循环 ---------- */
  const tick = (now: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    if (playing) {
      time += dt * 1.5;
      if (time >= duration) time = 0;
      miniScrub.value = String(time);
      timeLabel.textContent = `${time.toFixed(1)}s`;
    }
    scene?.setTime(time);
    visAcc += dt;
    if (visAcc > 0.15) { visAcc = 0; refreshVisibility(); }
  };
  raf = requestAnimationFrame(tick);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    scene?.dispose();
    layout.remove();
  };
}

function card2(title: string, body: HTMLElement): HTMLElement {
  return h('section', { class: 'card' }, [
    h('div', { class: 'card-head', style: { padding: '10px 14px' } }, [h('h3', { class: 'card-title', style: { fontSize: '13px' }, text: title })]),
    h('div', { class: 'card-body', style: { padding: '12px 14px' } }, [body]),
  ]);
}
