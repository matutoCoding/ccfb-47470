/** 中段短灯杆局部搜索：为 A/B 走廊专用短杆寻找 0.30–0.70m 受控近距安全位。 */
import { createDefaultProject } from '../src/core/seed';
import { solveShowAt } from '../src/core/rigging';
import { segmentSegmentClosest } from '../src/core/math3d';
import type { Vec3 } from '../src/core/types';

const project = createDefaultProject();
const N = 1600;
interface RS { a: Vec3; b: Vec3; rr: number; rid: string; t: number; }
const segs: RS[] = [];
for (let i = 0; i <= N; i++) {
  const t = (i / N) * project.show.duration;
  for (const s of solveShowAt(project, t)) segs.push({ a: s.anchor, b: s.attach, rr: s.rope.radius, rid: s.rope.id, t });
}

function evalBar(y: number, z: number, cx: number, hx: number, r: number, onlyRopes?: string[]) {
  const ba: Vec3 = [cx - hx, y, z];
  const bb: Vec3 = [cx + hx, y, z];
  let min = Infinity; let rid = ''; let tMin = 0;
  for (const rs of segs) {
    if (onlyRopes && !onlyRopes.includes(rs.rid)) continue;
    const c = segmentSegmentClosest(rs.a, rs.b, ba, bb);
    const cl = c.dist - rs.rr - r;
    if (cl < min) { min = cl; rid = rs.rid; tMin = rs.t; }
  }
  return { cl: min, rid, t: tMin };
}

function search(label: string, opts: {
  y: [number, number]; z: [number, number]; cx: [number, number]; hx: number; r: number;
  onlyRopes?: string[]; target: number;
}) {
  const good: Array<{ y: number; z: number; cx: number; cl: number; rid: string; t: number }> = [];
  for (let y = opts.y[0]; y <= opts.y[1] + 1e-9; y += 0.1)
    for (let z = opts.z[0]; z <= opts.z[1] + 1e-9; z += 0.15)
      for (let cx = opts.cx[0]; cx <= opts.cx[1] + 1e-9; cx += 0.5) {
        const w = evalBar(Math.round(y * 100) / 100, Math.round(z * 100) / 100, cx, opts.hx, opts.r, opts.onlyRopes);
        if (w.cl >= 0.30 && w.cl <= 0.75) good.push({ y, z, cx, cl: w.cl, rid: w.rid, t: w.t });
      }
  good.sort((a, b) => Math.abs(a.cl - opts.target) - Math.abs(b.cl - opts.target));
  console.log(`\n=== ${label} 候选 ${good.length} 个（目标 ${opts.target}m，hx=${opts.hx},r=${opts.r}）===`);
  for (const g of good.slice(0, 6)) {
    console.log(`  Y=${g.y.toFixed(2)} Z=${g.z.toFixed(2)} CX=${g.cx.toFixed(1)} 净距=${(g.cl * 1000).toFixed(0)}mm by ${g.rid}@t=${g.t.toFixed(2)}`);
  }
  if (!good.length) {
    // 输出最安全的几个
    const all: Array<{ y: number; z: number; cx: number; cl: number; rid: string; t: number }> = [];
    for (let y = opts.y[0]; y <= opts.y[1] + 1e-9; y += 0.2)
      for (let z = opts.z[0]; z <= opts.z[1] + 1e-9; z += 0.3)
        for (let cx = opts.cx[0]; cx <= opts.cx[1] + 1e-9; cx += 1) {
          const w = evalBar(y, z, cx, opts.hx, opts.r, opts.onlyRopes);
          all.push({ y, z, cx, cl: w.cl, rid: w.rid, t: w.t });
        }
    all.sort((a, b) => b.cl - a.cl);
    console.log('  无目标区间候选，最安全:');
    for (const g of all.slice(0, 5)) console.log(`  Y=${g.y.toFixed(2)} Z=${g.z.toFixed(2)} CX=${g.cx.toFixed(1)} 净距=${(g.cl * 1000).toFixed(0)}mm by ${g.rid}@t=${g.t.toFixed(2)}`);
  }
}

// A 走廊短杆：只考核 A 的两根绳（A 绳 X 主要在 -0.3..8.6）
search('A 走廊中段短杆', { y: [8.5, 12.0], z: [-4.2, -2.2], cx: [2.5, 5.5], hx: 3.0, r: 0.07, onlyRopes: ['rope-a1', 'rope-a2'], target: 0.42 });
// B 走廊短杆
search('B 走廊中段短杆', { y: [8.5, 12.0], z: [-5.6, -3.2], cx: [-5.5, -2.5], hx: 3.0, r: 0.07, onlyRopes: ['rope-b1', 'rope-b2'], target: 0.42 });
