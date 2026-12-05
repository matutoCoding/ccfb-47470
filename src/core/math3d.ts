/**
 * 自写的轻量 3D 数学库：向量、四元数、线段/胶囊/AABB 距离。
 * 不依赖 three，便于在 Node 自检脚本与浏览器中复用同一套解算。
 */
import type { Quat, Vec3 } from './types';

export const EPS = 1e-12;

export const v = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];
export const vClone = (a: Vec3): Vec3 => [a[0], a[1], a[2]];
export const vAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vScale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vCross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const vLenSq = (a: Vec3): number => vDot(a, a);
export const vLen = (a: Vec3): number => Math.sqrt(vLenSq(a));
export const vDist = (a: Vec3, b: Vec3): number => vLen(vSub(a, b));
export const vNorm = (a: Vec3): Vec3 => {
  const l = vLen(a);
  return l > EPS ? vScale(a, 1 / l) : [0, 0, 0];
};
export const vLerp = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const vCopyInto = (out: Vec3, a: Vec3): Vec3 => {
  out[0] = a[0]; out[1] = a[1]; out[2] = a[2];
  return out;
};

export const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x;
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** 三次 Hermite 基（h00,h10,h01,h11），u∈[0,1]，m 为单位参数切向量 */
export function hermite(u: number, p0: number, p1: number, m0: number, m1: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1;
}

/**
 * 由累计欧拉角（顺序 R = Rz? 这里采用与 three.js 'XYZ' 一致的合成：
 * 先绕 X(pitch)，再绕 Y(yaw)，再绕 Z(roll)，四元数 q = qy * qx * qz）构造四元数。
 * 关键帧里 pitch 可超过 2π 以表达连续空翻，插值在标量层做，不会走最短弧。
 */
