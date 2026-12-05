/** 页面 1：剧场建模 —— 台口/栅顶/灯杆/包厢/布景尺寸录入与 3D 预览。 */
import { h, card, button, numberField, textField, dataTable, badge, modal, clear } from '../ui/dom';
import { store } from '../app/store';
import { StageScene } from '../three/StageScene';
import { toast } from '../ui/toast';
import type { LightBar, SceneryBox, BoxVenue, Vec3 } from '../core/types';

export function mountTheaterPage(root: HTMLElement): () => void {
  const page = h('div', { class: 'page-body' }, []);
  root.appendChild(page);

  const previewWrap = h('div', { class: 'card', style: { position: 'sticky', top: '0' } }, [
    h('div', { class: 'card-head' }, [
      h('h3', { class: 'card-title', text: '剧场 3D 预览' }),
      h('div', { class: 'card-actions' }, [
        button('重置视角', () => scene?.resetCamera(), { kind: 'sm' }),
      ]),
    ]),
    h('div', { class: 'card-body', style: { padding: '0' } }, [
      h('div', { id: 'theater-stage', style: { height: '480px', position: 'relative' } }),
    ]),
  ]);

  const dimsCard = card('剧场总体尺寸（米）', [
    h('div', { class: 'form-row' }, [
      numberField({ label: '台口净宽', value: store.project.theater.prosceniumWidth, step: 0.1, min: 4, max: 40, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.prosceniumWidth = v; }) }),
      numberField({ label: '台口净高', value: store.project.theater.prosceniumHeight, step: 0.1, min: 4, max: 20, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.prosceniumHeight = v; }) }),
      numberField({ label: '台口墙厚', value: store.project.theater.prosceniumThickness, step: 0.05, min: 0.2, max: 3, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.prosceniumThickness = v; }) }),
    ]),
    h('div', { class: 'form-row' }, [
      numberField({ label: '舞台总宽', value: store.project.theater.stageWidth, step: 0.5, min: 8, max: 50, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.stageWidth = v; }) }),
      numberField({ label: '舞台进深', value: store.project.theater.stageDepth, step: 0.5, min: 4, max: 40, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.stageDepth = v; }) }),
      numberField({ label: '栅顶标高', value: store.project.theater.gridHeight, step: 0.1, min: 8, max: 30, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.gridHeight = v; }) }),
      numberField({ label: '观众厅进深', value: store.project.theater.auditoriumDepth, step: 0.5, min: 8, max: 50, unit: 'm', onCommit: (v) => store.update((p) => { p.theater.auditoriumDepth = v; }) }),
    ]),
    h('div', { class: 'note-box mt-8', html: '坐标系：原点为台口线中点的舞台面；Y 竖直向上，+Z 朝向观众席，+X 为观众面向舞台时的右侧。台口墙三段碰撞体随尺寸/布景列表中的 <code>st-prosc-*</code> 同步。' }),
  ]);

  const barsCard = card(`灯杆列表（${store.project.theater.lightBars.length}）`, [], {
    actions: [button('＋ 添加灯杆', () => editBar(null), { kind: 'primary' })],
  });
  const barsTableHost = h('div');
  barsCard.querySelector('.card-body')!.appendChild(barsTableHost);

  const boxesCard = card(`二层包厢（${store.project.theater.boxes.length}）`, []);
  const boxesHost = h('div');
  boxesCard.querySelector('.card-body')!.appendChild(boxesHost);

  const sceneryCard = card(`布景 / 结构碰撞体（${store.project.theater.scenery.length}）`, [], {
    actions: [button('＋ 添加碰撞体', () => editScenery(null), { kind: 'primary' })],
  });
  const sceneryHost = h('div');
  sceneryCard.querySelector('.card-body')!.appendChild(sceneryHost);

  const leftCol = h('div', { class: 'grid', style: { gap: '16px' } }, [dimsCard, barsCard, boxesCard, sceneryCard]);
  const layout = h('div', { class: 'grid grid-2', style: { gridTemplateColumns: 'minmax(0,1.55fr) minmax(320px,1fr)', alignItems: 'start' } }, [leftCol, previewWrap]);
  page.appendChild(layout);

  root.appendChild(page);

  // 3D 预览（容器已挂入文档，可同步创建）
  let scene: StageScene | null = null;
  let pageDisposed = false;
  const stageEl = document.getElementById('theater-stage')!;
  scene = new StageScene(stageEl, store.project, {});
  scene.setCamera([17, 12, 19], [0, 5.5, -2.5]);

  function renderBars(): void {
    clear(barsTableHost);
    const bars = store.project.theater.lightBars;
    barsTableHost.appendChild(dataTable<LightBar>([
      { title: '名称', render: (b) => h('div', {}, [h('b', { text: b.name }), h('div', { class: 'small muted', text: b.purpose ?? '' })]) },
      { title: '轴线 A → B (m)', render: (b) => h('span', { class: 'mono small', text: `${fmt3(b.a)} → ${fmt3(b.b)}` }) },
      { title: '半径', align: 'right', render: (b) => h('span', { class: 'mono', text: `${(b.radius * 1000).toFixed(0)} mm` }) },
      { title: '操作', align: 'right', render: (b) => h('div', { class: 'row-actions' }, [
        h('button', { class: 'icon-btn', title: '编辑', text: '✎', on: { click: () => editBar(b) } }),
        h('button', { class: 'icon-btn danger', title: '删除', text: '🗑', on: { click: () => {
          store.update((p) => { p.theater.lightBars = p.theater.lightBars.filter((x) => x.id !== b.id); });
          refreshAll(); toast('已删除灯杆');
        } } }),
      ]) },
    ], bars, (b) => b.id));
  }

  function renderBoxes(): void {
    clear(boxesHost);
    boxesHost.appendChild(dataTable<BoxVenue>([
      { title: '包厢', render: (b) => h('div', {}, [h('b', { text: b.name }), h('div', { class: 'small muted', text: `${b.rows}排×${b.cols}座 · 地面 Y=${b.floorY}m` })]) },
      { title: '包围盒 min/max', render: (b) => h('span', { class: 'mono small', text: `${fmt3(b.min)} / ${fmt3(b.max)}` }) },
      { title: '操作', align: 'right', render: (b) => h('div', { class: 'row-actions' }, [
        h('button', { class: 'icon-btn', title: '编辑', text: '✎', on: { click: () => editBox(b) } }),
      ]) },
    ], store.project.theater.boxes, (b) => b.id));
  }

  function renderScenery(): void {
    clear(sceneryHost);
    sceneryHost.appendChild(dataTable<SceneryBox>([
      { title: '名称', render: (s) => h('div', {}, [h('b', { text: s.name }), h('span', { class: 'pill', text: categoryLabel(s.category) })]) },
      { title: '类别', render: (s) => categoryBadge(s.category) },
      { title: 'AABB min/max (m)', render: (s) => h('span', { class: 'mono small', text: `${fmt3(s.min)} / ${fmt3(s.max)}` }) },
      { title: '操作', align: 'right', render: (s) => h('div', { class: 'row-actions' }, [
        h('button', { class: 'icon-btn', title: '编辑', text: '✎', on: { click: () => editScenery(s) } }),
        h('button', { class: 'icon-btn danger', title: '删除', text: '🗑', on: { click: () => {
          store.update((p) => { p.theater.scenery = p.theater.scenery.filter((x) => x.id !== s.id); });
          refreshAll(); toast('已删除碰撞体');
        } } }),
      ]) },
    ], store.project.theater.scenery, (s) => s.id));
  }

  function refreshAll(): void {
    renderBars(); renderBoxes(); renderScenery();
    scene?.setProject(store.project);
  }

  const unsub = store.subscribe(() => {
    // 尺寸字段提交后整体刷新预览与表格
    refreshAll();
  });

  function editBar(bar: LightBar | null): void {
    const isNew = !bar;
    const draft: LightBar = bar ? JSON.parse(JSON.stringify(bar)) : {
      id: `lb-${Date.now().toString(36)}`, name: '新灯杆',
      a: [-4, 9, -3], b: [4, 9, -3], radius: 0.07, purpose: '',
    };
    const body = h('div', { class: 'grid grid-2', style: { gap: '12px' } });
    const nameF = textField({ label: '名称', value: draft.name, onCommit: (v) => { draft.name = v; } });
    const purposeF = textField({ label: '用途备注', value: draft.purpose ?? '', onCommit: (v) => { draft.purpose = v; } });
    body.append(nameF, purposeF);
    const vecEditor = (label: string, key: 'a' | 'b', val: Vec3) => {
      const row = h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, [
        numberField({ label: `${label} X`, value: val[0], step: 0.1, digits: 2, onCommit: (v) => { draft[key][0] = v; } }),
        numberField({ label: `${label} Y（高）`, value: val[1], step: 0.1, digits: 2, onCommit: (v) => { draft[key][1] = v; } }),
        numberField({ label: `${label} Z（深）`, value: val[2], step: 0.1, digits: 2, onCommit: (v) => { draft[key][2] = v; } }),
      ]);
      return row;
    };
    body.appendChild(vecEditor('A 端', 'a', draft.a));
    body.appendChild(vecEditor('B 端', 'b', draft.b));
    body.appendChild(numberField({ label: '杆半径 (m)', value: draft.radius, step: 0.005, min: 0.01, max: 0.5, digits: 3, onCommit: (v) => { draft.radius = v; } }));
    const m = modal(isNew ? '添加灯杆' : `编辑灯杆 · ${bar!.name}`, body, [
      button('取消', () => m.close()),
      button('保存', () => {
        if (dist(draft.a, draft.b) < 0.1) { toast('灯杆两端距离过短'); return; }
        store.update((p) => {
          if (isNew) p.theater.lightBars.push(draft);
          else {
            const i = p.theater.lightBars.findIndex((x) => x.id === draft.id);
            if (i >= 0) p.theater.lightBars[i] = draft;
          }
        });
        m.close(); refreshAll(); toast('灯杆已保存');
      }, { kind: 'primary' }),
    ]);
  }

  function editScenery(sc: SceneryBox | null): void {
    const isNew = !sc;
    const draft: SceneryBox = sc ? JSON.parse(JSON.stringify(sc)) : {
      id: `sc-${Date.now().toString(36)}`, name: '新碰撞体', category: 'scenery',
      min: [-1, 0, -4], max: [1, 3, -3],
    };
    const body = h('div', {});
    const categorySelect = h('select', { class: 'input', on: { change: (e) => { draft.category = (e.target as HTMLSelectElement).value as SceneryBox['category']; } } }, [
      h('option', { value: 'scenery', text: '布景' }),
      h('option', { value: 'railing', text: '栏杆' }),
      h('option', { value: 'structure', text: '结构' }),
    ]) as HTMLSelectElement;
    categorySelect.value = draft.category;
    body.appendChild(h('div', { class: 'form-row' }, [
      textField({ label: '名称', value: draft.name, onCommit: (v) => { draft.name = v; } }),
      h('label', { class: 'field' }, [h('span', { class: 'field-label', text: '类别' }), categorySelect]),
    ]));
    function vecRow(label: string, val: Vec3): HTMLElement {
      return h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, [
        numberField({ label: `${label} X`, value: val[0], step: 0.1, digits: 2, onCommit: (v) => { val[0] = v; } }),
        numberField({ label: `${label} Y`, value: val[1], step: 0.1, digits: 2, onCommit: (v) => { val[1] = v; } }),
        numberField({ label: `${label} Z`, value: val[2], step: 0.1, digits: 2, onCommit: (v) => { val[2] = v; } }),
      ]);
    }
    body.appendChild(vecRow('min 角点', draft.min));
    body.appendChild(vecRow('max 角点', draft.max));
    const m = modal(isNew ? '添加碰撞体' : `编辑碰撞体 · ${sc!.name}`, body, [
      button('取消', () => m.close()),
      button('保存', () => {
        store.update((p) => {
          if (isNew) p.theater.scenery.push(draft);
          else { const i = p.theater.scenery.findIndex((x) => x.id === draft.id); if (i >= 0) p.theater.scenery[i] = draft; }
        });
        m.close(); refreshAll(); toast('碰撞体已保存');
      }, { kind: 'primary' }),
    ]);
  }

  function editBox(box: BoxVenue): void {
    const draft: BoxVenue = JSON.parse(JSON.stringify(box));
    const body = h('div', {}, [
      h('div', { class: 'form-row' }, [
        textField({ label: '包厢名称', value: draft.name, onCommit: (v) => { draft.name = v; } }),
        numberField({ label: '地面标高', value: draft.floorY, step: 0.1, unit: 'm', digits: 2, onCommit: (v) => { draft.floorY = v; } }),
      ]),
      h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, [
        numberField({ label: 'min X', value: draft.min[0], step: 0.1, digits: 2, onCommit: (v) => { draft.min[0] = v; } }),
        numberField({ label: 'min Y', value: draft.min[1], step: 0.1, digits: 2, onCommit: (v) => { draft.min[1] = v; } }),
        numberField({ label: 'min Z', value: draft.min[2], step: 0.1, digits: 2, onCommit: (v) => { draft.min[2] = v; } }),
      ]),
      h('div', { class: 'form-row', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, [
        numberField({ label: 'max X', value: draft.max[0], step: 0.1, digits: 2, onCommit: (v) => { draft.max[0] = v; } }),
        numberField({ label: 'max Y', value: draft.max[1], step: 0.1, digits: 2, onCommit: (v) => { draft.max[1] = v; } }),
        numberField({ label: 'max Z', value: draft.max[2], step: 0.1, digits: 2, onCommit: (v) => { draft.max[2] = v; } }),
      ]),
    ]);
    const m = modal(`编辑包厢 · ${box.name}`, body, [
      button('取消', () => m.close()),
      button('保存', () => {
        store.update((p) => { const i = p.theater.boxes.findIndex((x) => x.id === draft.id); if (i >= 0) p.theater.boxes[i] = draft; });
        m.close(); refreshAll(); toast('包厢已保存');
      }, { kind: 'primary' }),
    ]);
  }

  renderBars(); renderBoxes(); renderScenery();

  return () => {
    pageDisposed = true;
    unsub();
    scene?.dispose();
    page.remove();
  };
}

function fmt3(v: Vec3): string {
  return v.map((x) => x.toFixed(2)).join(', ');
}
function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function categoryLabel(c: SceneryBox['category']): string {
  return c === 'scenery' ? '布景' : c === 'railing' ? '栏杆' : '结构';
}
function categoryBadge(c: SceneryBox['category']): HTMLElement {
  return badge(c === 'scenery' ? 'accent' : c === 'railing' ? 'warn' : 'neutral', categoryLabel(c));
}
