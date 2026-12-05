/**
 * 内置测试剧场与剧目（虚构“星澜大剧院” + 音乐剧《云岸》飞段）。
 * 四根绳、两名演员：
 *   演员 A 林岚：舞台中前部起飞，空中翻两圈（pitch 累计 720°），落入观众右侧二层包厢；
 *   演员 B 阿澄：舞台左后区起飞，空中转体一圈 + 偏航，落入观众左侧二层包厢。
 * 所有几何尺寸单位：米。坐标约定见 types.ts。
 */
import type { Project, Theater, Show, RigPoint, Winch, Actor, RopeDef, Keyframe, Vec3 } from './types';
import { deg2rad } from './math3d';

const D = deg2rad;
const V = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const SEED_PROJECT_ID = 'xinglan-demo-001';
export const SCHEMA_VERSION = 1;

function buildTheater(): Theater {
  return {
    id: 'theater-xinglan',
    name: '星澜大剧院（测试剧场）',
    prosceniumWidth: 18, // 台口净宽 X ∈ [-9, 9]
    prosceniumHeight: 11.4, // 台口净高（台口梁底 Y=11.4，高大音乐剧场台口）
    prosceniumThickness: 0.8, // 台口墙厚，墙中面 Z=0，Z ∈ [-0.4, 0.4]
    stageWidth: 22, // 舞台 X ∈ [-11, 11]
    stageDepth: 14, // 舞台 Z ∈ [-14, 0]
    gridHeight: 15.2, // 栅顶标高
    auditoriumDepth: 20, // 观众厅 Z ∈ [0, 20]
    // 灯杆：圆柱形灯杆/侧光吊杆（碰撞按胶囊，半径含管+桁架等效）。
    // 站位经 scripts/bar-candidates.ts 与 scripts/verify.ts 全时段 240Hz+极值细化调参，
    // 对四条绳的全剧最小净距均为正（最紧一对保留约 0.3m 警戒余量）。
    lightBars: [
      { id: 'lb-f1', name: '一道灯杆（台口内·高位横杆）', a: V(-8.8, 12.0, -0.6), b: V(8.8, 12.0, -0.6), radius: 0.075, purpose: '台口区域面光/特效杆' },
      { id: 'lb-f2', name: '二道灯杆（中区·高位横杆）', a: V(-9.2, 12.9, -3.35), b: V(9.2, 12.9, -3.35), radius: 0.085, purpose: '中区表演区灯杆' },
      { id: 'lb-f3', name: '三道灯杆（后区·横杆）', a: V(-9.6, 8.55, -6.3), b: V(9.6, 8.55, -6.3), radius: 0.075, purpose: '后区布景照明杆（B 起吊段近距，警戒带演示）' },
      { id: 'lb-f4', name: 'A 走廊特技短杆', a: V(0.5, 10.7, -3.6), b: V(6.5, 10.7, -3.6), radius: 0.07, purpose: '林岚翻转走廊侧光短杆' },
      { id: 'lb-boom-r', name: '右侧侧光吊杆（Z 向）', a: V(10.1, 8.2, -10.5), b: V(10.1, 8.2, -1.2), radius: 0.06, purpose: '右侧墙侧光' },
      { id: 'lb-boom-l', name: '左侧侧光吊杆（Z 向）', a: V(-10.1, 8.6, -10.5), b: V(-10.1, 8.6, -1.2), radius: 0.06, purpose: '左侧墙侧光' },
    ],
    // 二层包厢（左右各一），含地面标高与包围盒
    boxes: [
      {
        id: 'box-r', name: '右侧二层包厢（观众视角右）', floorY: 4.2,
        min: V(7.7, 4.2, 0.7), max: V(10.9, 7.4, 4.7),
        rows: 2, cols: 3, seatSpacing: 0.62, rowSpacing: 0.85, eyeHeight: 1.15,
      },
      {
        id: 'box-l', name: '左侧二层包厢（观众视角左）', floorY: 4.2,
        min: V(-10.9, 4.2, 0.7), max: V(-7.7, 7.4, 4.7),
        rows: 2, cols: 3, seatSpacing: 0.62, rowSpacing: 0.85, eyeHeight: 1.15,
      },
    ],
    // 布景与结构碰撞体（AABB）
    scenery: [
      { id: 'sc-tower-r', name: '右侧城堡布景塔', category: 'scenery', min: V(5.6, 0, -9.7), max: V(7.9, 6.8, -7.1) },
      { id: 'sc-wall-l', name: '左侧布景墙（树片）', category: 'scenery', min: V(-8.9, 0, -8.5), max: V(-6.3, 5.8, -6.7) },
      { id: 'sc-arch-r', name: '中央拱门·右柱', category: 'scenery', min: V(2.9, 0, -9.2), max: V(3.85, 5.4, -8.0) },
      { id: 'sc-arch-l', name: '中央拱门·左柱', category: 'scenery', min: V(-3.85, 0, -9.2), max: V(-2.9, 5.4, -8.0) },
      { id: 'sc-arch-top', name: '中央拱门·横梁', category: 'scenery', min: V(-3.85, 5.4, -9.2), max: V(3.85, 6.25, -8.0) },
      // 台口墙（带开口）三段，作为结构碰撞体，防止绳穿过台口墙
      { id: 'st-prosc-left', name: '台口墙·左墩', category: 'structure', min: V(-11, 0, -0.4), max: V(-9, 12.5, 0.4) },
      { id: 'st-prosc-right', name: '台口墙·右墩', category: 'structure', min: V(9, 0, -0.4), max: V(11, 12.5, 0.4) },
      { id: 'st-prosc-header', name: '台口墙·台口梁', category: 'structure', min: V(-9, 11.4, -0.4), max: V(9, 12.5, 0.4) },
      // 包厢前沿栏杆（绳入箱路径附近）
      { id: 'st-rail-r', name: '右包厢前沿栏杆', category: 'railing', min: V(7.72, 4.2, 0.7), max: V(7.92, 5.35, 4.7) },
      { id: 'st-rail-l', name: '左包厢前沿栏杆', category: 'railing', min: V(-7.92, 4.2, 0.7), max: V(-7.72, 5.35, 4.7) },
    ],
    seats: {
      rows: 14,
      colsPerBlock: [8, 6, 8], // 三块，两条过道
      firstRowZ: 5.6,
      rowSpacing: 1.05,
      seatSpacing: 0.56,
      firstRowFloorY: 0.15,
      riser: 0.12,
      eyeHeight: 1.18,
    },
  };
}