export function quatFromEulerXYZ(pitchX: number, yawY: number, rollZ: number): Quat {
  const cx = Math.cos(pitchX / 2), sx = Math.sin(pitchX / 2);
  const cy = Math.cos(yawY / 2), sy = Math.sin(yawY / 2);
  const cz = Math.cos(rollZ / 2), sz = Math.sin(rollZ / 2);
  // q = qy * qx * qz  (three Euler XYZ 的实际乘法顺序)
  const qx: Quat = [sx, 0, 0, cx];
  const qy: Quat = [0, sy, 0, cy];
  const qz: Quat = [0, 0, sz, cz];
  return quatMul(quatMul(qy, qx), qz);
}

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** 向量按四元数旋转：q * v * q^-1 */
export function rotateVecByQuat(q: Quat, vec: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = vec;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatToThree(q: Quat): [number, number, number, number] {
  return [q[0], q[1], q[2], q[3]];
}

/* ---------------- 几何距离（安全校核核心） ---------------- */

export interface SegmentClosest {
  /** 线段1上的最近点 */
  c1: Vec3;
  /** 线段2上的最近点 */
  c2: Vec3;
  /** 两最近点距离（轴线距离） */
  dist: number;
  /** 在线段1上的参数 [0,1] */
  t1: number;
  /** 在线段2上的参数 [0,1] */
  t2: number;
}

/**
 * 两条有限线段的最近点（Real-Time Collision Detection 算法）。
 * 绳 = 线段，灯杆轴线 = 线段；绳-杆净间距 = dist - ropeRadius - barRadius。
 */
export function segmentSegmentClosest(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): SegmentClosest {
  const d1 = vSub(q1, p1);
  const d2 = vSub(q2, p2);
  const r = vSub(p1, p2);
  const a = vDot(d1, d1);
  const e = vDot(d2, d2);
  const f = vDot(d2, r);
  let s = 0;
  let t = 0;
  const EPS_C = 1e-10;

  if (a <= EPS_C && e <= EPS_C) {
    // 两条都是点
    const c1 = vClone(p1);
    const c2 = vClone(p2);
    return { c1, c2, dist: vDist(c1, c2), t1: 0, t2: 0 };
  }
  if (a <= EPS_C) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = vDot(d1, r);
    if (e <= EPS_C) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = vDot(d1, d2);
      const denom = a * e - b * b;
      if (denom !== 0) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const c1 = vAdd(p1, vScale(d1, s));
  const c2 = vAdd(p2, vScale(d2, t));
  return { c1, c2, dist: vDist(c1, c2), t1: s, t2: t };
}

/** 点到线段距离 */
export function pointSegmentDistance(p: Vec3, a: Vec3, b: Vec3): { dist: number; closest: Vec3; t: number } {
  const ab = vSub(b, a);
  const lenSq = vDot(ab, ab);
  let t = 0;
  if (lenSq > EPS) {
    t = clamp(vDot(vSub(p, a), ab) / lenSq, 0, 1);
  }
  const closest = vAdd(a, vScale(ab, t));
  return { dist: vDist(p, closest), closest, t };
}

/** 线段与 AABB 是否相交（slab 法），返回是否相交及相交参数区间 */
export function segmentAabbIntersect(
  p: Vec3,
  q: Vec3,
  min: Vec3,
  max: Vec3,
): { hit: boolean; tEnter: number; tExit: number } {
  const d = vSub(q, p);
  let tmin = 0;
  let tmax = 1;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < EPS) {
      if (p[i] < min[i] || p[i] > max[i]) return { hit: false, tEnter: 0, tExit: 0 };
    } else {
      let t1 = (min[i] - p[i]) / d[i];
      let t2 = (max[i] - p[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return { hit: false, tEnter: 0, tExit: 0 };
    }
  }
  return { hit: true, tEnter: tmin, tExit: tmax };
}

/**
 * 线段到 AABB 的精确距离（候选参数 + 分段二次极值）。
 * 返回轴间距（未减绳半径）；若相交返回 0。
 */
export function segmentAabbDistance(
  p: Vec3,
  q: Vec3,
  min: Vec3,
  max: Vec3,
): { dist: number; ropePoint: Vec3; boxPoint: Vec3 } {
  const hit = segmentAabbIntersect(p, q, min, max);
  if (hit.hit) {
    const rp = vLerp(p, q, clamp(hit.tEnter, 0, 1));
    return { dist: 0, ropePoint: rp, boxPoint: vClone(rp) };
  }
  const d = vSub(q, p);
  // 收集所有“夹紧状态切换”的参数（线段穿过各坐标面）
  const cuts: number[] = [0, 1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) > EPS) {
      for (const bound of [min[i], max[i]]) {
        const t = (bound - p[i]) / d[i];
        if (t > 0 && t < 1) cuts.push(t);
      }
    }
  }
  cuts.sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const c of cuts) {
    if (!uniq.length || Math.abs(c - uniq[uniq.length - 1]) > 1e-10) uniq.push(c);
  }

  let best = Infinity;
  let bestRope = p;
  let bestBox = min;

  const evalT = (t: number) => {
    const rp = vLerp(p, q, t);
    const bp: Vec3 = [
      clamp(rp[0], min[0], max[0]),
      clamp(rp[1], min[1], max[1]),
      clamp(rp[2], min[2], max[2]),
    ];
    const dist = vDist(rp, bp);
    if (dist < best) {
      best = dist;
      bestRope = rp;
      bestBox = bp;
    }
  };

  for (const t of uniq) evalT(t);
  // 每个区间内夹紧模式恒定，f(t)=|P(t)-Clamp(P(t))|² 为二次函数，求驻点
  for (let k = 0; k < uniq.length - 1; k++) {
    const tL = uniq[k];
    const tR = uniq[k + 1];
    const tMid = (tL + tR) / 2;
    const pm = vLerp(p, q, tMid);
    // 被夹紧的轴（残差为线性），其余轴残差恒 0
    let A = 0; // Σ d_i² (clamped axes)
    let B = 0; // Σ d_i*(p_i - bound_i)
    for (let i = 0; i < 3; i++) {
      if (pm[i] < min[i]) {
        A += d[i] * d[i];
        B += d[i] * (p[i] - min[i]);
      } else if (pm[i] > max[i]) {
        A += d[i] * d[i];
        B += d[i] * (p[i] - max[i]);
      }
    }
    if (A > EPS) {
      const tStar = -B / A;
      if (tStar > tL && tStar < tR) evalT(tStar);
    }
  }
  return { dist: best, ropePoint: bestRope, boxPoint: bestBox };
}

/** 射线（原点 + 方向，方向无需归一化）与 AABB 求交，返回最近正参数 t（沿 dir 的参数），无交返回 null */
export function rayAabbHit(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3): number | null {
  let tmin = 0;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < EPS) {
      if (origin[i] < min[i] || origin[i] > max[i]) return null;
    } else {
      let t1 = (min[i] - origin[i]) / dir[i];
      let t2 = (max[i] - origin[i]) / dir[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin >= 0 ? tmin : null;
}

/** 射线与胶囊（线段+半径）求交：返回射线到轴线的最近距离 ≤ radius 且最近点在射线前方时的命中参数；否则 null */
export function rayCapsuleHit(
  origin: Vec3,
  dir: Vec3,
  axisA: Vec3,
  axisB: Vec3,
  radius: number,
  maxDist: number,
): boolean {
  // 用射线与线段最近距离判定（足够用于可见性遮挡，保守）
  // 把射线参数化为 O + tD (t∈[0,maxDist/|D|])，这里 dir 归一化处理
  const d = vNorm(dir);
  const rayEnd = vAdd(origin, vScale(d, maxDist));
  const close = segmentSegmentClosest(origin, rayEnd, axisA, axisB);
  // 最近点在射线上的参数
  const tRay = vDot(vSub(close.c1, origin), d);
  if (tRay < 0 || tRay > maxDist) return false;
  return close.dist <= radius;
}
