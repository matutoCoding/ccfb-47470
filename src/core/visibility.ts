/**
 * 观众视角预演与“绳是否可见”分析。
 *
 * 座位 = 池座（阶梯升起 + 分块过道）+ 左右二层包厢座。
 * 对指定座位与时刻，沿每根绳均匀取采样点，从座位眼睛向采样点发射视线，
 * 用剧场结构 AABB（台口墙/包厢/布景/栏杆）与灯杆胶囊做遮挡判定，
 * 得到每根绳的可见比例与被什么挡住。
 * 另提供全座位 × 多时刻扫描，输出绳可见风险最高的座位与座位热力数据。
 */
import type { Project, SeatInfo, Vec3 } from './types';
import { rayAabbHit, rayCapsuleHit, vSub, vLen } from './math3d';
import { solveShowAt } from './rigging';
import { buildColliders } from './collision';

/** 生成全部座位（池座 + 包厢） */
export function buildSeats(project: Project): SeatInfo[] {
  const seats: SeatInfo[] = [];
  const cfg = project.theater.seats;
  let seatNo = 0;

  // 池座：分块，块间留 0.9m 过道
  for (let row = 0; row < cfg.rows; row++) {
    const floorY = cfg.firstRowFloorY + row * cfg.riser;
    const z = cfg.firstRowZ + row * cfg.rowSpacing;
    // 计算每块的 X 中心，整体关于 X=0 对称
    const blockWidths = cfg.colsPerBlock.map((c) => c * cfg.seatSpacing);
    const aisle = 0.9;
    const totalWidth = blockWidths.reduce((a, b) => a + b, 0) + aisle * (cfg.colsPerBlock.length - 1);
    let cursor = -totalWidth / 2;
    for (let bi = 0; bi < cfg.colsPerBlock.length; bi++) {
      const cols = cfg.colsPerBlock[bi];
      const w = blockWidths[bi];
      const x0 = cursor + cfg.seatSpacing / 2;
      for (let c = 0; c < cols; c++) {
        const x = x0 + c * cfg.seatSpacing;
        seatNo++;
        seats.push({
          id: `st-r${row + 1}-c${bi + 1}-${c + 1}`,
          label: `池座 ${row + 1}排 ${bi === 1 ? '中' : bi === 0 ? '左' : '右'}区 ${c + 1}座`,
          kind: 'stall',
          eye: [x, floorY + cfg.eyeHeight, z],
          cushion: [x, floorY + 0.45, z],
          row: row + 1,
          col: c + 1,
        });
      }
      cursor += w + aisle;
    }
  }

  // 包厢座：每箱 rows×cols，面朝舞台（右箱朝 -X/-Z，左箱朝 +X/-Z）
  for (const box of project.theater.boxes) {
    const isRight = box.min[0] > 0;
    const cx = (box.min[0] + box.max[0]) / 2;
    const cz = (box.min[2] + box.max[2]) / 2;
    for (let r = 0; r < box.rows; r++) {
      for (let c = 0; c < box.cols; c++) {
        // 座位沿包厢进深(Z)排开、沿 X 排列；前排靠近台口（Z 小）
        const x = cx + (c - (box.cols - 1) / 2) * box.seatSpacing;
        const z = box.min[2] + 1.0 + r * box.rowSpacing;
        const floorY = box.floorY;
        seatNo++;
        seats.push({
          id: `box-${box.id}-r${r + 1}-c${c + 1}`,
          label: `${box.name.replace('（观众视角右）', '').replace('（观众视角左）', '')} ${r + 1}排${c + 1}座`,
          kind: 'box',
          boxId: box.id,
          eye: [x, floorY + box.eyeHeight, z],
          cushion: [x, floorY + 0.45, z],
          row: r + 1,
          col: c + 1,
        });
        void isRight; void cz;
      }
    }
  }
  return seats;
}

export interface RopeVisibility {
  ropeId: string;
  ropeName: string;
  /** 采样点中视线无遮挡的比例 0..1 */
  visibleRatio: number;
  /** 逐采样点是否可见（供 3D 着色） */
  samples: Array<{ point: Vec3; visible: boolean; blocker?: string }>;
  /** 主要遮挡物名称（被挡采样中出现最多的） */
  mainBlocker: string | null;
  /** 绳中点是否可见（关键判定） */
  midVisible: boolean;
}

export interface SeatVisibilityResult {
  seat: SeatInfo;
  t: number;
  ropes: RopeVisibility[];
  /** 四根绳平均可见比例 */
  avgVisibleRatio: number;
  /** 完全/大部分可见的绳数（ratio>=0.5） */
  visibleRopeCount: number;
  /** 综合风险分 0..1（越高越容易看到绳） */
  riskScore: number;
}

/** 构造用于视线遮挡的固定碰撞体（结构 + 布景 + 栏杆 + 灯杆） */
export function visibilityOccluders(project: Project) {
  return buildColliders(project).filter((c) =>
    c.kind === 'structure' || c.kind === 'scenery' || c.kind === 'railing' || c.kind === 'lightbar',
  );
}

