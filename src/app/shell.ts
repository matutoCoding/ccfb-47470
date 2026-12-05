/** 应用外壳：侧边导航 + 页头 + 哈希路由，负责页面挂载与卸载清理（three 场景 dispose）。 */
import { h, clear } from '../ui/dom';
import { ROUTES, currentRoute, store, type RouteId } from './store';
import { mountTheaterPage } from '../pages/theater';
import { mountPointsPage } from '../pages/points';
import { mountWinchesPage } from '../pages/winches';
import { mountChoreoPage } from '../pages/choreo';
import { mountAudiencePage } from '../pages/audience';
import { mountReportPage } from '../pages/report';

const MOUNTERS: Record<RouteId, (host: HTMLElement) => () => void> = {
  theater: mountTheaterPage,
  points: mountPointsPage,
  winches: mountWinchesPage,
  choreo: mountChoreoPage,
  audience: mountAudiencePage,
  report: mountReportPage,
};

export function mountShell(app: HTMLElement): () => void {
  const navItems: HTMLAnchorElement[] = [];
  const nav = h('nav', { class: 'nav' }, ROUTES.map((r) => {
    const a = h('a', { class: 'nav-item', href: r.path }, [
      h('span', { class: 'ico', text: r.icon }),
      h('span', { class: 'txt' }, [h('b', { text: r.label }), h('small', { text: r.desc })]),
    ]) as HTMLAnchorElement;
    navItems.push(a);
    return a;
  }));

  const saveDot = h('span', { class: 'dot' });
  const saveText = h('span', { text: '数据自动保存 · IndexedDB' });
  const sidebar = h('aside', { class: 'sidebar' }, [
    h('div', { class: 'brand' }, [
      h('div', { class: 'brand-logo' }, [
        h('span', { class: 'mark', text: '🎪' }),
        h('span', {}, 'WireFly 威亚安全系统'),
      ]),
      h('div', { class: 'brand-sub', text: '舞台飞行编排 · 绳长反解 · 碰撞与可见性校核' }),
    ]),
    nav,
    h('div', { class: 'sidebar-foot' }, [
      h('div', { class: 'save-state' }, [saveDot, saveText]),
      h('div', { style: { marginTop: '6px' }, text: 'TypeScript + three.js · 解算全部在本地浏览器完成' }),
    ]),
  ]);

  const headTitle = h('h1', { text: '' });
  const headDesc = h('span', { class: 'desc' });
  const projPill = h('span', { class: 'pill', text: store.project.show.name });
  const head = h('header', { class: 'page-head' }, [headTitle, headDesc, h('div', { class: 'spacer' }), projPill]);
  const host = h('div', { id: 'page-host' });
  const main = h('main', { class: 'main' }, [head, host]);

  app.appendChild(sidebar);
  app.appendChild(main);

  let cleanup: (() => void) | null = null;
  let current: RouteId | null = null;

  function renderRoute(): void {
    const route = currentRoute();
    if (route === current && host.children.length) return; // 同路由重复事件不重挂
    current = route;
    navItems.forEach((a, i) => a.classList.toggle('active', ROUTES[i].id === route));
    const meta = ROUTES.find((r) => r.id === route)!;
    headTitle.textContent = meta.label;
    headDesc.textContent = meta.desc;
    projPill.textContent = store.project.show.name;
    if (cleanup) { try { cleanup(); } catch (err) { console.error('页面清理失败', err); } cleanup = null; }
    clear(host);
    cleanup = MOUNTERS[route](host);
  }

  // 保存状态灯：订阅 store 事件做简单闪烁
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const unsub = store.subscribe(() => {
    saveDot.classList.add('saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveDot.classList.remove('saving'), 800);
    projPill.textContent = store.project.show.name;
  });

  window.addEventListener('hashchange', renderRoute);
  renderRoute();

  return () => {
    window.removeEventListener('hashchange', renderRoute);
    unsub();
    if (cleanup) cleanup();
    app.innerHTML = '';
  };
}
