/** 页面 2：吊点管理 —— 位置 (X/Y/Z) 与额定载荷，关联绳/绞车，载荷利用率校核。 */
import { h, card, button, numberField, textField, dataTable, badge, clear } from '../ui/dom';
import { store } from '../app/store';
import { checkPointLoads } from '../core/rigging';
import { SAFETY_LIMITS } from '../core/types';
import { toast } from '../ui/toast';
import type { RigPoint } from '../core/types';

export function mountPointsPage(root: HTMLElement): () => void {
  const page = h('div', { class: 'page-body' });
  root.appendChild(page);

  const intro = card('吊点与载荷', [
    h('p', { class: 'muted small', style: { margin: '0 0 12px', lineHeight: '1.8' },
      text: '吊点是威亚绳的固定端（栅顶吊梁/吊点板位置）。每个吊点必须绑定一台绞车（在“绞车曲线”页按 pointId 关联），并录入额定载荷。载荷校核按演员体重 × 动载系数 ' +
        SAFETY_LIMITS.loadDynamicFactor + ' × 不均衡系数 1.15，由两根绳分担。' }),
    h('div', { class: 'flex' }, [
      button('＋ 新增吊点', () => addPoint(), { kind: 'primary' }),
      button('恢复示例吊点', () => { void store.resetToSeed().then(() => { render(); toast('已恢复示例工程（含吊点/绞车/编排）'); }); }, { kind: 'ghost' }),
    ]),
  ]);

  const tableCard = card('吊点列表', []);
  const host = h('div');
  tableCard.querySelector('.card-body')!.appendChild(host);

  const loadCard = card('单点载荷利用率（动态工况估算）', []);
  const loadHost = h('div');
  loadCard.querySelector('.card-body')!.appendChild(loadHost);

  page.appendChild(intro);
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(tableCard);
  page.appendChild(h('div', { style: { height: '16px' } }));
  page.appendChild(loadCard);

  function ropeOf(pointId: string) {
    return store.project.show.ropes.find((r) => r.pointId === pointId);
  }
  function winchOf(pointId: string) {
    return store.project.winches.find((w) => w.pointId === pointId);
  }

  function render(): void {
    clear(host);
    const pts = store.project.points;
    host.appendChild(dataTable<RigPoint>([
      { title: '吊点', render: (p) => h('div', {}, [
        textField({ value: p.name, onCommit: (v) => store.update((pr) => { const t = pr.points.find((x) => x.id === p.id); if (t) t.name = v; }) }),
        h('div', { class: 'small muted mt-8', text: `ID: ${p.id}${p.note ? ' · ' + p.note : ''}` }),
      ]) },
      { title: 'X (m)', align: 'right', width: '110px', render: (p) => numberField({ value: p.pos[0], step: 0.1, digits: 2, width: '84px', onCommit: (v) => store.update((pr) => { const t = pr.points.find((x) => x.id === p.id); if (t) t.pos[0] = v; }) }) },
      { title: 'Y (m)', align: 'right', width: '110px', render: (p) => numberField({ value: p.pos[1], step: 0.1, digits: 2, width: '84px', onCommit: (v) => store.update((pr) => { const t = pr.points.find((x) => x.id === p.id); if (t) t.pos[1] = v; }) }) },
      { title: 'Z (m)', align: 'right', width: '110px', render: (p) => numberField({ value: p.pos[2], step: 0.1, digits: 2, width: '84px', onCommit: (v) => store.update((pr) => { const t = pr.points.find((x) => x.id === p.id); if (t) t.pos[2] = v; }) }) },
      { title: '额定载荷 (kg)', align: 'right', width: '130px', render: (p) => numberField({ value: p.ratedLoadKg, step: 50, min: 1, width: '100px', onCommit: (v) => store.update((pr) => { const t = pr.points.find((x) => x.id === p.id); if (t) t.ratedLoadKg = v; }) }) },
      { title: '关联绳 / 绞车', render: (p) => {
        const r = ropeOf(p.id); const w = winchOf(p.id);
        return h('div', { class: 'tag-row' }, [
          r ? badge('accent', r.name) : badge('bad', '未绑绳'),
          w ? badge('neutral', w.name) : badge('bad', '无绞车'),
        ]);
      } },
      { title: '操作', align: 'right', width: '70px', render: (p) => h('div', { class: 'row-actions' }, [
        h('button', { class: 'icon-btn danger', title: '删除吊点', text: '🗑',
          on: { click: () => {
            if (ropeOf(p.id) || winchOf(p.id)) { toast('该吊点仍被绳/绞车引用，请先在编排或绞车页处理'); return; }
            store.update((pr) => { pr.points = pr.points.filter((x) => x.id !== p.id); });
            render(); toast('吊点已删除');
          } } }),
      ]) },
    ], pts, (p) => p.id));

    clear(loadHost);
    const loads = checkPointLoads(store.project, SAFETY_LIMITS.loadDynamicFactor);
    loadHost.appendChild(dataTable(
      [
        { title: '吊点', render: (l) => h('span', { text: l.pointName }) },
        { title: '估算动载 (kg)', align: 'right', render: (l) => h('span', { class: 'mono', text: l.estimatedLoadKg.toFixed(1) }) },
        { title: '额定载荷 (kg)', align: 'right', render: (l) => h('span', { class: 'mono', text: String(l.ratedLoadKg) }) },
        { title: '利用率', align: 'right', render: (l) => {
          const pct = (l.utilization * 100).toFixed(1);
          return h('div', { class: 'flex', style: { justifyContent: 'flex-end', gap: '8px' } }, [
            h('div', { class: 'ci-bar', style: { width: '110px', height: '7px', background: '#232a3c', borderRadius: '4px', overflow: 'hidden' } }, [
              h('i', { style: { display: 'block', height: '100%', width: `${Math.min(100, l.utilization * 100)}%`, background: l.ok ? 'var(--ok)' : 'var(--bad)' } }),
            ]),
            h('span', { class: 'mono', style: { width: '52px', textAlign: 'right' }, text: `${pct}%` }),
          ]);
        } },
        { title: '结论', align: 'center', render: (l) => l.ok ? badge('safe', '载荷充足') : badge('collision', '超载') },
      ],
      loads,
      (l) => l.pointId,
    ));
  }

  function addPoint(): void {
    const id = `pt-${Date.now().toString(36)}`;
    store.update((p) => {
      p.points.push({ id, name: `新吊点 ${p.points.length + 1}`, pos: [0, 14.1, -3], ratedLoadKg: 500, note: '新增' });
      // 同时补一台绞车，避免引用缺失
      p.winches.push({ id: `wc-${id}`, name: `绞车 ${p.winches.length + 1}`, pointId: id, maxSpeed: 3.6, maxAccel: 6.5, travelMin: 3, travelMax: 17 });
    });
    render();
    toast('已新增吊点与配套绞车（记得在编排页绑定绳）');
  }

  const unsub = store.subscribe(render);
  render();
  return () => { unsub(); page.remove(); };
}
