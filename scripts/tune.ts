/** 调参脚本：快速扫描间距并打印最危险对与最近点信息；调试摆动包络。 */
import { createDefaultProject } from '../src/core/seed';
import { sweepClearance } from '../src/core/collision';
import { solveRopeAt } from '../src/core/rigging';
import { estimateSwingForRope } from '../src/core/swing';
import { segmentAabbDistance, segmentSegmentClosest } from '../src/core/math3d';
import { buildColliders } from '../src/core/collision';

const project = createDefaultProject();

const mode = process.argv[2] ?? 'sweep';

if (mode === 'sweep') {
  const dt = Number(process.argv[3] ?? '0.0083'); // ~120Hz
  const sweep = sweepClearance(project, { dt });
  console.log(`dt=${dt} pairs=${sweep.pairs.length} collision=${sweep.hasCollision}`);
  for (const p of sweep.pairs.slice(0, 30)) {
    console.log(
      `${p.status.padEnd(9)} ${(p.clearance * 1000).toFixed(2).padStart(10)}mm t=${p.t.toFixed(3)} ` +
      `${p.ropeId.padEnd(8)} × ${p.colliderId.padEnd(16)} ` +
      `ropePt=(${p.ropeClosest.map((x) => x.toFixed(2)).join(',')}) ` +
      `obsPt=(${p.obstacleClosest.map((x) => x.toFixed(2)).join(',')})`,
    );
  }
}

if (mode === 'rope') {
  // 打印某根绳在若干时刻的端点与长度
  const ropeId = process.argv[3] ?? 'rope-a1';
  for (const t of [0, 1.8, 3.4, 4.6, 5.2, 5.8, 7.0, 8.2, 9.4, 10.2, 10.6, 11.8, 12.3, 14, 16.6, 17.4, 20]) {
    const s = solveRopeAt(project, project.show.ropes.find((r) => r.id === ropeId)!, t);
    console.log(
      `t=${t.toFixed(1).padStart(5)} L=${s.length.toFixed(3)} ` +
      `A=(${s.anchor.map((x) => x.toFixed(2)).join(',')}) ` +
      `P=(${s.attach.map((x) => x.toFixed(2)).join(',')}) vL=${s.lengthRate.toFixed(2)}`,
    );
  }
}

if (mode === 'swing') {
  const ropeId = process.argv[3] ?? 'rope-b1';
  const t = Number(process.argv[4] ?? '6');
  const est = estimateSwingForRope(project, ropeId, t, 3);
  const xs = est.envelope.map((p) => p[0]);
  const ys = est.envelope.map((p) => p[1]);
  const zs = est.envelope.map((p) => p[2]);
  console.log(`swing ${ropeId} t=${t} ell=${est.length.toFixed(2)} v⊥=${est.tangentSpeed.toFixed(2)}`);
  console.log(`envelope bounds X[${Math.min(...xs).toFixed(2)},${Math.max(...xs).toFixed(2)}] Y[${Math.min(...ys).toFixed(2)},${Math.max(...ys).toFixed(2)}] Z[${Math.min(...zs).toFixed(2)},${Math.max(...zs).toFixed(2)}]`);
  console.log(`minEnvClear=${(est.minEnvelopeClearance * 1000).toFixed(1)}mm col=${est.minEnvelopeCollider} collision=${est.envelopeCollision}`);
  // 逐碰撞体找包络最小距
  const cols = buildColliders(project);
  for (const col of cols) {
    let minD = Infinity; let segInfo = '';
    for (let i = 0; i < est.envelope.length - 1; i += 2) {
      const p = est.envelope[i];
      const q = est.envelope[Math.min(i + 2, est.envelope.length - 1)];
      if (col.kind === 'lightbar' && col.a && col.b) {
        const c = segmentSegmentClosest(p, q, col.a, col.b);
        const cl = c.dist - 0.008 - col.physicalRadius;
        if (cl < minD) { minD = cl; segInfo = `envP=(${p.map((x) => x.toFixed(2)).join(',')}) close=(${c.c1.map((x) => x.toFixed(2)).join(',')})`; }
      } else if (col.min && col.max) {
        const r = segmentAabbDistance(p, q, col.min, col.max);
        const cl = r.dist - 0.008;
        if (cl < minD) { minD = cl; segInfo = `envP=(${p.map((x) => x.toFixed(2)).join(',')}) rope=(${r.ropePoint.map((x) => x.toFixed(2)).join(',')}) box=(${r.boxPoint.map((x) => x.toFixed(2)).join(',')})`; }
      }
    }
    if (minD < 0.6) console.log(`  ${col.id.padEnd(16)} minClear=${(minD * 1000).toFixed(1)}mm ${segInfo}`);
  }
}
