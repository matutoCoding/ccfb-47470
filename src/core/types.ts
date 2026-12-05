/**
 * 领域模型类型定义
 * 单位约定（全系统统一）：长度 = 米(m)，质量 = 千克(kg)，时间 = 秒(s)，
 * 速度 = m/s，加速度 = m/s²，角度在数据层一律用弧度(rad)，UI 层转角度显示。
 *
 * 坐标系（右手系，Y 轴竖直向上）：
 *   原点 O = 台口线中点在舞台面上的投影
 *   +Z = 朝向观众席（前厅），-Z = 朝向后台
 *   +X = 观众面向舞台时的右侧（即舞台管理术语中的“上场门一侧”方向）
 */

/** 三维向量（可变元组，热循环里避免分配对象） */
export type Vec3 = [number, number, number];

/** 四元数 [x, y, z, w] */
export type Quat = [number, number, number, number];

/** 灯杆（沿某一水平轴的圆柱形杆/桁架，碰撞体按胶囊处理） */
export interface LightBar {
  id: string;
  name: string;
  /** 杆轴线起点 */
  a: Vec3;
  /** 杆轴线终点 */
  b: Vec3;
  /** 杆管半径（m），若为桁架可填等效半径 */
  radius: number;
  /** 用途说明，如“第一道面光灯杆” */
  purpose?: string;
}

/** 矩形布景 / 结构碰撞体（轴对齐包围盒 AABB） */
export interface SceneryBox {
  id: string;
  name: string;
  min: Vec3;
  max: Vec3;
  /** 类别：布景 / 包厢栏杆 / 其他结构 */
  category: 'scenery' | 'railing' | 'structure';
}

/** 包厢（二楼楼座）尺寸与位置 */
export interface BoxVenue {
  id: string;
  name: string;
  /** 包厢地面标高（m） */
  floorY: number;
  min: Vec3;
  max: Vec3;
  /** 包厢内座位排布：排数 / 每排座数 / 座距 / 排距 */
  rows: number;
  cols: number;
  seatSpacing: number;
  rowSpacing: number;
  eyeHeight: number;
}

/** 观众席座位区配置（池座） */
export interface SeatLayout {
  rows: number;
  colsPerBlock: number[]; // 每块座位数（用 aisle 分隔），如 [8,6,8]
  firstRowZ: number;
  rowSpacing: number;
  seatSpacing: number;
  firstRowFloorY: number;
  riser: number; // 每排升起高度
  eyeHeight: number;
}

/** 剧场 */
export interface Theater {
  id: string;
  name: string;
  /** 台口（开口）净宽 m */
  prosceniumWidth: number;
  /** 台口开口净高 m（台口梁底标高） */
  prosceniumHeight: number;
  /** 台口墙厚度 m */
  prosceniumThickness: number;
  /** 舞台总宽 m（X 向） */
  stageWidth: number;
  /** 舞台进深 m（台口线到后墙，Z 负方向长度） */
  stageDepth: number;
  /** 栅顶（gridiron）标高 m */
  gridHeight: number;
  /** 观众席进深 m（台口线到后墙，Z 正方向） */
  auditoriumDepth: number;
  lightBars: LightBar[];
  boxes: BoxVenue[];
  scenery: SceneryBox[];
  seats: SeatLayout;
}

/** 吊点（栅顶上的悬挂点） */
export interface RigPoint {
  id: string;
  name: string;
  /** 吊点在栅顶/吊梁上的位置（绳的固定端） */
  pos: Vec3;
  /** 额定载荷 kg（单点） */
  ratedLoadKg: number;
  /** 备注 */
  note?: string;
}

/** 绞车（与吊点一一对应，绞车收放绳长 = 绳长） */
export interface Winch {
  id: string;
  name: string;
  pointId: string;
  /** 最大绳速 m/s */
  maxSpeed: number;
  /** 最大加速度 m/s² */
  maxAccel: number;
  /** 行程下限（最小绳长 / 收绳极限）m */
  travelMin: number;
  /** 行程上限（最大放绳长度）m */
  travelMax: number;
}

/** 演员身上的绳系挂点（相对演员根部/骨盆坐标系的局部偏移） */
export interface HarnessAttach {
  id: string;
  name: string;
  local: Vec3;
}

/** 演员 */
export interface Actor {
  id: string;
  name: string;
  /** 服装/标识颜色（three.js 用） */
  color: string;
  /** 体重 kg */
  massKg: number;
  /** 安全带系挂点（通常 2 个：左右 D 环） */
  attachments: HarnessAttach[];
  /** 该演员使用的绳 id 列表（顺序与 attachments 对应） */
  ropeIds: string[];
}

/**
 * 关键帧：t 时刻演员根部（骨盆）世界位置 + 整体姿态。
 * 姿态用累计欧拉角（弧度，不做 2π 取模，允许连续翻转两圈 = 4π）：
 *   pitch 绕局部/世界 X 轴（空翻方向），yaw 绕 Y，roll 绕 Z。
 */
export interface Keyframe {
  t: number;
  pos: Vec3;
  pitch: number;
  yaw: number;
  roll: number;
  label?: string;
}

export interface ActorTrack {
  actorId: string;
  keyframes: Keyframe[];
}

/** 一根威亚绳：固定端 = 吊点，活动端 = 某演员的某个系挂点 */
export interface RopeDef {
  id: string;
  name: string;
  pointId: string;
  actorId: string;
  attachIndex: number;
  /** 绳半径 m（用于间距校核的几何半径，约 6–8mm） */
  radius: number;
}

/** 剧目（一个完整飞行节目） */
export interface Show {
  id: string;
  name: string;
  /** 节目总时长 s（时间轴范围 [0, duration]） */
  duration: number;
  actors: Actor[];
  ropes: RopeDef[];
  tracks: ActorTrack[];
  /** 编排说明 */
  description?: string;
}

/** 持久化到 IndexedDB 的完整工程 */
export interface Project {
  id: string;
  schemaVersion: number;
  /** 编辑版本号：每次修改 +1，用于解算缓存失效 */
  revision: number;
  updatedAt: string;
  theater: Theater;
  points: RigPoint[];
  winches: Winch[];
  show: Show;
}

/** 座位（池座 + 包厢座统一模型） */
export interface SeatInfo {
  id: string;
  label: string;
  kind: 'stall' | 'box';
  boxId?: string;
  /** 眼睛位置（视点） */
  eye: Vec3;
  /** 座位坐垫位置（用于 3D 建模/拾取） */
  cushion: Vec3;
  row: number;
  col: number;
}

/** 校核阈值 */
export const SAFETY_LIMITS = {
  /** 硬阈值：净间距 ≤ 此值视为接触/穿透（m） */
  collisionEps: 0.0,
  /** 警告阈值：净间距小于此值给出接近警告（m，舞台威亚工程常用 300–500mm 警戒带） */
  warnClearance: 0.35,
  /** 绳长反解精度验收阈值（m，题目要求 < 1cm） */
  inverseAccuracyLimit: 0.01,
  /** 载荷动态系数（起飞/制动动载） */
  loadDynamicFactor: 2.0,
  /** 重力加速度 */
  g: 9.81,
} as const;
