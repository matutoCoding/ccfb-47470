/**
 * 命令行数值验证：npm run verify
 * 运行全部自检并打印绳-障碍最小间距表、绞车曲线峰值、急停摆幅。
 * 任一硬性验收失败则进程退出码 1。
 */
import { createDefaultProject } from '../src/core/seed';
import { runSelfCheck } from '../src/core/selfcheck';
import { sweepClearance } from '../src/core/collision';
import { buildAllWinchCurves } from '../src/core/rigging';
import { worstSwingOverShow } from '../src/core/swing';
import { scanAllSeats } from '../src/core/visibility';

const project = createDefaultProject();

console.log('============================================================');
console.log(' 舞台威亚系统 · 核心解算验证');
console.log(' 剧目：' + project.show.name);
console.log('============================================================\n');

const report = runSelfCheck(project);

console.log('【自检项】');
for (const it of report.items) {
  console.log(`${it.pass ? 'PASS' : 'FAIL'}  ${it.name}`);
  console.log(`      实测: ${it.measured}`);
  console.log(`      限值: ${it.limit}`);
  if (it.detail) console.log(`      说明: ${it.detail}`);
}
console.log('');

console.log('【绳 × 障碍物 全剧最小净间距（细化后，升序前 20）】');
const sweep = sweepClearance(project, { dt: 1 / 240 });
console.log(`扫描样本数/对: ${sweep.sampleCount}，碰撞对: ${sweep.hasCollision ? '有!!!' : '无'}\n`);
for (const p of sweep.pairs.slice(0, 20)) {
  const flag = p.status === 'collision' ? '✗接触' : p.status === 'warning' ? '⚠接近' : '✓安全';
  console.log(
    `${flag}  ${(p.clearance * 1000).toFixed(7).padStart(10)} mm  t=${p.t.toFixed(3).padStart(6)}s  ` +
    `${p.ropeName.padEnd(22)} × ${p.colliderName}`,
  );
}
console.log('');

console.log('【绞车运行曲线峰值（100Hz）】');
for (const c of buildAllWinchCurves(project, 100)) {
  const w = project.winches.find((x) => x.id === c.winchId)!;
  console.log(
    `${c.name.padEnd(10)} 绳长[${c.lengthMin.toFixed(2)}, ${c.lengthMax.toFixed(2)}]m  ` +
    `峰值|v|=${c.peakSpeed.toFixed(3)}/${w.maxSpeed} m/s ${c.speedOk ? '✓' : '✗超速'}  ` +
    `峰值|a|=${c.peakAccel.toFixed(3)}/${w.maxAccel} m/s² ${c.accelOk ? '✓' : '✗超加速'}  ` +
    `行程[${w.travelMin},${w.travelMax}] ${c.travelOk ? '✓' : '✗超行程'}`,
  );
}
console.log('');

console.log('【全剧最坏急停摆幅（能量法）】');
for (const w of worstSwingOverShow(project, 160)) {
  console.log(
    `${w.ropeId.padEnd(9)} t=${w.t.toFixed(2)}s  θmax=${(w.maxTheta * 180 / Math.PI).toFixed(1)}°  ` +
    `水平摆幅=${(w.maxAmplitude * 1000).toFixed(0)} mm  ` +
    `包络最小净距=${(w.estimate.minEnvelopeClearance * 1000).toFixed(0)} mm ` +
    `${w.estimate.envelopeCollision ? '✗包络接触' : '✓'} (${w.estimate.minEnvelopeCollider})`,
  );
}
console.log('');

console.log('【座位可见性扫描（时刻 2/6/8.2/11/14/17s，最易见绳的 8 个座位）】');
const rows = scanAllSeats(project, [2, 6, 8.2, 11, 14, 17]);
for (const r of rows.slice(0, 8)) {
  console.log(`${r.seat.label.padEnd(34)} worstAvg=${(r.worstAvg * 100).toFixed(0)}% @t=${r.worstT}s 高风险时刻=${r.highRiskTimes}`);
}
console.log(`... 共 ${rows.length} 个座位`);
console.log('');

console.log('============================================================');
console.log(` 核心验收: 反解最大误差 = ${(report.maxInverseErrorM * 1000).toExponential(3)} mm (阈值 10 mm)`);
console.log(` GN 绳长闭合残差       = ${(report.maxLengthClosureM * 1000).toExponential(3)} mm`);
console.log(` 曲线保真最大误差       = ${(report.maxCurveFidelityErrorM * 1000).toFixed(4)} mm`);
console.log(` 全剧最小净间距         = ${(report.globalMinClearanceM * 1000).toFixed(2)} mm`);
console.log(` 自检总结果             = ${report.ok ? '全部通过 ✓' : '存在失败 ✗'}`);
console.log('============================================================');

if (!report.ok || report.maxInverseErrorM >= 0.01 || sweep.hasCollision) {
  process.exit(1);
}
