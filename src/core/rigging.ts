/**
 * 威亚绳长反解与绞车曲线解算。
 *
 * 反解模型（绷紧直绳）：
 *   绳固定端 A = 吊点位置；活动端 P(t) = 演员根部位姿 × 安全带系挂点局部偏移；
 *   绳长 L(t) = |P(t) - A|。
 * 这是闭合几何解，浮点误差 ~1e-13 m；selfcheck 中另做“长度→根部”的
 * Gauss-Newton 往返重建，给出可量化的反解精度。
 */
import type { Project, RopeDef, Vec3, Winch } from './types';
import { vDist, vSub, vNorm, vAdd } from './math3d';
import { ActorTrajectory, attachWorldPosition, type ActorPose } from './trajectory';

export interface RopeState {
  rope: RopeDef;
  winch: Winch;
  /** 采样时刻 s */
  t: number;
  anchor: Vec3; // A 吊点
  attach: Vec3; // P 系挂点世界坐标
  length: number; // L 反解绳长 (m)
  unit: Vec3; // A -> P 单位方向
  pose: ActorPose;
  /** 系挂点速度 m/s（中心差分，含姿态转动贡献） */
  attachVelocity: Vec3;
  /** 绳长变化率 dL/dt m/s（= unit·vP） */
  lengthRate: number;
}

const trajectoryCache = new Map<string, ActorTrajectory>();

/** 获取（或构建）某演员的轨迹解算器；工程 revision 变化（任何编辑）后重建 */
export function getTrajectory(project: Project, actorId: string): ActorTrajectory {
  const track = project.show.tracks.find((tr) => tr.actorId === actorId);
  if (!track) throw new Error(`剧目缺少演员轨迹：${actorId}`);
  const key = `${project.id}:r${project.revision}:${actorId}:${track.keyframes.length}`;
  let traj = trajectoryCache.get(key);
  if (!traj) {
    traj = new ActorTrajectory(track.keyframes);
    trajectoryCache.set(key, traj);
    // 缓存上限保护
    if (trajectoryCache.size > 64) trajectoryCache.delete(trajectoryCache.keys().next().value!);
  }
  return traj;
}

export function findPoint(project: Project, pointId: string) {
  const p = project.points.find((pt) => pt.id === pointId);
  if (!p) throw new Error(`缺少吊点：${pointId}`);
  return p;
}

export function findWinch(project: Project, pointId: string): Winch {
  const w = project.winches.find((wc) => wc.pointId === pointId);
  if (!w) throw new Error(`吊点 ${pointId} 未配置绞车`);
  return w;
}

export function findActor(project: Project, actorId: string) {
  const a = project.show.actors.find((ac) => ac.id === actorId);
  if (!a) throw new Error(`缺少演员：${actorId}`);
  return a;
}

/** 单根绳在时刻 t 的完整解算状态 */
export function solveRopeAt(project: Project, rope: RopeDef, t: number): RopeState {
  const point = findPoint(project, rope.pointId);
  const winch = findWinch(project, rope.pointId);
  const actor = findActor(project, rope.actorId);
  const traj = getTrajectory(project, rope.actorId);
  const pose = traj.sample(t);
  const attach = attachWorldPosition(actor, rope.attachIndex, pose);
  const anchor = point.pos;
  const delta = vSub(attach, anchor);
  const length = vDist(attach, anchor);
  const unit = vNorm(delta);

  // 系挂点速度：对 attach(t) 做中心差分（自动包含空翻转动带来的端点速度）
  const h = 2e-3;
  const poseP = traj.sample(t - h);
  const poseN = traj.sample(t + h);
  const attachP = attachWorldPosition(actor, rope.attachIndex, poseP);
  const attachN = attachWorldPosition(actor, rope.attachIndex, poseN);
  const attachVelocity: Vec3 = [
    (attachN[0] - attachP[0]) / (2 * h),
    (attachN[1] - attachP[1]) / (2 * h),
    (attachN[2] - attachP[2]) / (2 * h),
  ];
  const lengthRate =
    unit[0] * attachVelocity[0] + unit[1] * attachVelocity[1] + unit[2] * attachVelocity[2];

  return { rope, winch, t, anchor: vAdd(anchor, [0, 0, 0]) as Vec3, attach, length, unit, pose, attachVelocity, lengthRate };
}

