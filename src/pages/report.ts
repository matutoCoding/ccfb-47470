/** 页面 6：安全报告 —— 数值自检、间距全表、绞车合规、载荷、急停、座位可见性、导出/导入/恢复。 */
import { h, card, button, dataTable, badge, clear, modal } from '../ui/dom';
import { store } from '../app/store';
import { runSelfCheck, type SelfCheckReport } from '../core/selfcheck';
import { sweepClearance, type SweepResult } from '../core/collision';
import { buildAllWinchCurves, checkPointLoads } from '../core/rigging';
import { worstSwingOverShow } from '../core/swing';
import { scanAllSeats } from '../core/visibility';
import { exportSafetyReportHtml, exportAllWinchCsv, exportProjectJson, parseProjectJson, exportWinchCsv } from '../core/exporters';
import { readFileText, toast } from '../ui/toast';
import { SAFETY_LIMITS } from '../core/types';
import { drawLineChart } from '../ui/charts';
import type { PairClearance } from '../core/collision';

export function mountReportPage(root: HTMLElement): () => void {
  const page = h('div', { class: 'page-body' });
  root.appendChild(page);

  const actionBar = card('报告操作', [
    h('div', { class: 'flex flex-wrap', style: { gap: '10px' } }, [
      button('🔄 重新运行全部校核', () => runAll(), { kind: 'primary' }),
      button('📄 导出安全报告 (HTML)', () => { exportSafetyReportHtml(store.project); toast('安全报告 HTML 已下载'); }, { kind: 'ok' }),
      button('⬇ 导出全部绞车 CSV', () => { exportAllWinchCsv(store.project, 100); toast('绞车曲线 CSV 已下载'); }),
      button('💾 导出工程 JSON', () => { exportProjectJson(store.project); toast('工程 JSON 已下载'); }),
      h('label', { class: 'btn', style: { cursor: 'pointer' } }, [
        '📂 导入工程 JSON',
        h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' },
          on: { change: async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;
            try {
              const text = await readFileText(file);
              const p = parseProjectJson(text);
              await store.replace(p);
              toast('工程已导入，正在重新校核…');
              runAll();
            } catch (err) { toast('导入失败：' + (err as Error).message); }
          } } }),
      ]),
      button('↺ 恢复内置示例', () => {
        const m = modal('恢复示例数据', h('p', { style: { lineHeight: '1.8' }, text: '将丢弃当前 IndexedDB 中的全部修改，恢复为内置“星澜大剧院 +《云岸》双飞”示例工程。确定继续？' }), [
          button('取消', () => m.close()),
          button('确定恢复', () => { m.close(); void store.resetToSeed().then(() => { toast('已恢复示例工程'); runAll(); }); }, { kind: 'danger' }),
        ]);
      }, { kind: 'danger' }),
    ]),
  ]);
  page.appendChild(actionBar);
  page.appendChild(h('div', { style: { height: '16px' } }));

  const verdictHost = h('div');
  const kpiHost = h('div', { class: 'kpi-row' });
  const checkHost = h('div');
  const pairFilterHost = h('div', { class: 'btn-group mb-12' });
  const pairTableHost = h('div');
  const winchHost = h('div');
  const loadHost = h('div');
  const swingHost = h('div');
  const seatHost = h('div');
  const chartsHost = h('div', { class: 'grid grid-2', style: { gap: '16px' } });

  page.appendChild(verdictHost);
  page.appendChild(kpiHost);
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(card('一、数值自检（反解精度 / 碰撞检测器 / 曲线保真 / 摆动 / 可见性）', checkHost));
  page.appendChild(h('div', { style: { height: '16px' } }));
  const pairCard = card('二、绳 × 灯杆/布景/结构 全时段最小净间距（240Hz 扫描 + 极值细化）', [pairFilterHost, pairTableHost]);
  page.appendChild(pairCard);
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(card('三、绞车运行曲线合规与峰值图', winchHost));
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(chartsHost);
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(card('四、吊点载荷校核', loadHost));
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(card('五、急停摆动幅度（全剧 120 时刻采样 + 包络间距）', swingHost));
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(card('六、观众座位绳可见性 Top 12（6 时刻扫描）', seatHost));
  page.appendChild(h('div', { class: 'note-box mt-16', text: '说明：本报告所有数字由浏览器本地 TypeScript 解算产生，可运行 `npm run verify` 复现命令行验收。报告不替代现场装台后的实测与安全总监签字。' }));

  let pairFilter: 'all' | 'warn' | 'bad' = 'all';
  let lastSweep: SweepResult | null = null;

  function setFilter(f: 'all' | 'warn' | 'bad'): void {
    pairFilter = f;
    clear(pairFilterHost);
    for (const [id, label] of [['all', '全部 64 对'], ['warn', '仅接近警告'], ['bad', '仅接触']] as const) {
      const b = button(label, () => setFilter(id), { kind: 'sm' });
      if (f === id) b.classList.add('active');
      pairFilterHost.appendChild(b);
    }
    renderPairTable();
  }

  function renderPairTable(): void {
    clear(pairTableHost);
    if (!lastSweep) return;
    let rows: PairClearance[] = lastSweep.pairs;
    if (pairFilter === 'warn') rows = rows.filter((p) => p.status === 'warning');
    if (pairFilter === 'bad') rows = rows.filter((p) => p.status === 'collision');
    if (!rows.length) { pairTableHost.appendChild(h('div', { class: 'empty', text: pairFilter === 'bad' ? '没有接触/穿透对 ✅' : '没有接近警告对' })); return; }
    pairTableHost.appendChild(dataTable<PairClearance>([
      { title: '绳', render: (p) => h('span', { text: p.ropeName }) },
      { title: '障碍物', render: (p) => h('div', {}, [h('b', { text: p.colliderName }), h('div', { class: 'small muted', text: p.categoryLabel })]) },
      { title: '最小净距', align: 'right', render: (p) => h('span', { class: 'mono', style: { fontWeight: 800, color: p.status === 'collision' ? 'var(--bad)' : p.status === 'warning' ? 'var(--warn)' : 'var(--ok)' }, text: `${(p.clearance * 1000).toFixed(1)} mm` }) },
      { title: '发生时刻', align: 'right', render: (p) => h('span', { class: 'mono', text: `${p.t.toFixed(2)} s` }) },
      { title: '状态', align: 'center', render: (p) => badge(p.status, p.status === 'collision' ? '接触' : p.status === 'warning' ? '接近警告' : '安全') },
    ], rows, (p) => `${p.ropeId}-${p.colliderId}`));
  }

  async function runAll(): Promise<void> {
    // 加载态
    clear(verdictHost);
    verdictHost.appendChild(h('div', { class: 'verdict-banner pass', text: '⏳ 正在执行数值自检与全量扫描（约数秒）…' }));
    clear(checkHost);
    checkHost.appendChild(h('div', { class: 'empty', text: '解算中…' }));
    await new Promise((r) => setTimeout(r, 60));

    const project = store.project;
    const check: SelfCheckReport = runSelfCheck(project);
    const sweep = sweepClearance(project, { dt: 1 / 240 });
    lastSweep = sweep;
    const curves = buildAllWinchCurves(project, 100);
    const loads = checkPointLoads(project, SAFETY_LIMITS.loadDynamicFactor);
    const swings = worstSwingOverShow(project, 96);
    const seats = scanAllSeats(project, [2, 6, 8.2, 11, 14, 17]).slice(0, 12);

    const ok = check.ok && !sweep.hasCollision;
    clear(verdictHost);
    verdictHost.appendChild(h('div', { class: `verdict-banner ${ok ? 'pass' : 'fail'}` }, [
      h('span', { text: ok ? '✅' : '⛔' }),
      h('span', { text: ok
        ? '总体结论：自检全部通过，全时段绳与灯杆/布景/结构无接触，绳长反解误差远小于 1cm —— 示例剧目可进入排练与装台复核。'
        : '总体结论：存在自检失败或绳-障碍接触，禁止放行，请修改编排关键帧或灯杆/布景站位后重新校核。' }),
    ]));

    const warnN = sweep.pairs.filter((p) => p.status === 'warning').length;
    const collN = sweep.pairs.filter((p) => p.status === 'collision').length;
    const winchOk = curves.filter((c) => c.speedOk && c.accelOk && c.travelOk).length;
    const kpis = [
      { label: '绳长反解最大误差', value: `${(check.maxInverseErrorM * 1000).toExponential(2)}`, unit: 'mm（阈值 10mm）', cls: 'good' },
      { label: 'GN 绳长闭合残差', value: `${(check.maxLengthClosureM * 1000).toExponential(1)}`, unit: 'mm', cls: 'good' },
      { label: '100Hz 曲线重建误差', value: check.maxCurveFidelityErrorM > 0 ? (check.maxCurveFidelityErrorM * 1000).toFixed(3) : '0', unit: 'mm（阈值 10mm）', cls: 'good' },
      { label: '全剧最小净间距', value: `${(check.globalMinClearanceM * 1000).toFixed(0)}`, unit: 'mm', cls: check.globalMinClearanceM < 0.05 ? 'bad' : check.globalMinClearanceM < SAFETY_LIMITS.warnClearance ? 'warn' : 'good' },
      { label: '接近警告 / 接触', value: `${warnN} / ${collN}`, unit: `共 ${sweep.pairs.length} 对`, cls: collN ? 'bad' : warnN ? 'warn' : 'good' },
      { label: '绞车曲线合规', value: `${winchOk}/${curves.length}`, unit: '速度/加速度/行程', cls: winchOk === curves.length ? 'good' : 'bad' },
    ];
    clear(kpiHost);
    for (const k of kpis) {
      kpiHost.appendChild(h('div', { class: `kpi ${k.cls}` }, [
        h('div', { class: 'k-label', text: k.label }),
        h('div', { class: 'k-value', text: k.value }),
        h('div', { class: 'k-sub', text: k.unit }),
      ]));
    }

    // 自检明细
    clear(checkHost);
    for (const it of check.items) {
      checkHost.appendChild(h('div', { class: 'check-item' }, [
        h('div', { class: 'ci-icon', text: it.pass ? '✅' : '❌' }),
        h('div', {}, [
          h('div', { class: 'ci-name', text: it.name }),
          h('div', { class: 'ci-meas', text: `实测：${it.measured}` }),
          h('div', { class: 'ci-limit', text: `限值：${it.limit}${it.detail ? '　｜　' + it.detail : ''}` }),
        ]),
        it.pass ? badge('safe', '通过') : badge('collision', '失败'),
      ]));
    }

    setFilter(pairFilter);

    // 绞车表 + 图
    clear(winchHost);
    winchHost.appendChild(dataTable(
      [
        { title: '绞车/绳', render: (c) => h('span', { text: c.name }) },
        { title: '绳长范围 m', align: 'right', render: (c) => h('span', { class: 'mono', text: `${c.lengthMin.toFixed(2)} ~ ${c.lengthMax.toFixed(2)}` }) },
        { title: '峰值速度', align: 'right', render: (c) => { const w = store.project.winches.find((x) => x.id === c.winchId)!; return h('span', { class: 'mono', style: { color: c.speedOk ? 'var(--fg)' : 'var(--bad)' }, text: `${c.peakSpeed.toFixed(2)} / ${w.maxSpeed}` }); } },
        { title: '峰值加速度', align: 'right', render: (c) => { const w = store.project.winches.find((x) => x.id === c.winchId)!; return h('span', { class: 'mono', style: { color: c.accelOk ? 'var(--fg)' : 'var(--bad)' }, text: `${c.peakAccel.toFixed(2)} / ${w.maxAccel}` }); } },
        { title: '行程校核', align: 'center', render: (c) => c.travelOk ? badge('safe', '在行程内') : badge('collision', '超行程') },
        { title: '结论', align: 'center', render: (c) => (c.speedOk && c.accelOk && c.travelOk) ? badge('safe', '合规') : badge('collision', '超限') },
        { title: '曲线', align: 'right', render: (c) => h('button', { class: 'btn btn-sm', text: '下载 CSV', on: { click: () => { exportWinchCsv(c, c.name); toast('CSV 已下载'); } } }) },
      ],
      curves,
      (c) => c.winchId,
    ));

    clear(chartsHost);
    for (const c of curves) {
      const cv = h('canvas', { class: 'chart-box' }) as HTMLCanvasElement;
      const cd = card(c.name, [cv]);
      chartsHost.appendChild(cd);
      requestAnimationFrame(() => drawLineChart(cv, [
        { label: '速度', color: '#2f6fed', points: c.points.map((p) => [p.t, p.speed] as [number, number]) },
        { label: '加速度', color: '#b07bff', dash: true, points: c.points.map((p) => [p.t, p.accel] as [number, number]) },
      ], { height: 170, legend: true, formatY: (v) => v.toFixed(1) }));
    }

    // 载荷
    clear(loadHost);
    loadHost.appendChild(dataTable(
      [
        { title: '吊点', render: (l) => h('span', { text: l.pointName }) },
        { title: '估算动载 kg', align: 'right', render: (l) => h('span', { class: 'mono', text: l.estimatedLoadKg.toFixed(1) }) },
        { title: '额定载荷 kg', align: 'right', render: (l) => h('span', { class: 'mono', text: String(l.ratedLoadKg) }) },
        { title: '利用率', align: 'right', render: (l) => h('span', { class: 'mono', style: { color: l.ok ? 'var(--ok)' : 'var(--bad)', fontWeight: 700 }, text: `${(l.utilization * 100).toFixed(1)}%` }) },
        { title: '结论', align: 'center', render: (l) => l.ok ? badge('safe', '满足') : badge('collision', '超载') },
      ],
      loads,
      (l) => l.pointId,
    ));

    // 急停
    clear(swingHost);
    swingHost.appendChild(dataTable(
      [
        { title: '绳', render: (w) => h('span', { class: 'mono', text: w.ropeId }) },
        { title: '最坏时刻', align: 'right', render: (w) => h('span', { class: 'mono', text: `${w.t.toFixed(2)} s` }) },
        { title: '最大摆角', align: 'right', render: (w) => h('span', { class: 'mono', text: `${(w.maxTheta * 180 / Math.PI).toFixed(1)}°` }) },
        { title: '水平摆幅', align: 'right', render: (w) => h('span', { class: 'mono', text: w.maxAmplitude === Infinity ? '整周' : `${(w.maxAmplitude * 1000).toFixed(0)} mm` }) },
        { title: '包络最小净距', align: 'right', render: (w) => h('span', { class: 'mono', style: { color: w.estimate.envelopeCollision ? 'var(--bad)' : 'var(--ok)', fontWeight: 700 }, text: `${(w.estimate.minEnvelopeClearance * 1000).toFixed(0)} mm` }) },
        { title: '最近障碍', render: (w) => h('span', { class: 'small', text: w.estimate.minEnvelopeCollider }) },
        { title: '包络校核', align: 'center', render: (w) => w.estimate.envelopeCollision ? badge('collision', '摆动会碰') : badge('safe', '安全') },
      ],
      swings,
      (w) => w.ropeId,
    ));

    // 座位
    clear(seatHost);
    seatHost.appendChild(dataTable(
      [
        { title: '座位', render: (r) => h('span', { text: r.seat.label }) },
        { title: '最差平均可见率', align: 'right', render: (r) => h('span', { class: 'mono', style: { fontWeight: 700, color: r.worstAvg >= 0.7 ? 'var(--bad)' : r.worstAvg >= 0.4 ? 'var(--warn)' : 'var(--ok)' }, text: `${(r.worstAvg * 100).toFixed(0)}%` }) },
        { title: '最差时刻', align: 'right', render: (r) => h('span', { class: 'mono', text: `${r.worstT.toFixed(1)} s` }) },
        { title: '高风险时刻', align: 'center', render: (r) => h('span', { class: 'mono', text: `${r.highRiskTimes}/6` }) },
      ],
      seats,
      (r) => r.seat.id,
    ));
  }

  setFilter('all');
  void runAll();

  return () => { page.remove(); };
}
