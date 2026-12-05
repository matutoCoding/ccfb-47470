/** 页面 3：绞车管理 —— 最大速度/加速度/行程录入，反解运行曲线、合规判定、CSV 导出。 */
import { h, card, button, numberField, dataTable, badge, clear } from '../ui/dom';
import { store } from '../app/store';
import { buildAllWinchCurves, type WinchCurve } from '../core/rigging';
import { drawLineChart } from '../ui/charts';
import { exportWinchCsv, exportAllWinchCsv } from '../core/exporters';
import { toast } from '../ui/toast';
import type { Winch } from '../core/types';

export function mountWinchesPage(root: HTMLElement): () => void {
  const page = h('div', { class: 'page-body' });
  root.appendChild(page);

  const top = card('绞车运行曲线（由编排绳长反解，100Hz 采样）', [
    h('div', { class: 'flex flex-wrap', style: { justifyContent: 'space-between' } }, [
      h('p', { class: 'muted small', style: { margin: 0, lineHeight: '1.7', maxWidth: '720px' },
        text: '每台绞车对应一个吊点与一根绳。曲线 L(t) 来自关键帧轨迹的绳长反解；速度/加速度由 L(t) 中心差分得到。峰值超过绞车限值或绳长超出行程时标红。' }),
      h('div', { class: 'flex' }, [
        button('⬇ 导出全部曲线 CSV', () => { exportAllWinchCsv(store.project, 100); toast('已导出 4 台绞车合并曲线 CSV'); }, { kind: 'primary' }),
      ]),
    ]),
  ]);
  page.appendChild(top);
  page.appendChild(h('div', { style: { height: '16px' } }));

  const listHost = h('div', { class: 'grid grid-2', style: { gap: '16px' } });
  page.appendChild(listHost);

  let curves: WinchCurve[] = [];

  function winchForCurve(c: WinchCurve): Winch {
    return store.project.winches.find((w) => w.id === c.winchId)!;
  }
  function ropeNameFor(c: WinchCurve): string {
    return store.project.show.ropes.find((r) => r.id === c.ropeId)?.name ?? c.ropeId;
  }

  function render(): void {
    curves = buildAllWinchCurves(store.project, 100);
    clear(listHost);
    for (const c of curves) {
      const w = winchForCurve(c);
      const ok = c.speedOk && c.accelOk && c.travelOk;
      const speedCanvas = h('canvas', { class: 'chart-box' }) as HTMLCanvasElement;
      const accelCanvas = h('canvas', { class: 'chart-box' }) as HTMLCanvasElement;
      const lengthCanvas = h('canvas', { class: 'chart-box' }) as HTMLCanvasElement;

      const limitsRow = h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(4,1fr)', marginBottom: '10px' } }, [
        numberField({ label: '最大速度 m/s', value: w.maxSpeed, step: 0.1, min: 0.1, digits: 2, onCommit: (v) => store.update((p) => { const x = p.winches.find((q) => q.id === w.id); if (x) x.maxSpeed = v; }) }),
        numberField({ label: '最大加速度 m/s²', value: w.maxAccel, step: 0.1, min: 0.1, digits: 2, onCommit: (v) => store.update((p) => { const x = p.winches.find((q) => q.id === w.id); if (x) x.maxAccel = v; }) }),
        numberField({ label: '行程下限 m', value: w.travelMin, step: 0.1, digits: 2, onCommit: (v) => store.update((p) => { const x = p.winches.find((q) => q.id === w.id); if (x) x.travelMin = v; }) }),
        numberField({ label: '行程上限 m', value: w.travelMax, step: 0.1, digits: 2, onCommit: (v) => store.update((p) => { const x = p.winches.find((q) => q.id === w.id); if (x) x.travelMax = v; }) }),
      ]);

      const stats = h('div', { class: 'tag-row', style: { marginBottom: '10px' } }, [
        ok ? badge('safe', '曲线合规') : badge('collision', '约束超限'),
        h('span', { class: 'pill mono', text: `峰值 |v| ${c.peakSpeed.toFixed(2)} m/s` }),
        h('span', { class: 'pill mono', text: `峰值 |a| ${c.peakAccel.toFixed(2)} m/s²` }),
        h('span', { class: 'pill mono', text: `绳长 ${c.lengthMin.toFixed(2)}~${c.lengthMax.toFixed(2)} m` }),
        !c.speedOk ? badge('bad', '超速') : null,
        !c.accelOk ? badge('bad', '超加速') : null,
        !c.travelOk ? badge('bad', '超行程') : null,
      ]);

      const charts = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        h('div', {}, [h('div', { class: 'small muted mb-8', text: '绳长 L(t)（反解指令）' }), lengthCanvas]),
        h('div', {}, [h('div', { class: 'small muted mb-8', text: '绳速 v(t) m/s（红线为速度限值）' }), speedCanvas]),
        h('div', {}, [h('div', { class: 'small muted mb-8', text: '绳加速度 a(t) m/s²（红线为加速度限值）' }), accelCanvas]),
      ]);

      const actions = h('div', { class: 'card-actions' }, [
        button('⬇ 导出此绞车 CSV', () => { exportWinchCsv(c, w.name); toast(`已导出 ${w.name} 曲线`); }, { kind: 'sm' }),
      ]);

      const cd = card(`${w.name} · ${ropeNameFor(c)}`, [limitsRow, stats, charts], {
        class: 'winch-card',
      });
      cd.querySelector('.card-head')!.appendChild(actions);
      listHost.appendChild(cd);

      // 绘制图表（待布局完成）
      requestAnimationFrame(() => {
        drawLineChart(lengthCanvas, [{
          label: '绳长', color: '#7ea6ff',
          points: c.points.map((p) => [p.t, p.length] as [number, number]),
          fill: true,
        }], { height: 120, legend: false, formatY: (v) => v.toFixed(1) });
        drawLineChart(speedCanvas, [
          { label: '速度', color: '#2f6fed', points: c.points.map((p) => [p.t, p.speed] as [number, number]) },
        ], { height: 130, thresholds: [{ value: w.maxSpeed, color: '#ef4444', label: `vmax=${w.maxSpeed}` }], formatY: (v) => v.toFixed(1) });
        drawLineChart(accelCanvas, [
          { label: '加速度', color: '#b07bff', points: c.points.map((p) => [p.t, p.accel] as [number, number]) },
        ], { height: 130, thresholds: [{ value: w.maxAccel, color: '#ef4444', label: `amax=${w.maxAccel}` }, { value: -w.maxAccel, color: '#ef4444' }], formatY: (v) => v.toFixed(1) });
      });
    }
  }

  // 绞车参数总表（快速浏览/编辑入口在卡片内；此处给一张汇总表）
  const summaryCard = card('绞车参数汇总', []);
  const sumHost = h('div');
  summaryCard.querySelector('.card-body')!.appendChild(sumHost);
  page.appendChild(summaryCard);
  renderSummary();

  function renderSummary(): void {
    clear(sumHost);
    sumHost.appendChild(dataTable<Winch>([
      { title: '绞车', render: (w) => h('b', { text: w.name }) },
      { title: '绑定吊点', render: (w) => h('span', { class: 'mono small', text: w.pointId }) },
      { title: '最大速度', align: 'right', render: (w) => h('span', { class: 'mono', text: `${w.maxSpeed} m/s` }) },
      { title: '最大加速度', align: 'right', render: (w) => h('span', { class: 'mono', text: `${w.maxAccel} m/s²` }) },
      { title: '行程', align: 'right', render: (w) => h('span', { class: 'mono', text: `${w.travelMin} ~ ${w.travelMax} m` }) },
    ], store.project.winches, (w) => w.id));
  }

  const unsub = store.subscribe(() => { render(); renderSummary(); });
  render();
  return () => { unsub(); page.remove(); };
}