/** 全剧所有绳在时刻 t 的状态（4 根） */
export function solveShowAt(project: Project, t: number): RopeState[] {
  return project.show.ropes.map((rope) => solveRopeAt(project, rope, t));
}

export interface WinchCurvePoint {
  t: number;
  /** 指令绳长（绞车位置）m */
  length: number;
  /** 绳速 m/s */
  speed: number;
  /** 绳加速度 m/s² */
  accel: number;
}

export interface WinchCurve {
  ropeId: string;
  winchId: string;
  name: string;
  sampleDt: number;
  points: WinchCurvePoint[];
  peakSpeed: number;
  peakAccel: number;
  lengthMin: number;
  lengthMax: number;
  /** 是否满足绞车速度/加速度/行程约束 */
  speedOk: boolean;
  accelOk: boolean;
  travelOk: boolean;
}

/**
 * 导出某台绞车（某根绳）的运行曲线：按固定采样率重采样反解绳长，
 * 再以中心差分求速度/加速度。采样率默认 100 Hz（与控制器节拍一致）。
 */
export function buildWinchCurve(project: Project, ropeId: string, sampleHz = 100): WinchCurve {
  const rope = project.show.ropes.find((r) => r.id === ropeId);
  if (!rope) throw new Error(`缺少绳：${ropeId}`);
  const winch = findWinch(project, rope.pointId);
  const duration = project.show.duration;
  const dt = 1 / sampleHz;
  const n = Math.round(duration / dt);
  const lengths: number[] = new Array(n + 1);
  const ts: number[] = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const t = Math.min(i * dt, duration);
    ts[i] = t;
    lengths[i] = solveRopeAt(project, rope, t).length;
  }
  const points: WinchCurvePoint[] = [];
  let peakSpeed = 0;
  let peakAccel = 0;
  let lengthMin = Infinity;
  let lengthMax = -Infinity;
  for (let i = 0; i <= n; i++) {
    const t = ts[i];
    const L = lengths[i];
    lengthMin = Math.min(lengthMin, L);
    lengthMax = Math.max(lengthMax, L);
    // 中心差分；端点用单侧
    let speed: number;
    let accel: number;
    if (i === 0) {
      speed = (lengths[1] - lengths[0]) / dt;
      accel = 0;
    } else if (i === n) {
      speed = (lengths[n] - lengths[n - 1]) / dt;
      accel = 0;
    } else {
      speed = (lengths[i + 1] - lengths[i - 1]) / (2 * dt);
      accel = (lengths[i + 1] - 2 * lengths[i] + lengths[i - 1]) / (dt * dt);
    }
    peakSpeed = Math.max(peakSpeed, Math.abs(speed));
    peakAccel = Math.max(peakAccel, Math.abs(accel));
    points.push({ t, length: L, speed, accel });
  }
  return {
    ropeId,
    winchId: winch.id,
    name: winch.name,
    sampleDt: dt,
    points,
    peakSpeed,
    peakAccel,
    lengthMin,
    lengthMax,
    speedOk: peakSpeed <= winch.maxSpeed + 1e-6,
    accelOk: peakAccel <= winch.maxAccel + 1e-6,
    travelOk: lengthMin >= winch.travelMin - 1e-6 && lengthMax <= winch.travelMax + 1e-6,
  };
}

/** 全部绞车曲线 */
export function buildAllWinchCurves(project: Project, sampleHz = 100): WinchCurve[] {
  return project.show.ropes.map((r) => buildWinchCurve(project, r.id, sampleHz));
}

/**
 * Gauss-Newton 往返重建：给定两根绳的反解长度与演员姿态，
 * 从扰动初值迭代求根部位置，使两根绳长残差最小。
 * 用于量化“绳长反解 → 几何重建”的闭合精度。
 * 返回重建根部与关键帧根部的误差（m）及绳长闭合残差（m）。
 */
