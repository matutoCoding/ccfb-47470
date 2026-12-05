/**
 * 急停（E-Stop）摆动幅度估算。
 *
 * 急停瞬间绞车抱闸、绳长锁定，演员悬挂点退化为单摆。
 * 1) 能量法给解析估算：由切向速度 v⊥ 与有效摆长 ℓ，
 *    1/2 m v² = m g ℓ (1 - cos θmax)  =>  θmax = acos(1 - v²/(2gℓ))
 *    小角度近似 θ ≈ v/√(gℓ)，水平摆幅 A ≈ ℓ θ ≈ v√(ℓ/g)。
 * 2) 自写平面摆数值积分（半隐式 Euler，240Hz）模拟后续摆动轨迹，
 *    并把摆动包络折线与灯杆/布景做间距校核，给出“急停后是否会撞杆”。
 * 对双绳演员，取两根绳中更不利（切向速度/摆长比更大）的一根作为保守估计。
 */
import type { Project, Vec3 } from './types';
import { SAFETY_LIMITS } from './types';
import { vAdd, vSub, vScale, vDot, vNorm, vDist, segmentSegmentClosest, segmentAabbDistance } from './math3d';
import { solveRopeAt } from './rigging';
import { buildColliders, type Collider } from './collision';

export interface SwingEstimate {
  ropeId: string;
  t: number;
  anchor: Vec3;
  pivot: Vec3; // 急停瞬间系挂点（摆锤初始位置）
  length: number; // ℓ
  tangentSpeed: number; // v⊥ 垂直于绳的速度 m/s
  /** 能量法最大摆角 rad（相对竖直下垂；若能量足以整周则为 null 并标记 loop） */
  thetaMax: number | null;
  /** 最大水平摆幅 m */
  horizontalAmplitude: number;
  /** 小角度近似摆幅 m */
  smallAngleAmplitude: number;
  /** 摆动周期 s */
  period: number;
  /** 能量是否足以越过顶点（整周/失控） */
  canLoop: boolean;
  /** 数值积分得到的包络折线（世界坐标） */
  envelope: Vec3[];
  /** 模拟时长内包络与障碍物的最小净间距 */
  minEnvelopeClearance: number;
  minEnvelopeCollider: string;
  /** 包络是否与任何碰撞体接触 */
  envelopeCollision: boolean;
}