function buildPoints(): RigPoint[] {
  return [
    // A 演员（右箱线）两根绳的吊点，位于栅顶吊梁下方
    { id: 'pt-a1', name: 'A1 吊点（林岚·左D环）', pos: V(4.6, 14.1, -2.6), ratedLoadKg: 800, note: '栅顶 6# 吊梁' },
    { id: 'pt-a2', name: 'A2 吊点（林岚·右D环）', pos: V(5.7, 14.1, -2.6), ratedLoadKg: 800, note: '栅顶 6# 吊梁' },
    // B 演员（左箱线）
    { id: 'pt-b1', name: 'B1 吊点（阿澄·左D环）', pos: V(-5.7, 14.1, -5.4), ratedLoadKg: 800, note: '栅顶 3# 吊梁' },
    { id: 'pt-b2', name: 'B2 吊点（阿澄·右D环）', pos: V(-4.6, 14.1, -5.4), ratedLoadKg: 800, note: '栅顶 3# 吊梁' },
  ];
}

function buildWinches(): Winch[] {
  // 限值按本剧目反解曲线峰值留余量设定（实测峰值 |v|≈2.9 m/s、|a|≈5.4 m/s²，
  // 其中加速度含演员空翻时 D 环绕骨盆转动对绳长的调制）。
  const base = { maxSpeed: 3.6, maxAccel: 6.5, travelMin: 3.0, travelMax: 17.0 };
  return [
    { id: 'wc-a1', name: '1# 绞车 A1', pointId: 'pt-a1', ...base },
    { id: 'wc-a2', name: '2# 绞车 A2', pointId: 'pt-a2', ...base },
    { id: 'wc-b1', name: '3# 绞车 B1', pointId: 'pt-b1', ...base },
    { id: 'wc-b2', name: '4# 绞车 B2', pointId: 'pt-b2', ...base },
  ];
}