/** 判断从 eye 到 target 的视线是否被遮挡，返回遮挡物名（无遮挡 null） */
export function lineOfSightBlocked(eye: Vec3, target: Vec3, project: Project, occluders = visibilityOccluders(project)): string | null {
  const dir = vSub(target, eye);
  const dist = vLen(dir);
  if (dist < 1e-6) return null;
  for (const col of occluders) {
    if (col.kind === 'lightbar' && col.a && col.b) {
      if (rayCapsuleHit(eye, dir, col.a, col.b, (col.radius ?? col.physicalRadius) + 0.01, dist - 0.02)) {
        return col.name;
      }
    } else if (col.min && col.max) {
      const hitT = rayAabbHit(eye, dir, col.min, col.max);
      // 交点在目标之前（留 2cm 容差，避免把目标所在绳端附近的结构误判）
      if (hitT !== null && hitT > 0.05 && hitT < dist - 0.02) return col.name;
    }
  }
  return null;
}

/** 某座位在时刻 t 的逐绳可见性 */
export function analyzeSeatVisibility(project: Project, seat: SeatInfo, t: number, samplesPerRope = 25): SeatVisibilityResult {
  const states = solveShowAt(project, t);
  const occluders = visibilityOccluders(project);
  const ropes: RopeVisibility[] = states.map((s) => {
    const samplePts: Vec3[] = [];
    const flags: RopeVisibility['samples'] = [];
    const blockerCount = new Map<string, number>();
    let visible = 0;
    for (let i = 0; i < samplesPerRope; i++) {
      const u = i / (samplesPerRope - 1);
      const p: Vec3 = [
        s.anchor[0] + (s.attach[0] - s.anchor[0]) * u,
        s.anchor[1] + (s.attach[1] - s.anchor[1]) * u,
        s.anchor[2] + (s.attach[2] - s.anchor[2]) * u,
      ];
      const blocker = lineOfSightBlocked(seat.eye, p, project, occluders);
      const isVis = blocker === null;
      if (isVis) visible++;
      else blockerCount.set(blocker!, (blockerCount.get(blocker!) ?? 0) + 1);
      flags.push({ point: p, visible: isVis, blocker: blocker ?? undefined });
      samplePts.push(p);
    }
    let mainBlocker: string | null = null;
    let maxN = 0;
    for (const [name, n] of blockerCount) if (n > maxN) { maxN = n; mainBlocker = name; }
    const mid = flags[Math.floor(flags.length / 2)];
    return {
      ropeId: s.rope.id,
      ropeName: s.rope.name,
      visibleRatio: visible / samplesPerRope,
      samples: flags,
      mainBlocker,
      midVisible: mid.visible,
    };
  });
  const avg = ropes.reduce((a, r) => a + r.visibleRatio, 0) / ropes.length;
  const visibleCount = ropes.filter((r) => r.visibleRatio >= 0.5).length;
  return { seat, t, ropes, avgVisibleRatio: avg, visibleRopeCount: visibleCount, riskScore: avg };
}

export interface SeatScanRow {
  seat: SeatInfo;
  /** 多个时刻中的最大平均可见比例 */
  worstAvg: number;
  /** 最差时刻 */
  worstT: number;
  /** 各时刻平均可见比例 */
  perT: number[];
  /** 全程至少有一根绳 >80% 可见的时刻数 */
  highRiskTimes: number;
}

/** 全座位 × 多时刻扫描（报告用） */
export function scanAllSeats(project: Project, times: number[] = [2, 6, 8.2, 11, 14, 17]): SeatScanRow[] {
  const seats = buildSeats(project);
  const rows: SeatScanRow[] = seats.map((seat) => {
    const perT: number[] = [];
    let worstAvg = -1;
    let worstT = times[0];
    let highRiskTimes = 0;
    for (const t of times) {
      const r = analyzeSeatVisibility(project, seat, t, 17);
      perT.push(r.avgVisibleRatio);
      if (r.avgVisibleRatio > worstAvg) { worstAvg = r.avgVisibleRatio; worstT = t; }
      if (r.ropes.some((rp) => rp.visibleRatio >= 0.8)) highRiskTimes++;
    }
    return { seat, worstAvg, worstT, perT, highRiskTimes };
  });
  rows.sort((a, b) => b.worstAvg - a.worstAvg);
  return rows;
}

/** 推荐的“好视角”座位：可见绳最少且能看到完整飞行（用于 UI 快捷机位） */
export function recommendSeats(rows: SeatScanRow[], limit = 6): SeatScanRow[] {
  // 偏好池座中前部但绳被台口/结构遮挡较多的座位；直接按 worstAvg 升序取
  return [...rows].sort((a, b) => a.worstAvg - b.worstAvg).slice(0, limit);
}
