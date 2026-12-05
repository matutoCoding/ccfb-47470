/**
 * 绳-障碍物最小间距校核。
 *
 * 障碍物统一为两类碰撞体：
 *   - 灯杆：有限线段 + 半径（胶囊），绳也按半径 8mm 的圆柱处理；
 *   - 布景/结构/栏杆：轴对齐包围盒 AABB。
 *
 * 对每一“绳 × 碰撞体”对，在时间轴上以固定步长密扫，
 * 再对最小区间做黄金分割细化，得到全剧最小净间距及其发生时刻。
 * 净间距 = 几何轴线间距 - 绳半径 - 障碍物半径（AABB 不另减半径）。
 */
import type { Project, Vec3 } from './types';
import { SAFETY_LIMITS } from './types';
import {
  segmentSegmentClosest,
  segmentAabbDistance,
  vSub,
  type SegmentClosest,
} from './math3d';
import { solveShowAt, solveRopeAt, type RopeState } from './rigging';

export type ColliderKind = 'lightbar' | 'scenery' | 'structure' | 'railing';

export interface Collider {
  id: string;
  name: string;
  kind: ColliderKind;
  /** capsule: 轴线端点；box: min/max */
  a?: Vec3;
  b?: Vec3;
  min?: Vec3;
  max?: Vec3;
  radius?: number;
  /** 障碍物自身等效半径（灯杆半径；AABB 为 0） */
  physicalRadius: number;
  categoryLabel: string;
}

export function buildColliders(project: Project): Collider[] {
  const out: Collider[] = [];
  for (const bar of project.theater.lightBars) {
    out.push({
      id: bar.id, name: bar.name, kind: 'lightbar',
      a: bar.a, b: bar.b, radius: bar.radius, physicalRadius: bar.radius,
      categoryLabel: '灯杆',
    });
  }
  for (const sc of project.theater.scenery) {
    out.push({
      id: sc.id, name: sc.name, kind: sc.category,
      min: sc.min, max: sc.max, physicalRadius: 0,
      categoryLabel: sc.category === 'scenery' ? '布景' : sc.category === 'railing' ? '包厢栏杆' : '剧场结构',
    });
  }
  return out;
}

export interface PairClearance {
  ropeId: string;
  ropeName: string;
  colliderId: string;
  colliderName: string;
  kind: ColliderKind;
  categoryLabel: string;
  /** 当前/最小净间距 m（已扣除双方半径） */
  clearance: number;
  /** 轴线/表面原始距离 m */
  rawDistance: number;
  t: number;
  ropeClosest: Vec3;
  obstacleClosest: Vec3;
  status: 'collision' | 'warning' | 'safe';
}

/** 计算单根绳状态与单个碰撞体的净间距 */
export function clearanceRopeCollider(state: RopeState, col: Collider): PairClearance {
  const ropeR = state.rope.radius;
  let rawDistance: number;
  let ropeClosest: Vec3;
  let obstacleClosest: Vec3;

  if (col.kind === 'lightbar' && col.a && col.b) {
    const close: SegmentClosest = segmentSegmentClosest(state.anchor, state.attach, col.a, col.b);
    rawDistance = close.dist;
    ropeClosest = close.c1;
    obstacleClosest = close.c2;
  } else if (col.min && col.max) {
    const r = segmentAabbDistance(state.anchor, state.attach, col.min, col.max);
    rawDistance = r.dist;
    ropeClosest = r.ropePoint;
    obstacleClosest = r.boxPoint;
  } else {
    throw new Error(`碰撞体 ${col.id} 数据不完整`);
  }

  const clearance = rawDistance - ropeR - col.physicalRadius;
  const status: PairClearance['status'] =
    clearance <= SAFETY_LIMITS.collisionEps
      ? 'collision'
      : clearance < SAFETY_LIMITS.warnClearance
        ? 'warning'
        : 'safe';

  return {
    ropeId: state.rope.id,
    ropeName: state.rope.name,
    colliderId: col.id,
    colliderName: col.name,
    kind: col.kind,
    categoryLabel: col.categoryLabel,
    clearance,
    rawDistance,
    t: state.t,
    ropeClosest,
    obstacleClosest,
    status,
  };
}

/** 某一时刻全部绳 × 全部碰撞体的间距矩阵（实时检查用） */
export function checkAtTime(project: Project, t: number): PairClearance[] {
  const states = solveShowAt(project, t);
  const colliders = buildColliders(project);
  const out: PairClearance[] = [];
  for (const s of states) {
    for (const c of colliders) out.push(clearanceRopeCollider(s, c));
  }
  return out;
}

/** 黄金分割求一维函数在 [lo,hi] 上的最小值（间距函数连续光滑） */
function goldenMinimize(f: (x: number) => number, lo: number, hi: number, iterations = 48): { x: number; y: number } {
  const gr = (Math.sqrt(5) - 1) / 2; // 0.618
  let a = lo;
  let b = hi;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  let fc = f(c);
  let fd = f(d);
  for (let i = 0; i < iterations; i++) {
    if (fc < fd) {
      b = d; d = c; fd = fc; c = b - gr * (b - a); fc = f(c);
    } else {
      a = c; c = d; fc = fd; d = a + gr * (b - a); fd = f(d);
    }
  }
  const x = (a + b) / 2;
  return { x, y: f(x) };
}

