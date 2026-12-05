/**
 * 灯杆 3D 站位搜索（使用与正式校核相同的 segmentSegmentClosest）。
 * 预计算全时间轴的四根绳段，对候选灯杆 (Y,Z,跨距) 求全绳段最坏净距，
 * 分别给出“最安全杆位”与“目标近距杆位（制造受控近距演示）”。
 * 用法：npx tsx scripts/place-bars3d.ts
 */
import { createDefaultProject } from '../src/core/seed';
import { solveShowAt } from '../src/core/rigging';
import { segmentSegmentClosest } from '../src/core/math3d';
import type { Vec3 } from '../src/core/types';

const project = createDefaultProject();
const duration = project.show.duration;
const N = 1600; // 时间采样（dt≈12.5ms）

interface RopeSeg { a: Vec3; b: Vec3; ropeR: number; ropeId: string; t: number; }
const ropeSegs: RopeSeg[] = [];
for (let i = 0; i <= N; i++) {
  const t = (i / N) * duration;
  for (const s of solveShowAt(project, t)) {
    ropeSegs.push({ a: s.anchor, b: s.attach, ropeR: s.rope.radius, ropeId: s.rope.id, t });
  }
}
console.log(`预计算绳段 ${ropeSegs.length} 条`);

function worstForBar(Y: number, Z: number, halfX: number, r: number): { cl: number; ropeId: string; t: number; cx: number } {
  const ba: Vec3 = [-halfX, Y, Z];
  const bb: Vec3 = [halfX, Y, Z];
  let min = Infinity;
  let ropeId = '';
  let tMin = 0;
  let cx = 0;
  for (const rs of ropeSegs) {
    const c = segmentSegmentClosest(rs.a, rs.b, ba, bb);
    const cl = c.dist - rs.ropeR - r;
    if (cl < min) { min = cl; ropeId = rs.ropeId; tMin = rs.t; cx = c.c2[0]; }
  }
  return { cl: min, ropeId, t: tMin, cx };
}

interface BarSpec { id: string; name: string; halfX: number; r: number; yRange: [number, number]; zRange: [number, number]; target: number; }
const specs: BarSpec[] = [
  { id: 'lb-f1', name: '一道(台口内)', halfX: 8.8, r: 0.075, yRange: [7.0, 12.0], zRange: [-1.6, 0.2], target: 0.42 },
  { id: 'lb-f2', name: '二道(中区)', halfX: 9.2, r: 0.085, yRange: [8.5, 13.2], zRange: [-4.6, -2.4], target: 0.40 },
  { id: 'lb-f3', name: '三道(后区)', halfX: 9.6, r: 0.075, yRange: [7.0, 12.0], zRange: [-8.0, -5.6], target: 0.5 },
  { id: 'lb-f4', name: '四道(高空特技)', halfX: 7.6, r: 0.06, yRange: [9.5, 13.6], zRange: [-3.2, -1.2], target: 0.45 },
];

for (const sp of specs) {
  const results: Array<{ y: number; z: number; cl: number; rope: string; t: number }> = [];
  for (let y = sp.yRange[0]; y <= sp.yRange[1] + 1e-9; y += 0.25) {
    for (let z = sp.zRange[0]; z <= sp.zRange[1] + 1e-9; z += 0.25) {
      const w = worstForBar(Math.round(y * 100) / 100, Math.round(z * 100) / 100, sp.halfX, sp.r);
      results.push({ y, z, cl: w.cl, rope: w.ropeId, t: w.t });
    }
  }
  const safest = results.reduce((a, b) => (b.cl > a.cl ? b : a));
  const feasible = results.filter((r) => r.cl >= 0.30);
  const nearest = feasible.length
    ? feasible.reduce((a, b) => (Math.abs(b.cl - sp.target) < Math.abs(a.cl - sp.target) ? b : a))
    : results.reduce((a, b) => (b.cl > a.cl ? b : a));
  console.log(`\n=== ${sp.id} ${sp.name} (halfX=${sp.halfX}, r=${sp.r}) ===`);
  console.log(`  最安全: Y=${safest.y.toFixed(2)} Z=${safest.z.toFixed(2)} 最坏净距=${(safest.cl * 1000).toFixed(0)}mm by ${safest.rope}@t=${safest.t.toFixed(2)}`);
  console.log(`  目标近距(${sp.target}m): Y=${nearest.y.toFixed(2)} Z=${nearest.z.toFixed(2)} 最坏净距=${(nearest.cl * 1000).toFixed(0)}mm by ${nearest.rope}@t=${nearest.t.toFixed(2)}`);
  // 打印该 Z 推荐值附近、固定 Z 时的 Y 曲线（取 nearest 的 Z）
  const z0 = nearest.z;
  const row = results.filter((r) => Math.abs(r.z - z0) < 1e-6).sort((a, b) => a.y - b.y);
  console.log(`  固定 Z=${z0.toFixed(2)} 的 Y-净距曲线:`);
  console.log('   ' + row.map((r) => `Y${r.y.toFixed(2)}:${(r.cl * 1000).toFixed(0)}`).join('  '));
}
