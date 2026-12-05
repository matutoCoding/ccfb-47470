/**
 * 导出工具：绞车运行曲线 CSV、完整工程 JSON、安全报告 HTML。
 * 全部在浏览器端生成 Blob 并触发下载（纯前端，无服务端）。
 */
import type { Project } from './types';
import { buildAllWinchCurves, type WinchCurve } from './rigging';
import { sweepClearance } from './collision';
import { runSelfCheck } from './selfcheck';
import { worstSwingOverShow } from './swing';
import { scanAllSeats } from './visibility';

function download(filename: string, content: string | Blob, mime = 'text/plain;charset=utf-8'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function csvCell(x: number | string): string {
  const s = String(x);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 单台绞车（单根绳）运行曲线 CSV */
export function exportWinchCsv(curve: WinchCurve, winchName?: string): void {
  const head = 'time_s,rope_length_m,speed_mps,acceleration_mps2';
  const lines = curve.points.map((p) =>
    [p.t.toFixed(4), p.length.toFixed(5), p.speed.toFixed(5), p.accel.toFixed(5)].map(csvCell).join(','),
  );
  const name = (winchName ?? curve.name).replace(/[\\/:*?"<>|\s]+/g, '_');
  download(`winch-curve_${name}_${curve.sampleDt > 0 ? Math.round(1 / curve.sampleDt) : 100}hz.csv`,
    '﻿' + [head, ...lines].join('\r\n'), 'text/csv;charset=utf-8');
}

/** 全部绞车曲线合并 CSV（带 winch 列） */
export function exportAllWinchCsv(project: Project, sampleHz = 100): void {
  const curves = buildAllWinchCurves(project, sampleHz);
  const head = 'winch_id,winch_name,rope_id,time_s,rope_length_m,speed_mps,acceleration_mps2';
  const lines: string[] = [head];
  for (const c of curves) {
    for (const p of c.points) {
      lines.push([c.winchId, c.name, c.ropeId, p.t.toFixed(4), p.length.toFixed(5), p.speed.toFixed(5), p.accel.toFixed(5)]
        .map(csvCell).join(','));
    }
  }
  download(`all-winch-curves_${project.show.id}_${sampleHz}hz.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

/** 完整工程 JSON（备份/交换） */
export function exportProjectJson(project: Project): void {
  download(`${project.id}.json`, JSON.stringify(project, null, 2), 'application/json;charset=utf-8');
}

/** 导入工程 JSON（校验基本结构） */
export function parseProjectJson(text: string): Project {
  const p = JSON.parse(text) as Project;
  if (!p || !p.theater || !p.show || !Array.isArray(p.show.ropes) || !Array.isArray(p.points) || !Array.isArray(p.winches)) {
    throw new Error('文件不是有效的工程 JSON（缺少 theater/show/points/winches）');
  }
  return p;
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

/** 生成独立的安全报告 HTML 并下载 */
export function exportSafetyReportHtml(project: Project): void {
  const check = runSelfCheck(project);
  const sweep = sweepClearance(project, { dt: 1 / 240 });
  const curves = buildAllWinchCurves(project, 100);
  const swings = worstSwingOverShow(project, 120);
  const seats = scanAllSeats(project, [2, 6, 8.2, 11, 14, 17]).slice(0, 12);
  const now = new Date().toLocaleString('zh-CN');

  const pairRows = sweep.pairs.map((p) => {
    const color = p.status === 'collision' ? '#c0392b' : p.status === 'warning' ? '#d9822b' : '#1e8e5a';
    const label = p.status === 'collision' ? '接触/穿透' : p.status === 'warning' ? '接近警告' : '安全';
    return `<tr>
      <td>${esc(p.ropeName)}</td><td>${esc(p.colliderName)}</td><td>${esc(p.categoryLabel)}</td>
      <td style="text-align:right">${(p.clearance * 1000).toFixed(1)}</td>
      <td style="text-align:right">${p.t.toFixed(2)}</td>
      <td style="color:${color};font-weight:700">${label}</td></tr>`;
  }).join('');

  const curveRows = curves.map((c) => {
    const w = project.winches.find((x) => x.id === c.winchId)!;
    const ok = c.speedOk && c.accelOk && c.travelOk;
    return `<tr><td>${esc(c.name)}</td><td style="text-align:right">${c.lengthMin.toFixed(2)}~${c.lengthMax.toFixed(2)}</td>
      <td style="text-align:right">${c.peakSpeed.toFixed(2)} / ${w.maxSpeed}</td>
      <td style="text-align:right">${c.peakAccel.toFixed(2)} / ${w.maxAccel}</td>
      <td style="color:${ok ? '#1e8e5a' : '#c0392b'};font-weight:700">${ok ? '合规' : '超限'}</td></tr>`;
  }).join('');

  const swingRows = swings.map((w) => `<tr><td>${esc(w.ropeId)}</td><td style="text-align:right">${w.t.toFixed(2)}</td>
    <td style="text-align:right">${(w.maxTheta * 180 / Math.PI).toFixed(1)}°</td>
    <td style="text-align:right">${(w.maxAmplitude * 1000).toFixed(0)}</td>
    <td style="text-align:right">${(w.estimate.minEnvelopeClearance * 1000).toFixed(0)}</td>
    <td>${esc(w.estimate.minEnvelopeCollider)}</td></tr>`).join('');

  const seatRows = seats.map((r) => `<tr><td>${esc(r.seat.label)}</td><td style="text-align:right">${(r.worstAvg * 100).toFixed(0)}%</td>
    <td style="text-align:right">${r.worstT.toFixed(1)}s</td><td style="text-align:right">${r.highRiskTimes}/6</td></tr>`).join('');

  const checkRows = check.items.map((i) => `<tr><td>${i.pass ? '✅' : '❌'}</td><td>${esc(i.name)}</td><td>${esc(i.measured)}</td><td>${esc(i.limit)}</td></tr>`).join('');

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>威亚飞行安全报告 · ${esc(project.show.name)}</title>
<style>
 body{font-family:"Microsoft YaHei",system-ui,sans-serif;margin:0;background:#f4f5f7;color:#1f2430}
 .wrap{max-width:1080px;margin:0 auto;padding:32px}
 h1{font-size:24px;margin:0 0 4px} h2{font-size:18px;margin:28px 0 10px;border-left:4px solid #2f6fed;padding-left:10px}
 .meta{color:#667085;font-size:13px;margin-bottom:20px}
 .verdict{padding:16px 20px;border-radius:10px;font-size:16px;font-weight:700;margin:16px 0}
 .pass{background:#e7f6ee;color:#176b45;border:1px solid #9fd8bd}
 .fail{background:#fdecea;color:#a02618;border:1px solid #f3b6ae}
 table{width:100%;border-collapse:collapse;background:#fff;font-size:13px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
 th,td{border:1px solid #e3e6ec;padding:7px 9px;text-align:left} th{background:#eef2fb}
 .kpi{display:flex;gap:14px;flex-wrap:wrap;margin:14px 0}
 .kpi div{background:#fff;border-radius:10px;padding:14px 18px;box-shadow:0 1px 3px rgba(0,0,0,.06);min-width:170px}
 .kpi b{display:block;font-size:22px;color:#2f6fed} .kpi span{font-size:12px;color:#667085}
 @media print{body{background:#fff}.wrap{padding:0}}
</style></head><body><div class="wrap">
<h1>舞台威亚飞行编排 · 安全校核报告</h1>
<div class="meta">剧目：${esc(project.show.name)}　|　剧场：${esc(project.theater.name)}　|　生成时间：${now}　|　工具：WireFly Safety（本地解算）</div>
<div class="verdict ${check.ok && !sweep.hasCollision ? 'pass' : 'fail'}">
  总体结论：${check.ok && !sweep.hasCollision ? '✔ 自检全部通过，全时段绳-障碍物无接触，剧目可进入排练/装台复核' : '✘ 存在未通过项或接触，禁止放行，需修改编排/站位后重新校核'}
</div>
<div class="kpi">
  <div><b>${(check.maxInverseErrorM * 1000).toExponential(2)} mm</b><span>绳长反解最大误差（阈值 10mm）</span></div>
  <div><b>${(check.globalMinClearanceM * 1000).toFixed(0)} mm</b><span>全剧绳-障碍最小净间距</span></div>
  <div><b>${sweep.pairs.filter((p) => p.status === 'warning').length}</b><span>接近警告对数（&lt;350mm）</span></div>
  <div><b>${sweep.pairs.filter((p) => p.status === 'collision').length}</b><span>接触/穿透对数</span></div>
  <div><b>${curves.filter((c) => c.speedOk && c.accelOk && c.travelOk).length}/${curves.length}</b><span>绞车曲线合规数</span></div>
</div>
<h2>一、数值自检</h2><table><thead><tr><th>结果</th><th>检查项</th><th>实测</th><th>限值</th></tr></thead><tbody>${checkRows}</tbody></table>
<h2>二、绳 × 灯杆/布景/结构 全时段最小净间距（240Hz 扫描+极值细化，共 ${sweep.pairs.length} 对）</h2>
<table><thead><tr><th>绳</th><th>障碍物</th><th>类别</th><th>最小净距 mm</th><th>时刻 s</th><th>状态</th></tr></thead><tbody>${pairRows}</tbody></table>
<h2>三、绞车运行曲线峰值与约束（100Hz 采样）</h2>
<table><thead><tr><th>绞车</th><th>绳长范围 m</th><th>峰值速度 m/s（限值）</th><th>峰值加速度 m/s²（限值）</th><th>结论</th></tr></thead><tbody>${curveRows}</tbody></table>
<h2>四、急停摆动幅度估算（全剧最坏采样）</h2>
<table><thead><tr><th>绳</th><th>时刻 s</th><th>最大摆角</th><th>水平摆幅 mm</th><th>摆动包络最小净距 mm</th><th>最近障碍物</th></tr></thead><tbody>${swingRows}</tbody></table>
<h2>五、观众座位绳可见性扫描（最易见绳的 12 个座位；时刻 2/6/8.2/11/14/17s）</h2>
<table><thead><tr><th>座位</th><th>最差平均可见率</th><th>最差时刻</th><th>高风险时刻数</th></tr></thead><tbody>${seatRows}</tbody></table>
<p class="meta" style="margin-top:28px">本报告由浏览器本地 TypeScript 解算生成：绳长为端点闭合几何反解；间距为线段-胶囊/AABB 精确距离加时间极值细化；急停为能量法+平面摆积分；可见性为视线-遮挡体求交。报告不替代现场装台后的实测与安全总监签字。</p>
</div></body></html>`;

  download(`safety-report_${project.show.id}_${Date.now()}.html`, html, 'text/html;charset=utf-8');
}