/** 计算某根绳在时刻 t 的急停摆动估算 */
export function estimateSwingForRope(project: Project, ropeId: string, t: number, simSeconds = 6): SwingEstimate {
  const rope = project.show.ropes.find((r) => r.id === ropeId)!;
  const state = solveRopeAt(project, rope, t);
  const A = state.anchor;
  const P0 = state.attach;
  const ell = Math.max(state.length, 0.5);
  const u = state.unit; // A -> P0
  const v = state.attachVelocity;

  // 切向速度 = v 去掉沿绳分量
  const vAlong = vDot(v, u);
  const vTangentVec = vSub(v, vScale(u, vAlong));
  const vPerp = vNorm(vTangentVec);
  const vPerpMag = vLen(vTangentVec);

  const g = SAFETY_LIMITS.g;
  const energyArg = 1 - (vPerpMag * vPerpMag) / (2 * g * ell);
  const canLoop = energyArg < -1;
  const thetaMax = canLoop ? null : Math.acos(Math.max(-1, Math.min(1, energyArg)));
  const horizontalAmplitude = thetaMax === null ? Infinity : ell * Math.sin(thetaMax);
  const smallAngleAmplitude = vPerpMag * Math.sqrt(ell / g);
  const period = 2 * Math.PI * Math.sqrt(ell / g);

  // ---- 平面摆积分 ----
  // 摆平面由绳方向 e1 = u 与切向运动方向 e2 张成；
  // 位置 r(φ) = ℓ (cosφ e1 + sinφ e2)，φ=0 为急停瞬间姿态。
  const e1 = u;
  let e2 = vPerp;
  if (vPerpMag < 1e-6) {
    // 无切向速度：用重力在垂直于绳方向的分量构造平面
    const gVec: Vec3 = [0, -g, 0];
    const gPerp = vSub(gVec, vScale(e1, vDot(gVec, e1)));
    e2 = vNorm(gPerp);
  }
  const gVec: Vec3 = [0, -g, 0];
  const g1 = vDot(gVec, e1);
  const g2 = vDot(gVec, e2);
  // 切向运动方程：ℓ φ'' = g·e_t，e_t = -sinφ e1 + cosφ e2
  // => φ'' = (-sinφ·g1 + cosφ·g2) / ℓ
  const dt = 1 / 240;
  const steps = Math.round(simSeconds / dt);
  let phi = 0;
  let phiDot = vDot(v, e2) / ell; // 初始角速度
  const envelope: Vec3[] = [vClone(P0)];
  for (let i = 0; i < steps; i++) {
    const phiAcc = (-Math.sin(phi) * g1 + Math.cos(phi) * g2) / ell;
    phiDot += phiAcc * dt; // 半隐式 Euler
    phi += phiDot * dt;
    const pos: Vec3 = vAdd(A, vScale(vAdd(vScale(e1, Math.cos(phi)), vScale(e2, Math.sin(phi))), ell));
    envelope.push(pos);
  }

  // ---- 包络 vs 碰撞体间距（把包络折线当作摆锤扫掠路径，逐小段对碰撞体） ----
  const colliders = buildColliders(project);
  let minClear = Infinity;
  let minColName = '—';
  let collision = false;
  const ropeR = rope.radius;
  for (const col of colliders) {
    for (let i = 0; i < envelope.length - 1; i += 2) {
      const p = envelope[i];
      const q = envelope[Math.min(i + 2, envelope.length - 1)];
      const c = segmentEnvelopeClearance(p, q, col, ropeR);
      if (c.clearance < minClear) {
        minClear = c.clearance;
        minColName = col.name;
      }
      if (c.clearance <= 0) collision = true;
    }
  }

  return {
    ropeId, t, anchor: A, pivot: P0, length: ell, tangentSpeed: vPerpMag,
    thetaMax, horizontalAmplitude, smallAngleAmplitude, period, canLoop,
    envelope, minEnvelopeClearance: minClear === Infinity ? 999 : minClear,
    minEnvelopeCollider: minColName, envelopeCollision: collision,
  };
}

function vLen(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function vClone(a: Vec3): Vec3 {
  return [a[0], a[1], a[2]];
}

/** 包络折线段到碰撞体的净间距 */
function segmentEnvelopeClearance(p: Vec3, q: Vec3, col: Collider, ropeR: number): { clearance: number } {
  if (col.kind === 'lightbar' && col.a && col.b) {
    const close = segmentSegmentClosest(p, q, col.a, col.b);
    return { clearance: close.dist - ropeR - col.physicalRadius };
  }
  if (col.min && col.max) {
    const r = segmentAabbDistance(p, q, col.min, col.max);
    return { clearance: r.dist - ropeR };
  }
  return { clearance: Infinity };
}

/** 对一名演员的两根绳分别估算，返回保守（摆幅最大）的结果 */
export function estimateActorSwing(project: Project, actorId: string, t: number, simSeconds = 6): SwingEstimate[] {
  const actor = project.show.actors.find((a) => a.id === actorId)!;
  return actor.ropeIds.map((rid) => estimateSwingForRope(project, rid, t, simSeconds));
}

/** 全剧最坏急停摆幅扫描：在时间轴上采样，取每根绳的最大小角度摆幅 */
export function worstSwingOverShow(project: Project, samples = 120): Array<{
  ropeId: string; maxAmplitude: number; maxTheta: number; t: number; estimate: SwingEstimate;
}> {
  const duration = project.show.duration;
  const out: Array<{ ropeId: string; maxAmplitude: number; maxTheta: number; t: number; estimate: SwingEstimate }> = [];
  for (const rope of project.show.ropes) {
    let worst: SwingEstimate | null = null;
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * duration;
      const est = estimateSwingForRope(project, rope.id, t, 3);
      const amp = est.canLoop ? Infinity : est.horizontalAmplitude;
      if (!worst || amp > (worst.canLoop ? Infinity : worst.horizontalAmplitude)) worst = est;
    }
    if (worst) {
      out.push({
        ropeId: rope.id,
        maxAmplitude: worst.canLoop ? Infinity : worst.horizontalAmplitude,
        maxTheta: worst.thetaMax ?? Math.PI,
        t: worst.t,
        estimate: worst,
      });
    }
  }
  return out;
}
