/**
 * 灯杆站位数据驱动调参：
 * 对每个灯杆固定 Z 站位与半径，在 Y 高度上扫描，
 * 用四根绳在全时间轴的 YZ 投影线段计算最坏净距（对横跨 X 的灯杆是保守模型），
 * 输出推荐杆高与“目标近距”高度。用法：npx tsx scripts/place-bars.ts
 */
import { createDefaultProject } from '../src/core/seed';
import { solveShowAt } from '../src/core/rigging';
import { pointSegmentDistance } from '../src/core/math3d';
import type { Vec3 } from '../src/core/types';

const project = createDefaultProject();
const duration = project.show.duration;
const N = 900; // 时间采样

// 预计算每根绳的 YZ 线段序列（anchorYZ -> attachYZ）
interface YZSeg { ropeId: string; ay: number; az: number; py: number; pz: number; ropeR: number; t: number; }
const segs: YZSeg[] = [];
for (let i = 0; i <= N; i++) {
  const t = (i / N) * duration;
  const states = solveShowAt(project, t);
  for (const s of states) {
    segs.push({
      ropeId: s.rope.id,
      ay: s.anchor[1], az: s.anchor[2],
      py: s.attach[1], pz: s.attach[2],
      ropeR: s.rope.radius, t,
    });
  }
}

/** 灯杆在 (Yb,Zb)（视为沿 X 无限长）时，对所有绳段的最坏净距 */
function worstClearance(Yb: number, Zb: number, barR: number): { min: number; ropeId: string; t: number } {
  let min = Infinity;
  let ropeId = '';
  let tMin = 0;
  const pt: Vec3 = [0, Yb, Zb]; // pointSegmentDistance 只用后两维? 它是 3D 的，给 X=0 会引入 X 差！
  // 用专用 2D 距离
  for (const sg of segs) {
    const d = distPointSeg2D(Yb, Zb, sg.ay, sg.az, sg.py, sg.pz);
    const cl = d - sg.ropeR - barR;
    if (cl < min) { min = cl; ropeId = sg.ropeId; tMin = sg.t; }
  }
  void pt;
  return { min, ropeId, t: tMin };
}

function distPointSeg2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let u = 0;
  if (lenSq > 1e-12) u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + u * dx, cy = ay + u * dy;
  return Math.hypot(px - cx, py - cy);
}

const stations = [
  { id: 'lb-f1', name: '一道(台口内)', Z: -1.05, r: 0.075, yLo: 7.0, yHi: 11.5, prefer: 7.7 },
  { id: 'lb-f2', name: '二道(中区)', Z: -3.35, r: 0.085, yLo: 8.5, yHi: 13.0, prefer: 10.7 },
  { id: 'lb-f3', name: '三道(后区)', Z: -6.7, r: 0.075, yLo: 7.0, yHi: 12.0, prefer: 9.1 },
  { id: 'lb-f4', name: '四道(高空特技)', Z: -2.15, r: 0.06, yLo: 9.5, yHi: 13.5, prefer: 11.7 },
];

for (const st of stations) {
  console.log(`\n=== ${st.id} ${st.name}  Z=${st.Z} r=${st.r} ===`);
  // 粗扫 + 记录曲线
  const curve: Array<{ y: number; min: number; rope: string; t: number }> = [];
  for (let y = st.yLo; y <= st.yHi + 1e-9; y += 0.05) {
    const w = worstClearance(y, st.Z, st.r);
    curve.push({ y: Math.round(y * 100) / 100, min: w.min, rope: w.ropeId, t: w.t });
  }
  // 打印每 0.5m 的值
  for (let i = 0; i < curve.length; i += 10) {
    const c = curve[i];
    console.log(`  Y=${c.y.toFixed(2)}  worstMin=${(c.min * 1000).toFixed(0).padStart(7)}mm  by ${c.rope}@t=${c.t.toFixed(1)}`);
  }
  // 最优（最大最小净距）高度
  const best = curve.reduce((a, b) => (b.min > a.min ? b : a));
  // 目标近距：找 min 最接近 0.32m 且 >=0.26 的高度（制造警戒级近距）
  const target = 0.32;
  const candidates = curve.filter((c) => c.min >= 0.26 && c.min <= 0.6);
  const near = candidates.length ? candidates.reduce((a, b) => (Math.abs(b.min - target) < Math.abs(a.min - target) ? b : a)) : null;
  console.log(`  >> 最安全高度 Y=${best.y.toFixed(2)} 最坏净距=${(best.min * 1000).toFixed(0)}mm (${best.rope}@${best.t.toFixed(1)})`);
  if (near) console.log(`  >> 推荐近距高度 Y=${near.y.toFixed(2)} 最坏净距=${(near.min * 1000).toFixed(0)}mm (${near.rope}@${near.t.toFixed(1)})  ← 警戒演示`);
  else console.log(`  >> 目标 260-600mm 区间无可行高度；取最安全高度`);
}
