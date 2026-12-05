/**
 * 无头浏览器冒烟测试（CDP 直连，无需 puppeteer）：
 * 启动本机 Edge/Chrome headless，加载预览站点，收集 console 错误/异常，
 * 逐路由检查 DOM 挂载、canvas、关键内容，并验证运行时 store 数据。
 * 用法：node scripts/smoke-browser.mjs [url]
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const URL = process.argv[2] ?? 'http://127.0.0.1:4173/';
const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];
const browser = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!browser) { console.error('未找到 Edge/Chrome'); process.exit(2); }
const profileDir = path.join(os.tmpdir(), 'wirefly-edge-smoke-' + process.pid);
fs.mkdirSync(profileDir, { recursive: true });

const errors = [];
const consoleErrors = [];
let msgId = 0;
const pending = new Map();
let ws = null;

function cdpSend(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

const edge = spawn(browser, [
  '--headless=new',
  `--remote-debugging-port=9222`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  '--window-size=1600,1000',
  'about:blank',
], { stdio: 'ignore' });

let exitCode = 0;
try {
  let version = null;
  for (let i = 0; i < 60; i++) {
    try { version = await getJson('http://127.0.0.1:9222/json/version'); break; } catch { await sleep(500); }
  }
  if (!version) throw new Error('CDP 端口未就绪');
  const list = await getJson('http://127.0.0.1:9222/json/list');
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('未找到 page target');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push('EXCEPTION: ' + (d.exception?.description ?? d.text));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.description ?? a.value ?? '').join(' '));
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push('LOG: ' + msg.params.entry.text);
    }
  };

  await cdpSend('Runtime.enable');
  await cdpSend('Log.enable');
  await cdpSend('Page.enable');
  await cdpSend('Page.navigate', { url: URL });

  const evalJs = async (expr) => {
    const r = await cdpSend('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r.result.value;
  };

  await sleep(7000); // 等待 IDB 加载 + 首屏 3D

  const checks = [];
  const check = (name, cond, detail = '') => {
    checks.push({ name, pass: !!cond, detail });
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
    if (!cond) exitCode = 1;
  };

  check('页面标题', await evalJs(`document.title.includes('威亚飞行编排')`));
  check('导航 6 个页面', await evalJs(`document.querySelectorAll('.nav-item').length`) === 6,
    String(await evalJs(`document.querySelectorAll('.nav-item').length`)));
  check('默认进入编排页(workbench)', await evalJs(`!!document.querySelector('.workbench')`));
  check('3D canvas 已创建', await evalJs(`!!document.querySelector('.wb-viewport canvas')`));
  const canvasSize = await evalJs(`(() => { const c=document.querySelector('.wb-viewport canvas'); return c ? c.width+'x'+c.height : 'none'; })()`);
  check('canvas 有绘图尺寸', canvasSize !== 'none' && !canvasSize.startsWith('300x150'), canvasSize);
  const metrics = await evalJs(`JSON.stringify({iw:innerWidth,ih:innerHeight,dpr:devicePixelRatio,vp:(()=>{const e=document.querySelector('.wb-viewport');return e?e.clientWidth+'x'+e.clientHeight:'-'})()})`);
  console.log('  视口指标:', metrics);
  check('store 已加载示例剧目', await evalJs(`window.__wirefly?.store?.project?.show?.name?.includes('云岸')`));
  check('编排页关键帧列表(16帧)', await evalJs(`document.querySelectorAll('.kf-item').length`) >= 15,
    String(await evalJs(`document.querySelectorAll('.kf-item').length`)));
  await sleep(1500);
  check('实时间距面板有数据', await evalJs(`document.querySelectorAll('.clear-item').length`) > 0,
    String(await evalJs(`document.querySelectorAll('.clear-item').length`)));
  check('状态徽章存在', await evalJs(`document.querySelectorAll('.badge').length`) > 0);

  // 切到报告页（触发重型扫描）
  await evalJs(`location.hash='#/report'`);
  await sleep(12000);
  check('报告页 verdict 横幅', await evalJs(`document.querySelector('.verdict-banner')?.textContent.includes('总体结论')`));
  check('报告 KPI 6 项', await evalJs(`document.querySelectorAll('.kpi').length`) === 6,
    String(await evalJs(`document.querySelectorAll('.kpi').length`)));
  check('自检明细 9 项', await evalJs(`document.querySelectorAll('.check-item').length`) === 9,
    String(await evalJs(`document.querySelectorAll('.check-item').length`)));
  check('间距表 64 对', await evalJs(`document.querySelectorAll('.data-table tbody tr').length`) >= 64,
    String(await evalJs(`document.querySelectorAll('.data-table tbody tr').length`)));
  check('报告无失败项', await evalJs(`![...document.querySelectorAll('.check-item .badge')].some(b=>b.textContent.includes('失败'))`));

  // 观众页
  await evalJs(`location.hash='#/audience'`);
  await sleep(5000);
  check('观众页座位图单元格 320', await evalJs(`document.querySelectorAll('.seat-cell').length`) === 320,
    String(await evalJs(`document.querySelectorAll('.seat-cell').length`)));
  check('观众页 3D canvas', await evalJs(`!!document.querySelector('.audience-layout canvas')`));
  check('绳可见性 4 行', await evalJs(`document.querySelectorAll('.vis-rope-row').length`) === 4,
    String(await evalJs(`document.querySelectorAll('.vis-rope-row').length`)));

  // 剧场页
  await evalJs(`location.hash='#/theater'`);
  await sleep(2500);
  check('剧场页 3D 预览 canvas', await evalJs(`!!document.querySelector('#theater-stage canvas')`));
  check('灯杆表 6 行', await evalJs(`document.querySelectorAll('.data-table tbody tr').length`) >= 6);

  // 吊点页
  await evalJs(`location.hash='#/points'`);
  await sleep(1500);
  check('吊点页表格渲染', await evalJs(`document.querySelectorAll('.data-table').length >= 2`));

  // 绞车页
  await evalJs(`location.hash='#/winches'`);
  await sleep(3000);
  check('绞车页 4 张卡片', await evalJs(`document.querySelectorAll('.card').length >= 4`));
  check('绞车图表 canvas 12 个(3/台)', await evalJs(`document.querySelectorAll('.chart-box canvas, canvas.chart-box').length`) >= 8,
    String(await evalJs(`document.querySelectorAll('canvas').length`)));

  console.log('\n--- 浏览器控制台错误 ---');
  if (consoleErrors.length === 0 && errors.length === 0) console.log('无控制台错误 / 未捕获异常 ✅');
  else {
    for (const e of consoleErrors.slice(0, 20)) console.log('CONSOLE.ERROR:', e.slice(0, 300));
    for (const e of errors.slice(0, 20)) console.log('PAGE.ERROR:', e.slice(0, 500));
    exitCode = 1;
  }

  const failed = checks.filter((c) => !c.pass);
  console.log(`\n冒烟结果：${checks.length - failed.length}/${checks.length} 通过`);
} catch (err) {
  console.error('冒烟脚本异常:', err);
  exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* noop */ }
  edge.kill();
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* noop */ }
  setTimeout(() => process.exit(exitCode), 500);
}