export interface SweepOptions {
  /** 时间扫描步长 s（默认 1/240 ≈ 4.2ms，对应 240Hz） */
  dt?: number;
  /** 细化时围绕最粗扫描最小值的半宽（秒） */
  refineWindow?: number;
  /** 只统计这些碰撞体类别（默认全部） */
  kinds?: ColliderKind[];
}

export interface SweepResult {
  pairs: PairClearance[];
  /** 全剧全局最小净间距 */
  globalMin: PairClearance | null;
  /** 是否存在任何接触/穿透 */
  hasCollision: boolean;
  sampleCount: number;
  dt: number;
}

/**
 * 全时间轴间距扫描 + 极值细化。
 * 对每对先密扫找最小网格点，再在其 ±refineWindow 内黄金分割细化，
 * 得到接近连续意义上的最小净间距。
 */
export function sweepClearance(project: Project, opts: SweepOptions = {}): SweepResult {
  const dt = opts.dt ?? 1 / 240;
  const refineWindow = opts.refineWindow ?? dt * 2;
  const kinds = opts.kinds ? new Set(opts.kinds) : null;
  const colliders = buildColliders(project).filter((c) => !kinds || kinds.has(c.kind));
  const duration = project.show.duration;
  const steps = Math.max(1, Math.round(duration / dt));

  // 缓存每个时刻的绳状态，避免同一时刻重复解算
  const statesAt = (i: number): RopeState[] => solveShowAt(project, Math.min(i * dt, duration));

  // pair key -> 初始最小结果
  const pairMap = new Map<string, PairClearance>();
  const keyOf = (ropeId: string, colId: string) => `${ropeId}|${colId}`;

  for (let i = 0; i <= steps; i++) {
    const t = Math.min(i * dt, duration);
    const states = solveShowAt(project, t);
    for (const s of states) {
      for (const c of colliders) {
        const pc = clearanceRopeCollider(s, c);
        const key = keyOf(s.rope.id, c.id);
        const cur = pairMap.get(key);
        if (!cur || pc.clearance < cur.clearance) {
          pairMap.set(key, pc);
        }
      }
    }
  }

  // 对每对做局部细化
  const refined: PairClearance[] = [];
  for (const [key, best] of pairMap) {
    const [ropeId, colId] = key.split('|');
    const rope = project.show.ropes.find((r) => r.id === ropeId)!;
    const col = colliders.find((c) => c.id === colId)!;
    const f = (tt: number) => clearanceRopeCollider(solveRopeStateAt(project, rope, tt), col).clearance;
    const lo = Math.max(0, best.t - refineWindow);
    const hi = Math.min(duration, best.t + refineWindow);
    const gm = goldenMinimize(f, lo, hi, 40);
    const refinedPc = clearanceRopeCollider(solveRopeStateAt(project, rope, gm.x), col);
    // 细化结果可能因函数形态落在别处，取两者更小
    const finalPc = refinedPc.clearance < best.clearance ? refinedPc : best;
    if (gm.y < finalPc.clearance) {
      // 用黄金点重新计算完整信息
      const at = clearanceRopeCollider(solveRopeStateAt(project, rope, gm.x), col);
      refined.push(at);
    } else {
      refined.push(finalPc);
    }
  }

  refined.sort((a, b) => a.clearance - b.clearance);
  const globalMin = refined[0] ?? null;
  const hasCollision = refined.some((p) => p.status === 'collision');
  return { pairs: refined, globalMin, hasCollision, sampleCount: steps + 1, dt };
}

/** 供细化使用：直接解算单根绳状态 */
function solveRopeStateAt(project: Project, rope: Project['show']['ropes'][number], t: number): RopeState {
  return solveRopeAt(project, rope, t);
}

/** 时间轴上的间距曲线（某一对），供图表/实时条使用 */
export function clearanceTimeline(
  project: Project,
  ropeId: string,
  colliderId: string,
  sampleHz = 60,
): Array<{ t: number; clearance: number }> {
  const rope = project.show.ropes.find((r) => r.id === ropeId)!;
  const col = buildColliders(project).find((c) => c.id === colliderId)!;
  const duration = project.show.duration;
  const n = Math.round(duration * sampleHz);
  const out: Array<{ t: number; clearance: number }> = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * duration;
    const pc = clearanceRopeCollider(solveRopeAt(project, rope, t), col);
    out.push({ t, clearance: pc.clearance });
  }
  return out;
}

/** 找到全剧最危险的若干对（用于报告摘要） */
export function topRiskPairs(result: SweepResult, n = 8): PairClearance[] {
  return result.pairs.slice(0, n);
}