export function reconstructRootFromLengths(
  project: Project,
  actorId: string,
  t: number,
  guess?: Vec3,
  iterations = 60,
): { root: Vec3; rootError: number; lengthResidual: number; converged: boolean } {
  const actor = findActor(project, actorId);
  const traj = getTrajectory(project, actorId);
  const pose = traj.sample(t);
  const trueRoot = pose.root;
  const ropeIds = actor.ropeIds;
  const ropes = ropeIds.map((rid) => project.show.ropes.find((r) => r.id === rid)!);
  const anchors = ropes.map((r) => findPoint(project, r.pointId).pos);
  const locals = actor.attachments.map((a) => a.local);
  const targetLengths = ropes.map((r) => solveRopeAt(project, r, t).length);

  // 初值：默认在真值上加确定性扰动（若调用方未给）
  let p: Vec3 = guess
    ? vClone3(guess)
    : [trueRoot[0] + 0.45, trueRoot[1] - 0.35, trueRoot[2] + 0.3];

  const rotateLocal = (local: Vec3): Vec3 => {
    // 复用 trajectory 内部旋转语义：直接用 pose.quat
    const q = pose.quat;
    const [qx, qy, qz, qw] = q;
    const [vx, vy, vz] = local;
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)];
  };

  let converged = false;
  for (let iter = 0; iter < iterations; iter++) {
    // 残差 r_j = |p + R l_j - A_j| - L_j
    const J: number[][] = [];
    const r: number[] = [];
    for (let j = 0; j < ropes.length; j++) {
      const attach = vAdd(p, rotateLocal(locals[j]));
      const delta = vSub(attach, anchors[j]);
      const L = vDist(attach, anchors[j]);
      const u = vNorm(delta);
      r.push(L - targetLengths[j]);
      J.push([u[0], u[1], u[2]]); // dr/dp = (P-A)/L
    }
    // 正规方程 J^T J dp = -J^T r （2x3 欠定，加最小二乘阻尼 λI 取最小范数步）
    const JtJ = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const Jtr = [0, 0, 0];
    for (let j = 0; j < r.length; j++) {
      for (let i = 0; i < 3; i++) {
        Jtr[i] += J[j][i] * r[j];
        for (let k = 0; k < 3; k++) JtJ[i][k] += J[j][i] * J[j][k];
      }
    }
    const lambda = 1e-8;
    for (let i = 0; i < 3; i++) JtJ[i][i] += lambda;
    const dp = solve3x3(JtJ, [-Jtr[0], -Jtr[1], -Jtr[2]]);
    if (!dp) break;
    p = [p[0] + dp[0], p[1] + dp[1], p[2] + dp[2]];
    if (Math.hypot(dp[0], dp[1], dp[2]) < 1e-11) {
      converged = true;
      break;
    }
  }
  const finalResidual = Math.max(
    ...ropes.map((_, j) => {
      const attach = vAdd(p, rotateLocal(locals[j]));
      return Math.abs(vDist(attach, anchors[j]) - targetLengths[j]);
    }),
  );
  const rootError = vDist(p, trueRoot);
  return { root: p, rootError, lengthResidual: finalResidual, converged };
}

function vClone3(a: Vec3): Vec3 {
  return [a[0], a[1], a[2]];
}

/** 高斯消元解 3x3 线性方程组 */
function solve3x3(m: number[][], b: number[]): Vec3 | null {
  const a = m.map((row, i) => [row[0], row[1], row[2], b[i]] as number[]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-14) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = a[r][col] / a[col][col];
      for (let c = col; c <= 3; c++) a[r][c] -= factor * a[col][c];
    }
  }
  return [a[0][3] / a[0][0], a[1][3] / a[1][1], a[2][3] / a[2][2]];
}

/** 载荷校核：单点额定载荷 vs 演员体重×动载系数（两根绳分担，保守按每绳 0.6 倍） */
export function checkPointLoads(project: Project, dynamicFactor: number) {
  return project.points.map((pt) => {
    const rope = project.show.ropes.find((r) => r.pointId === pt.id);
    const actor = rope ? findActor(project, rope.actorId) : undefined;
    // 两根绳分担演员重量；考虑动载系数并留 15% 不均衡
    const staticPerRope = actor ? (actor.massKg / actor.attachments.length) * dynamicFactor * 1.15 : 0;
    const utilization = pt.ratedLoadKg > 0 ? staticPerRope / pt.ratedLoadKg : Infinity;
    return {
      pointId: pt.id,
      pointName: pt.name,
      ratedLoadKg: pt.ratedLoadKg,
      estimatedLoadKg: staticPerRope,
      utilization,
      ok: utilization <= 1,
    };
  });
}
