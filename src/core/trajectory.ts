/**
 * 飞行轨迹解算：关键帧 → 任意时刻的演员根部位姿。
 * 位置与累计欧拉角均用“有限差分切线 + 三次 Hermite”插值，
 * 保证关键帧处严格经过、C1 连续，且空翻角累计不被最短弧截断。
 */
import type { Actor, Keyframe, Vec3, Quat } from './types';
import { hermite, quatFromEulerXYZ, rotateVecByQuat, vAdd, vSub } from './math3d';

export interface ActorPose {
  t: number;
  /** 根部（骨盆）世界位置 */
  root: Vec3;
  /** 姿态四元数 */
  quat: Quat;
  pitch: number;
  yaw: number;
  roll: number;
  /** 根部速度 m/s（数值解析，供急停/曲线使用） */
  velocity: Vec3;
  /** 根部加速度 m/s² */
  acceleration: Vec3;
}

/** 排序并清洗关键帧（按 t 升序） */
export function sortedKeyframes(kfs: Keyframe[]): Keyframe[] {
  return [...kfs].sort((a, b) => a.t - b.t);
}

/** 计算某条标量轨道在关键帧 i 处的中心差分切线（单位：值/秒） */
function tangentScalar(kfs: Keyframe[], i: number, get: (k: Keyframe) => number): number {
  const n = kfs.length;
  if (n === 1) return 0;
  if (i === 0) {
    const dt = kfs[1].t - kfs[0].t || 1;
    return (get(kfs[1]) - get(kfs[0])) / dt;
  }
  if (i === n - 1) {
    const dt = kfs[n - 1].t - kfs[n - 2].t || 1;
    return (get(kfs[n - 1]) - get(kfs[n - 2])) / dt;
  }
  const dt = kfs[i + 1].t - kfs[i - 1].t || 1;
  return (get(kfs[i + 1]) - get(kfs[i - 1])) / dt;
}

interface ScalarTrack {
  values: number[];
  tangents: number[];
}

function buildScalarTrack(kfs: Keyframe[], get: (k: Keyframe) => number): ScalarTrack {
  return {
    values: kfs.map(get),
    tangents: kfs.map((_, i) => tangentScalar(kfs, i, get)),
  };
}

function evalScalar(track: ScalarTrack, kfs: Keyframe[], t: number): number {
  const n = kfs.length;
  if (n === 0) return 0;
  if (t <= kfs[0].t) return track.values[0];
  if (t >= kfs[n - 1].t) return track.values[n - 1];
  let i = 0;
  while (i < n - 2 && t > kfs[i + 1].t) i++;
  const t0 = kfs[i].t;
  const t1 = kfs[i + 1].t;
  const dt = t1 - t0 || 1;
  const u = (t - t0) / dt;
  // Hermite 的切向量 m 以“每单位 u”为尺度：m_u = tangent_t * dt
  return hermite(u, track.values[i], track.values[i + 1], track.tangents[i] * dt, track.tangents[i + 1] * dt);
}

/** 标量轨道的一阶导数（值/秒），用于速度/加速度解析 */
function evalScalarDerivative(track: ScalarTrack, kfs: Keyframe[], t: number): number {
  const n = kfs.length;
  if (n < 2) return 0;
  if (t <= kfs[0].t || t >= kfs[n - 1].t) return 0;
  let i = 0;
  while (i < n - 2 && t > kfs[i + 1].t) i++;
  const t0 = kfs[i].t;
  const t1 = kfs[i + 1].t;
  const dt = t1 - t0 || 1;
  const u = (t - t0) / dt;
  const p0 = track.values[i], p1 = track.values[i + 1];
  const m0 = track.tangents[i] * dt, m1 = track.tangents[i + 1] * dt;
  // dh/du
  const du =
    (6 * u * u - 6 * u) * p0 +
    (3 * u * u - 4 * u + 1) * m0 +
    (-6 * u * u + 6 * u) * p1 +
    (3 * u * u - 2 * u) * m1;
  return du / dt;
}

