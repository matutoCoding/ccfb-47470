/**
 * 候选灯杆评估器：给定候选灯杆（支持 X 中心偏置与半跨），
 * 用全 3D 精确线段距离在 1600 时刻绳段集上求每根杆对四根绳的最坏净距。
 * 迭代调整候选后，把通过的参数写回 seed.ts，再用 scripts/verify.ts 做 240Hz+细化终审。
 * 用法：npx tsx scripts/bar-candidates.ts
 */
import { createDefaultProject } from '../src/core/seed';
import { solveShowAt } from '../src/core/rigging';
import { segmentSegmentClosest } from '../src/core/math3d';
import type { Vec3, LightBar } from '../src/core/types';

const project = createDefaultProject();
const duration = project.show.duration;
const N = 1600;
interface RopeSeg { a: Vec3; b: Vec3; ropeR: number; ropeId: string; t: number; }
const ropeSegs: RopeSeg[] = [];
for (let i = 0; i <= N; i++) {
  const t = (i / N) * duration;
  for (const s of solveShowAt(project, t)) {
    ropeSegs.push({ a: s.anchor, b: s.attach, ropeR: s.rope.radius, ropeId: s.rope.id, t });
  }
}

// 候选灯杆（Y,Z 为轴线高度/深度；cx 为 X 中心；hx 为 X 半跨；沿 X 水平）
const candidates: LightBar[] = [
  // 前台口全宽杆（高位，绳索穿台口段上方扇面边缘）
  { id: 'c-f1', name: 'c1', a: [-8.8, 11.85, -0.6], b: [8.8, 11.85, -0.6], radius: 0.075 },
  // 中区全宽高杆
  { id: 'c-f2', name: 'c2', a: [-9.2, 12.9, -3.35], b: [9.2, 12.9, -3.35], radius: 0.085 },
  // 后区中高杆（B 起吊段附近受控近距）
  { id: 'c-f3', name: 'c3', a: [-9.6, 9.0, -6.3], b: [9.6, 9.0, -6.3], radius: 0.075 },
  // 高空特技全宽杆
  { id: 'c-f4', name: 'c4', a: [-7.6, 13.4, -3.0], b: [7.6, 13.4, -3.0], radius: 0.06 },
  // A 走廊专用短杆（中段，偏 +X，制造林岚翻转时的近距）
  { id: 'c-a-mid', name: 'c5', a: [0.6, 10.9, -3.1], b: [7.2, 10.9, -3.1], radius: 0.07 },
  // B 走廊专用短杆（中段，偏 -X）
  { id: 'c-b-mid', name: 'c6', a: [-7.2, 10.2, -4.2], b: [-0.6, 10.2, -4.2], radius: 0.07 },
  // 右侧 Z 向侧杆（墙侧）
  { id: 'c-r-boom', name: 'c7', a: [10.1, 8.2, -10.5], b: [10.1, 8.2, -1.2], radius: 0.06 },
  // 左侧 Z 向侧杆
  { id: 'c-l-boom', name: 'c8', a: [-10.1, 8.6, -10.5], b: [-10.1, 8.6, -1.2], radius: 0.06 },
];

for (const bar of candidates) {
  const perRope = new Map<string, { cl: number; t: number }>();
  for (const rs of ropeSegs) {
    const c = segmentSegmentClosest(rs.a, rs.b, bar.a, bar.b);
    const cl = c.dist - rs.ropeR - bar.radius;
    const cur = perRope.get(rs.ropeId);
    if (!cur || cl < cur.cl) perRope.set(rs.ropeId, { cl, t: rs.t });
  }
  const worst = [...perRope.entries()].sort((a, b) => a[1].cl - b[1].cl)[0];
  const flag = worst[1].cl <= 0 ? '✗接触' : worst[1].cl < 0.35 ? '⚠警戒' : '✓';
  console.log(`\n${bar.id} ${flag} 全绳最坏=${(worst[1].cl * 1000).toFixed(0)}mm @${worst[0]} t=${worst[1].t.toFixed(2)}`);
  for (const [rid, w] of [...perRope.entries()].sort((a, b) => a[1].cl - b[1].cl)) {
    console.log(`    ${rid.padEnd(9)} min=${(w.cl * 1000).toFixed(7).padStart(9)}mm t=${w.t.toFixed(2)}`);
  }
}