function buildShow(): Show {
  const actors: Actor[] = [
    {
      id: 'ac-a', name: '林岚（主角）', color: '#e85d75', massKg: 58,
      // 骨盆坐标系：左右 D 环位于背部上方，间距 0.52m
      attachments: [
        { id: 'att-a-l', name: '左D环', local: V(-0.26, 0.62, 0.06) },
        { id: 'att-a-r', name: '右D环', local: V(0.26, 0.62, 0.06) },
      ],
      ropeIds: ['rope-a1', 'rope-a2'],
    },
    {
      id: 'ac-b', name: '阿澄（搭档）', color: '#4ea8de', massKg: 64,
      attachments: [
        { id: 'att-b-l', name: '左D环', local: V(-0.26, 0.62, 0.06) },
        { id: 'att-b-r', name: '右D环', local: V(0.26, 0.62, 0.06) },
      ],
      ropeIds: ['rope-b1', 'rope-b2'],
    },
  ];

  const ropes: RopeDef[] = [
    { id: 'rope-a1', name: 'A1 绳（林岚-左环）', pointId: 'pt-a1', actorId: 'ac-a', attachIndex: 0, radius: 0.008 },
    { id: 'rope-a2', name: 'A2 绳（林岚-右环）', pointId: 'pt-a2', actorId: 'ac-a', attachIndex: 1, radius: 0.008 },
    { id: 'rope-b1', name: 'B1 绳（阿澄-左环）', pointId: 'pt-b1', actorId: 'ac-b', attachIndex: 0, radius: 0.008 },
    { id: 'rope-b2', name: 'B2 绳（阿澄-右环）', pointId: 'pt-b2', actorId: 'ac-b', attachIndex: 1, radius: 0.008 },
  ];

  // 林岚：两圈空翻（pitch 0 → 720°），落入右包厢；yaw 逐渐转向右箱
  const aRaw: Array<[number, number, number, number, number, number, number, string?]> = [
    // t, x, y(骨盆), z, pitch°, yaw°, roll°, 标签
    [0.0, 0.0, 0.92, -4.2, 0, 0, 0, '候场·起吊'],
    [1.8, 0.15, 1.5, -4.0, 12, 0, 0, '离台'],
    [3.4, 0.7, 3.6, -3.7, 60, 0, 0, '上升'],
    [4.6, 1.5, 5.4, -3.3, 180, 0, 0, '第一圈·倒立'],
    [5.8, 2.4, 6.6, -3.0, 360, 0, 0, '第一圈完成'],
    [7.0, 3.4, 7.3, -2.6, 540, 0, 0, '第二圈·倒立'],
    [8.2, 4.5, 7.6, -2.1, 720, 0, 0, '两圈完成·最高点'],
    [9.4, 5.5, 7.2, -1.5, 720, 8, 0, '滑翔'],
    [10.6, 6.5, 6.6, -0.6, 720, 18, 0, '穿台口'],
    [11.8, 7.2, 6.2, 0.4, 720, 32, 0, '进入观众厅'],
    [13.2, 7.8, 5.8, 1.2, 720, 48, 0, '逼近右包厢'],
    [15.0, 8.3, 5.4, 2.0, 720, 66, 0, '对箱'],
    [16.6, 8.55, 5.2, 2.55, 720, 80, 0, '落箱'],
    [17.4, 8.55, 5.15, 2.7, 720, 85, 0, '站稳·亮相'],
    [19.0, 8.55, 5.15, 2.7, 720, 85, 0, '定格'],
    [20.0, 8.55, 5.15, 2.7, 720, 85, 0, '幕落'],
  ];
  const trackA: Keyframe[] = aRaw.map(([t, x, y, z, p, yw, r, label]) => ({
    t, pos: V(x, y, z), pitch: D(p), yaw: D(yw), roll: D(r), label,
  }));

  // 阿澄：一圈空翻 + 转体，落入左包厢（与 A 错开 2 秒起幅，形成双人画面）
  const bRaw: Array<[number, number, number, number, number, number, number, string?]> = [
    [0.0, -2.2, 0.92, -6.5, 0, 0, 0, '候场'],
    [2.0, -2.0, 1.6, -6.2, 10, 0, 0, '起吊'],
    [3.8, -2.6, 3.8, -5.8, 70, -6, 0, '上升'],
    [5.0, -3.4, 5.8, -5.4, 180, -12, 0, '翻转·倒立'],
    [6.2, -4.2, 6.8, -4.9, 360, -18, 0, '一圈完成'],
    [7.6, -5.0, 7.2, -4.2, 380, -22, 0, '转体滑翔'],
    [9.2, -5.9, 6.8, -3.2, 380, -30, 0, '向左滑翔'],
    [10.8, -6.7, 6.3, -1.6, 380, -42, 0, '穿台口'],
    [12.2, -7.2, 6.0, 0.1, 380, -52, 0, '进入观众厅'],
    [13.8, -7.7, 5.6, 1.3, 380, -64, 0, '逼近左包厢'],
    [15.4, -8.2, 5.3, 2.2, 380, -76, 0, '对箱'],
    [16.8, -8.5, 5.2, 2.55, 380, -82, 0, '落箱'],
    [17.6, -8.55, 5.15, 2.7, 380, -85, 0, '站稳·亮相'],
    [19.0, -8.55, 5.15, 2.7, 380, -85, 0, '定格'],
    [20.0, -8.55, 5.15, 2.7, 380, -85, 0, '幕落'],
  ];
  const trackB: Keyframe[] = bRaw.map(([t, x, y, z, p, yw, r, label]) => ({
    t, pos: V(x, y, z), pitch: D(p), yaw: D(yw), roll: D(r), label,
  }));

  return {
    id: 'show-yunan-fly',
    name: '音乐剧《云岸》· 双飞落箱段（示例剧目）',
    duration: 20,
    description: '四名威亚吊点、两根绳/演员；林岚两圈空翻落右包厢，阿澄一圈转体落左包厢。',
    actors,
    ropes,
    tracks: [
      { actorId: 'ac-a', keyframes: trackA },
      { actorId: 'ac-b', keyframes: trackB },
    ],
  };
}

export function createDefaultProject(): Project {
  return {
    id: SEED_PROJECT_ID,
    schemaVersion: SCHEMA_VERSION,
    revision: 1,
    updatedAt: new Date(2026, 11, 6, 10, 0, 0).toISOString(), // 固定种子时间，避免确定性问题
    theater: buildTheater(),
    points: buildPoints(),
    winches: buildWinches(),
    show: buildShow(),
  };
}