export class ActorTrajectory {
  readonly kfs: Keyframe[];
  private x: ScalarTrack;
  private y: ScalarTrack;
  private z: ScalarTrack;
  private pitch: ScalarTrack;
  private yaw: ScalarTrack;
  private roll: ScalarTrack;

  constructor(keyframes: Keyframe[]) {
    this.kfs = sortedKeyframes(keyframes);
    this.x = buildScalarTrack(this.kfs, (k) => k.pos[0]);
    this.y = buildScalarTrack(this.kfs, (k) => k.pos[1]);
    this.z = buildScalarTrack(this.kfs, (k) => k.pos[2]);
    this.pitch = buildScalarTrack(this.kfs, (k) => k.pitch);
    this.yaw = buildScalarTrack(this.kfs, (k) => k.yaw);
    this.roll = buildScalarTrack(this.kfs, (k) => k.roll);
  }

  get startT(): number {
    return this.kfs[0]?.t ?? 0;
  }
  get endT(): number {
    return this.kfs[this.kfs.length - 1]?.t ?? 0;
  }

  /** 采样位姿；速度/加速度用解析导数（位置三分量） */
  sample(t: number): ActorPose {
    const tt = Math.min(Math.max(t, this.startT), this.endT);
    const root: Vec3 = [
      evalScalar(this.x, this.kfs, tt),
      evalScalar(this.y, this.kfs, tt),
      evalScalar(this.z, this.kfs, tt),
    ];
    const pitch = evalScalar(this.pitch, this.kfs, tt);
    const yaw = evalScalar(this.yaw, this.kfs, tt);
    const roll = evalScalar(this.roll, this.kfs, tt);
    const velocity: Vec3 = [
      evalScalarDerivative(this.x, this.kfs, tt),
      evalScalarDerivative(this.y, this.kfs, tt),
      evalScalarDerivative(this.z, this.kfs, tt),
    ];
    // 加速度：对速度再求导 —— 用中心差分（Hermite 二阶导分段连续，差分足够精确）
    const h = 1e-3;
    const vP = this.velocityAt(tt - h);
    const vN = this.velocityAt(tt + h);
    const acceleration: Vec3 = [
      (vN[0] - vP[0]) / (2 * h),
      (vN[1] - vP[1]) / (2 * h),
      (vN[2] - vP[2]) / (2 * h),
    ];
    return {
      t: tt,
      root,
      quat: quatFromEulerXYZ(pitch, yaw, roll),
      pitch,
      yaw,
      roll,
      velocity,
      acceleration,
    };
  }

  private velocityAt(t: number): Vec3 {
    const tt = Math.min(Math.max(t, this.startT), this.endT);
    return [
      evalScalarDerivative(this.x, this.kfs, tt),
      evalScalarDerivative(this.y, this.kfs, tt),
      evalScalarDerivative(this.z, this.kfs, tt),
    ];
  }
}

/** 计算演员某系挂点在世界坐标中的位置（根部 + 姿态旋转后的局部偏移） */
export function attachWorldPosition(actor: Actor, attachIndex: number, pose: ActorPose): Vec3 {
  const att = actor.attachments[attachIndex];
  if (!att) throw new Error(`演员 ${actor.id} 缺少系挂点 ${attachIndex}`);
  const rotated = rotateVecByQuat(pose.quat, att.local);
  return vAdd(pose.root, rotated);
}

/** 关键帧之间是否有重复时间等基本校验 */
export function validateTrack(keyframes: Keyframe[]): string[] {
  const errs: string[] = [];
  if (keyframes.length < 2) errs.push('至少需要 2 个关键帧');
  const ts = keyframes.map((k) => k.t).sort((a, b) => a - b);
  for (let i = 1; i < ts.length; i++) {
    if (Math.abs(ts[i] - ts[i - 1]) < 1e-6) errs.push(`关键帧时间重复：t=${ts[i]}`);
  }
  return errs;
}
