/**
 * StageScene：three.js 舞台场景，承载剧场/吊点/灯杆/包厢/座位/演员/绳索的
 * 建模与每帧更新。核心解算全部来自 src/core，本类只负责可视化与交互拾取。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Project, SeatInfo, Vec3 } from '../core/types';
import { solveShowAt, getTrajectory } from '../core/rigging';
import { checkAtTime, type PairClearance } from '../core/collision';
import { buildSeats, type SeatVisibilityResult } from '../core/visibility';
import { makeTextSprite, disposeObject } from './textSprite';

export interface StageSceneCallbacks {
  onSeatPick?: (seat: SeatInfo) => void;
  onKeyframeSelect?: (actorId: string, index: number) => void;
  onKeyframeDrag?: (actorId: string, index: number, pos: Vec3) => void;
  onKeyframeDragEnd?: (actorId: string, index: number) => void;
}

interface ActorView {
  actorId: string;
  group: THREE.Group;
}
interface RopeView {
  ropeId: string;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}
interface MarkerView {
  mesh: THREE.Mesh;
  actorId: string;
  index: number;
}
interface BarView {
  id: string;
  mat: THREE.MeshStandardMaterial;
}
interface EdgeView {
  id: string;
  line: THREE.LineSegments;
  mat: THREE.LineBasicMaterial;
}

const DEFAULT_CAM: [number, number, number] = [15.5, 10.5, 17.5];
const DEFAULT_TARGET: [number, number, number] = [0, 5.0, -2.2];

export class StageScene {
  private container: HTMLElement;
  private project: Project;
  private cb: StageSceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private resizeObs: ResizeObserver;
  private rafId = 0;
  private disposed = false;

  private worldGroup = new THREE.Group();
  private rigGroup = new THREE.Group();
  private seatGroup = new THREE.Group();
  private actorGroup = new THREE.Group();
  private ropeGroup = new THREE.Group();
  private trackGroup = new THREE.Group();
  private markerGroup = new THREE.Group();
  private overlayGroup = new THREE.Group();

  private actorViews: ActorView[] = [];
  private ropeViews: RopeView[] = [];
  private markers: MarkerView[] = [];
  private barViews: BarView[] = [];
  private edgeViews: EdgeView[] = [];
  private seatCushionMesh: THREE.InstancedMesh | null = null;
  private seats: SeatInfo[] = [];

  private visLines: THREE.LineSegments | null = null;
  private swingLine: THREE.Line | null = null;
  private clearLines: THREE.LineSegments | null = null;

  private selectedActorId: string | null = null;
  private selectedKeyframeIndex: number | null = null;
  private time = 0;
  lastCheck: PairClearance[] = [];

  // 交互拖拽状态
  private dragMarker: MarkerView | null = null;
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private downPos = { x: 0, y: 0 };
  private pointerDown = false;

  constructor(container: HTMLElement, project: Project, cb: StageSceneCallbacks = {}) {
    this.container = container;
    this.project = project;
    this.cb = cb;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0e1118');
    this.scene.fog = new THREE.Fog('#0e1118', 46, 95);

    this.camera = new THREE.PerspectiveCamera(48, (container.clientWidth || 800) / (container.clientHeight || 600), 0.1, 200);
    this.camera.position.set(...DEFAULT_CAM);

    // 先注册交互监听，保证点中关键帧标记时能阻止 OrbitControls 接管该次按下
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    this.controls = new OrbitControls(this.camera, el);
    this.controls.target.set(...DEFAULT_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 70;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.update();

    this.buildLights();
    this.scene.add(this.worldGroup, this.rigGroup, this.seatGroup, this.trackGroup, this.markerGroup, this.actorGroup, this.ropeGroup, this.overlayGroup);
    this.buildAll();

    this.resizeObs = new ResizeObserver(() => this.onResize());
    this.resizeObs.observe(container);

    this.loop();
  }

  /* ---------------- 灯光 ---------------- */
  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x20242e, 0.85);
    this.scene.add(hemi);
    const amb = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(amb);
    const key = new THREE.DirectionalLight(0xfff2e0, 1.7);
    key.position.set(14, 20, 12);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -22; key.shadow.camera.right = 22;
    key.shadow.camera.top = 22; key.shadow.camera.bottom = -22;
    key.shadow.camera.near = 1; key.shadow.camera.far = 60;
    key.shadow.bias = -0.0004;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9fc0ff, 0.55);
    fill.position.set(-12, 12, -10);
    this.scene.add(fill);
    const warm = new THREE.PointLight(0xffb066, 18, 30, 2);
    warm.position.set(0, 8.5, 1.5);
    this.scene.add(warm);
  }

  /* ---------------- 工程更新 ---------------- */
  setProject(project: Project): void {
    this.project = project;
    this.clearGroup(this.worldGroup);
    this.clearGroup(this.rigGroup);
    this.clearGroup(this.seatGroup);
    this.clearGroup(this.actorGroup);
    this.clearGroup(this.ropeGroup);
    this.clearGroup(this.trackGroup);
    this.clearGroup(this.markerGroup);
    this.clearGroup(this.overlayGroup);
    this.actorViews = []; this.ropeViews = []; this.markers = [];
    this.barViews = []; this.edgeViews = [];
    this.seatCushionMesh = null; this.visLines = null; this.swingLine = null; this.clearLines = null;
    this.buildAll();
    this.setTime(this.time);
  }

  private clearGroup(g: THREE.Group): void {
    while (g.children.length) {
      const c = g.children[0];
      g.remove(c);
      disposeObject(c);
    }
  }

  private buildAll(): void {
    this.buildTheater();
    this.buildRigPoints();
    this.buildSeats();
    this.buildActors();
    this.buildRopes();
    this.rebuildTracks();
  }

  /* ---------------- 剧场几何 ---------------- */
  private buildTheater(): void {
    const t = this.project.theater;
    const W = t.prosceniumWidth;
    const H = t.prosceniumHeight;
    const wallTop = 12.5;
    const stageW = t.stageWidth;
    const stageDepth = t.stageDepth;

    // 舞台地板（Z ∈ [-stageDepth, 0]）
    const stageFloor = new THREE.Mesh(
      new THREE.BoxGeometry(stageW, 0.2, stageDepth),
      new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 0.75, metalness: 0.05 }),
    );
    stageFloor.position.set(0, -0.1, -stageDepth / 2);
    stageFloor.receiveShadow = true;
    this.worldGroup.add(stageFloor);
    // 舞台木地板纹理线（细条）
    const plankMat = new THREE.MeshBasicMaterial({ color: 0x5f3f22 });
    for (let x = -stageW / 2 + 0.5; x < stageW / 2; x += 0.5) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.01, stageDepth), plankMat);
      line.position.set(x, 0.006, -stageDepth / 2);
      this.worldGroup.add(line);
    }
    // 台口前檐（舞台唇）
    const lip = new THREE.Mesh(new THREE.BoxGeometry(stageW, 0.25, 0.6), new THREE.MeshStandardMaterial({ color: 0x4a2f1a, roughness: 0.8 }));
    lip.position.set(0, -0.05, 0.15);
    lip.receiveShadow = true;
    this.worldGroup.add(lip);

    // 观众厅地面（深色地毯）
    const audFloor = new THREE.Mesh(
      new THREE.BoxGeometry(24, 0.2, t.auditoriumDepth),
      new THREE.MeshStandardMaterial({ color: 0x23262f, roughness: 0.95 }),
    );
    audFloor.position.set(0, -0.12, t.auditoriumDepth / 2);
    audFloor.receiveShadow = true;
    this.worldGroup.add(audFloor);

    // 池座阶梯（每排一个台阶体，与 SeatLayout 标高一致）
    const cfg = t.seats;
    const blockWidths = cfg.colsPerBlock.map((c) => c * cfg.seatSpacing);
    const aisle = 0.9;
    const totalW = blockWidths.reduce((a, b) => a + b, 0) + aisle * (cfg.colsPerBlock.length - 1);
    const terraceMat = new THREE.MeshStandardMaterial({ color: 0x2c2f3a, roughness: 0.9 });
    for (let row = 0; row < cfg.rows; row++) {
      const floorY = cfg.firstRowFloorY + row * cfg.riser;
      const z = cfg.firstRowZ + row * cfg.rowSpacing;
      const step = new THREE.Mesh(new THREE.BoxGeometry(totalW + 1.2, Math.max(floorY + 0.2, 0.3), cfg.rowSpacing * 0.96), terraceMat);
      step.position.set(0, (floorY - 0.2) / 2 - 0.0, z);
      step.receiveShadow = true;
      this.worldGroup.add(step);
    }

    // 台口墙三段（与碰撞体 st-prosc-* 对齐）
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x571d2b, roughness: 0.85 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xc9a24b, metalness: 0.8, roughness: 0.35 });
    const pierW = (stageW - W) / 2; // 2
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, wallTop, t.prosceniumThickness), wallMat);
      pier.position.set(side * (W / 2 + pierW / 2), wallTop / 2, 0);
      pier.castShadow = true; pier.receiveShadow = true;
      this.worldGroup.add(pier);
      // 金色台口边框
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.18, H, 0.18), goldMat);
      trim.position.set(side * (W / 2), H / 2, t.prosceniumThickness / 2 + 0.02);
      this.worldGroup.add(trim);
    }
    const header = new THREE.Mesh(new THREE.BoxGeometry(W, wallTop - H, t.prosceniumThickness), wallMat);
    header.position.set(0, H + (wallTop - H) / 2, 0);
    header.castShadow = true;
    this.worldGroup.add(header);
    const headTrim = new THREE.Mesh(new THREE.BoxGeometry(W + 0.36, 0.22, 0.18), goldMat);
    headTrim.position.set(0, H + 0.05, t.prosceniumThickness / 2 + 0.02);
    this.worldGroup.add(headTrim);

    // 栅顶网格（LineSegments）+ 承重梁
    const gridY = t.gridHeight;
    const gridPts: number[] = [];
    for (let x = -stageW / 2; x <= stageW / 2 + 1e-6; x += 1) {
      gridPts.push(x, gridY, -stageDepth, x, gridY, 0);
    }
    for (let z = -stageDepth; z <= 0 + 1e-6; z += 1) {
      gridPts.push(-stageW / 2, gridY, z, stageW / 2, gridY, z);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    const gridLines = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0x46506a, transparent: true, opacity: 0.55 }));
    this.worldGroup.add(gridLines);
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x39414f, metalness: 0.6, roughness: 0.5 });
    for (const z of [-12, -8, -4, -1]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(stageW, 0.28, 0.22), beamMat);
      beam.position.set(0, gridY - 0.18, z);
      beam.castShadow = true;
      this.worldGroup.add(beam);
    }

    // 灯杆（胶囊碰撞体 → 圆柱可视化 + 灯头）
    for (const bar of t.lightBars) this.buildLightBar(bar);

    // 包厢建筑 + 栏杆 + 标签
    for (const box of t.boxes) this.buildBoxVenue(box);

    // 布景/结构碰撞体可视化（台口墙与栏杆已单独建）
    for (const sc of t.scenery) {
      if (sc.id.startsWith('st-prosc')) continue;
      if (sc.category === 'railing') { this.buildRailing(sc); continue; }
      this.buildSceneryBox(sc);
    }

    // 剧场名标签
    const nameLabel = makeTextSprite(t.name, { color: '#ffd9a0', bg: 'rgba(20,24,34,0.72)', scale: 0.0075 });
    nameLabel.position.set(0, wallTop + 0.9, 0.2);
    this.worldGroup.add(nameLabel);
  }

  private buildLightBar(bar: Project['theater']['lightBars'][number]): void {
    const a = new THREE.Vector3(...bar.a);
    const b = new THREE.Vector3(...bar.b);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const mat = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, metalness: 0.75, roughness: 0.38, emissive: 0x000000 });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(bar.radius, bar.radius, len, 14), mat);
    cyl.position.copy(mid);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    cyl.castShadow = true;
    this.worldGroup.add(cyl);
    this.barViews.push({ id: bar.id, mat });

    // 灯头（沿杆均匀布置）
    const fixtureMat = new THREE.MeshStandardMaterial({ color: 0x15181f, metalness: 0.6, roughness: 0.5 });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffb45e, emissiveIntensity: 0.9, roughness: 0.4 });
    const count = Math.max(3, Math.floor(len / 1.6));
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const p = a.clone().lerp(b, u);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 10), fixtureMat);
      head.position.copy(p).add(new THREE.Vector3(0, -bar.radius - 0.12, 0));
      head.castShadow = true;
      this.worldGroup.add(head);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.09, 12), lensMat);
      lens.position.copy(head.position).add(new THREE.Vector3(0, -0.12, 0));
      lens.rotation.x = Math.PI / 2;
      this.worldGroup.add(lens);
    }
    const label = makeTextSprite(bar.name, { color: '#bcd0ff', bg: 'rgba(16,20,30,0.6)', scale: 0.0042 });
    label.position.copy(mid).add(new THREE.Vector3(0, 0.42, 0));
    this.worldGroup.add(label);
  }

  private buildBoxVenue(box: Project['theater']['boxes'][number]): void {
    const min = new THREE.Vector3(...box.min);
    const max = new THREE.Vector3(...box.max);
    const size = max.clone().sub(min);
    const center = min.clone().add(max).multiplyScalar(0.5);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x4a2f3a, roughness: 0.85 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(size.x, 0.25, size.z), floorMat);
    slab.position.set(center.x, box.floorY - 0.125, center.z);
    slab.receiveShadow = true;
    this.worldGroup.add(slab);
    // 外墙（靠剧场外侧 X 面 + 后 Z 面）
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a2230, roughness: 0.9 });
    const outerX = box.min[0] > 0 ? max.x : min.x;
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, size.y - 0.2, size.z), wallMat);
    sideWall.position.set(outerX, (box.min[1] + box.max[1]) / 2, center.z);
    this.worldGroup.add(sideWall);
    const backZ = max.z;
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y - 0.2, 0.2), wallMat);
    backWall.position.set(center.x, (box.min[1] + box.max[1]) / 2, backZ);
    this.worldGroup.add(backWall);
    const label = makeTextSprite(box.name, { color: '#ffd9a0', bg: 'rgba(40,20,28,0.75)', scale: 0.005 });
    label.position.set(center.x, box.max[1] + 0.35, center.z);
    this.worldGroup.add(label);
  }

  private buildRailing(sc: Project['theater']['scenery'][number]): void {
    const min = new THREE.Vector3(...sc.min);
    const max = new THREE.Vector3(...sc.max);
    const mat = new THREE.MeshStandardMaterial({ color: 0xb8923f, metalness: 0.7, roughness: 0.4 });
    // 顶扶手（用碰撞 AABB 的尺寸）
    const top = new THREE.Mesh(new THREE.BoxGeometry(max.x - min.x, 0.08, max.z - min.z), mat);
    top.position.set((min.x + max.x) / 2, max.y - 0.04, (min.z + max.z) / 2);
    this.worldGroup.add(top);
    // 立柱（沿长轴）
    const alongX = max.x - min.x >= max.z - min.z;
    const len = alongX ? max.x - min.x : max.z - min.z;
    const posts = Math.max(2, Math.round(len / 0.8));
    for (let i = 0; i <= posts; i++) {
      const u = i / posts;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, max.y - min.y, 8), mat);
      if (alongX) p.position.set(min.x + (max.x - min.x) * u, (min.y + max.y) / 2, (min.z + max.z) / 2);
      else p.position.set((min.x + max.x) / 2, (min.y + max.y) / 2, min.z + (max.z - min.z) * u);
      this.worldGroup.add(p);
    }
    this.addEdgeOutline(sc, 0x8a93a6, 0.5);
  }

  private buildSceneryBox(sc: Project['theater']['scenery'][number]): void {
    const min = new THREE.Vector3(...sc.min);
    const max = new THREE.Vector3(...sc.max);
    const size = max.clone().sub(min);
    const center = min.clone().add(max).multiplyScalar(0.5);
    let color = 0x8a7a5c;
    if (sc.id.includes('tower')) color = 0x7d8290;
    if (sc.id.includes('wall')) color = 0x4f7a52;
    if (sc.id.includes('arch')) color = 0xc9b18a;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(size.x, size.y, size.z),
      new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05 }),
    );
    mesh.position.copy(center);
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.worldGroup.add(mesh);
    this.addEdgeOutline(sc, 0xd8c9a3, 0.8);
    const label = makeTextSprite(sc.name, { color: '#e8e2d0', bg: 'rgba(20,22,28,0.6)', scale: 0.004 });
    label.position.set(center.x, max.y + 0.3, center.z);
    this.worldGroup.add(label);
  }

  private addEdgeOutline(sc: Project['theater']['scenery'][number], color: number, opacity: number): void {
    const min = new THREE.Vector3(...sc.min);
    const max = new THREE.Vector3(...sc.max);
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z));
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const line = new THREE.LineSegments(geo, mat);
    line.position.copy(min.clone().add(max).multiplyScalar(0.5));
    this.worldGroup.add(line);
    this.edgeViews.push({ id: sc.id, line, mat });
  }

  /* ---------------- 吊点/绞车 ---------------- */
  private buildRigPoints(): void {
    for (const pt of this.project.points) {
      const p = new THREE.Vector3(...pt.pos);
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.42, 0.34),
        new THREE.MeshStandardMaterial({ color: 0xd8a23a, metalness: 0.7, roughness: 0.35 }),
      );
      block.position.copy(p);
      block.castShadow = true;
      this.rigGroup.add(block);
      const shackle = new THREE.Mesh(
        new THREE.TorusGeometry(0.09, 0.025, 8, 16),
        new THREE.MeshStandardMaterial({ color: 0xc8ccd6, metalness: 0.9, roughness: 0.25 }),
      );
      shackle.position.copy(p).add(new THREE.Vector3(0, -0.28, 0));
      this.rigGroup.add(shackle);
      const label = makeTextSprite(`${pt.name}  ${pt.ratedLoadKg}kg`, { color: '#ffd98a', bg: 'rgba(30,24,10,0.72)', scale: 0.0042 });
      label.position.copy(p).add(new THREE.Vector3(0, 0.55, 0));
      this.rigGroup.add(label);
    }
  }

  /* ---------------- 座位 ---------------- */
  private buildSeats(): void {
    this.seats = buildSeats(this.project);
    const cushionGeo = new THREE.BoxGeometry(0.52, 0.12, 0.5);
    const backGeo = new THREE.BoxGeometry(0.52, 0.62, 0.1);
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x8c3342, roughness: 0.8 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x742836, roughness: 0.85 });
    const cushions = new THREE.InstancedMesh(cushionGeo, seatMat, this.seats.length);
    const backs = new THREE.InstancedMesh(backGeo, backMat, this.seats.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    // 池座靠背朝向 +Z（人面向 -Z 舞台）；包厢座朝向舞台，简单统一朝向 -Z 偏内
    this.seats.forEach((s, i) => {
      const c = s.cushion;
      m.compose(new THREE.Vector3(c[0], c[1], c[2]), q.identity(), new THREE.Vector3(1, 1, 1));
      cushions.setMatrixAt(i, m);
      const backPos: Vec3 = [c[0], c[1] + 0.34, c[2] + 0.22];
      m.compose(new THREE.Vector3(...backPos), q.identity(), new THREE.Vector3(1, 1, 1));
      backs.setMatrixAt(i, m);
    });
    cushions.instanceMatrix.needsUpdate = true;
    backs.instanceMatrix.needsUpdate = true;
    cushions.castShadow = true; cushions.receiveShadow = true;
    backs.castShadow = true;
    this.seatGroup.add(cushions, backs);
    this.seatCushionMesh = cushions;
  }

  /** 高亮某个座位（Audience 页调用） */
  highlightSeat(seatId: string | null): void {
    if (!this.seatCushionMesh) return;
    const base = new THREE.Color(0x8c3342);
    const hi = new THREE.Color(0xffc24b);
    for (let i = 0; i < this.seats.length; i++) {
      this.seatCushionMesh.setColorAt(i, seatId && this.seats[i].id === seatId ? hi : base);
    }
    if (this.seatCushionMesh.instanceColor) this.seatCushionMesh.instanceColor.needsUpdate = true;
  }

  /* ---------------- 演员人偶 ---------------- */
  private buildActors(): void {
    for (const actor of this.project.show.actors) {
      const g = new THREE.Group();
      const costume = new THREE.MeshStandardMaterial({ color: new THREE.Color(actor.color), roughness: 0.65 });
      const skin = new THREE.MeshStandardMaterial({ color: 0xe8b894, roughness: 0.7 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x222630, roughness: 0.8 });
      const metal = new THREE.MeshStandardMaterial({ color: 0xd7dbe6, metalness: 0.9, roughness: 0.25 });

      const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.18, 4, 10), dark);
      pelvis.position.y = 0.02; pelvis.castShadow = true; g.add(pelvis);
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.5, 6, 12), costume);
      torso.position.y = 0.55; torso.castShadow = true; g.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 18, 14), skin);
      head.position.y = 1.12; head.castShadow = true; g.add(head);
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), dark);
      hair.position.y = 1.16; g.add(hair);
      // 手臂（飞行姿态：略张开上举）
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.5, 4, 8), costume);
        arm.position.set(side * 0.27, 0.78, 0);
        arm.rotation.z = side * -0.55;
        arm.castShadow = true; g.add(arm);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), skin);
        hand.position.set(side * 0.42, 1.02, 0); g.add(hand);
        // 腿（微屈）
        const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.62, 4, 10), dark);
        leg.position.set(side * 0.11, -0.42, 0);
        leg.rotation.x = 0.12;
        leg.castShadow = true; g.add(leg);
        const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.28), dark);
        shoe.position.set(side * 0.11, -0.78, 0.05); g.add(shoe);
      }
      // 安全带 D 环（精确位于核心解算使用的局部系挂点）
      for (const att of actor.attachments) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 8, 14), metal);
        ring.position.set(...att.local);
        ring.rotation.y = Math.PI / 2;
        g.add(ring);
      }
      const nameTag = makeTextSprite(actor.name, { color: actor.color, bg: 'rgba(10,12,18,0.7)', scale: 0.005 });
      nameTag.position.set(0, 1.62, 0);
      g.add(nameTag);
      this.actorGroup.add(g);
      this.actorViews.push({ actorId: actor.id, group: g });
    }
  }

  /* ---------------- 绳索 ---------------- */
  private buildRopes(): void {
    const ropeGeo = new THREE.CylinderGeometry(1, 1, 1, 7, 1, true);
    for (const rope of this.project.show.ropes) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x23272f, metalness: 0.55, roughness: 0.45 });
      const mesh = new THREE.Mesh(ropeGeo, mat);
      mesh.castShadow = true;
      mesh.userData.ropeId = rope.id;
      this.ropeGroup.add(mesh);
      this.ropeViews.push({ ropeId: rope.id, mesh, mat });
    }
  }

  /* ---------------- 轨迹与关键帧标记 ---------------- */
  private rebuildTracks(): void {
    this.clearGroup(this.trackGroup);
    this.clearGroup(this.markerGroup);
    this.markers = [];
    for (const actor of this.project.show.actors) {
      const traj = getTrajectory(this.project, actor.id);
      const pts: THREE.Vector3[] = [];
      const steps = 260;
      for (let i = 0; i <= steps; i++) {
        const t = traj.startT + ((traj.endT - traj.startT) * i) / steps;
        pts.push(new THREE.Vector3(...traj.sample(t).root));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const isSelected = actor.id === this.selectedActorId;
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: new THREE.Color(actor.color), transparent: true, opacity: isSelected ? 0.95 : 0.3,
      }));
      this.trackGroup.add(line);

      if (isSelected) {
        const track = this.project.show.tracks.find((tr) => tr.actorId === actor.id);
        track?.keyframes.forEach((kf, index) => {
          const selected = index === this.selectedKeyframeIndex;
          const m = new THREE.Mesh(
            new THREE.SphereGeometry(selected ? 0.13 : 0.09, 16, 12),
            new THREE.MeshStandardMaterial({ color: new THREE.Color(actor.color), emissive: new THREE.Color(actor.color), emissiveIntensity: selected ? 1.1 : 0.5 }),
          );
          m.position.set(...kf.pos);
          m.userData = { actorId: actor.id, index };
          this.markerGroup.add(m);
          this.markers.push({ mesh: m, actorId: actor.id, index });
          const tag = makeTextSprite(kf.label ?? `K${index + 1}`, { color: '#ffffff', bg: 'rgba(10,12,18,0.66)', scale: selected ? 0.0042 : 0.0036 });
          tag.position.set(kf.pos[0], kf.pos[1] + (selected ? 0.34 : 0.28), kf.pos[2]);
          this.markerGroup.add(tag);
        });
      }
    }
  }

  setSelectedActor(actorId: string | null): void {
    this.selectedActorId = actorId;
    this.selectedKeyframeIndex = null;
    this.rebuildTracks();
  }

  setSelectedKeyframe(index: number | null): void {
    this.selectedKeyframeIndex = index;
    this.rebuildTracks();
  }

  /** 拖拽关键帧后刷新轨迹线与标记位置 */
  refreshTrackOverlay(actorId: string): void {
    if (this.selectedActorId !== actorId) return;
    this.rebuildTracks();
  }

  /* ---------------- 覆盖层 ---------------- */
  setSwingOverlay(points: Vec3[] | null, color = 0xffb020): void {
    if (this.swingLine) {
      this.overlayGroup.remove(this.swingLine);
      this.swingLine.geometry.dispose();
      (this.swingLine.material as THREE.Material).dispose();
      this.swingLine = null;
    }
    if (!points || points.length < 2) return;
    const geo = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p)));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 }));
    this.swingLine = line;
    this.overlayGroup.add(line);
  }

  setVisibilityOverlay(result: SeatVisibilityResult | null): void {
    if (this.visLines) {
      this.overlayGroup.remove(this.visLines);
      this.visLines.geometry.dispose();
      (this.visLines.material as THREE.Material).dispose();
      this.visLines = null;
    }
    for (const rv of this.ropeViews) rv.mat.transparent = false;
    if (!result) {
      for (const rv of this.ropeViews) { rv.mat.opacity = 1; rv.mat.transparent = false; }
      return;
    }
    for (const rv of this.ropeViews) { rv.mat.transparent = true; rv.mat.opacity = 0.16; }
    const positions: number[] = [];
    const colors: number[] = [];
    const green = new THREE.Color(0x35d07f);
    const red = new THREE.Color(0xff5d5d);
    for (const rv of this.ropeViews) {
      const vis = result.ropes.find((r) => r.ropeId === rv.ropeId);
      if (!vis) continue;
      const pts = vis.samples.map((s) => s.point);
      for (let i = 0; i < pts.length - 1; i++) {
        const c0 = vis.samples[i].visible ? green : red;
        const c1 = vis.samples[i + 1].visible ? green : red;
        positions.push(...pts[i], ...pts[i + 1]);
        colors.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.visLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }));
    this.overlayGroup.add(this.visLines);
  }

  /** 相机切到座位视点 */
  focusSeat(seat: SeatInfo, lookAt?: Vec3): void {
    this.camera.position.set(...seat.eye);
    const target = lookAt ?? [0, 5.2, -3];
    this.controls.target.set(...target);
    this.controls.update();
    this.highlightSeat(seat.id);
  }

  resetCamera(): void {
    this.camera.position.set(...DEFAULT_CAM);
    this.controls.target.set(...DEFAULT_TARGET);
    this.controls.update();
    this.highlightSeat(null);
  }

  /** 自由机位（剧场页预览等） */
  setCamera(pos: Vec3, target: Vec3): void {
    this.camera.position.set(...pos);
    this.controls.target.set(...target);
    this.controls.update();
  }

  /* ---------------- 每帧更新 ---------------- */
  setTime(t: number): void {
    this.time = t;
    const states = solveShowAt(this.project, t);

    // 演员位姿
    for (const av of this.actorViews) {
      const st = states.find((s) => s.rope.actorId === av.actorId);
      if (!st) continue;
      av.group.position.set(...st.pose.root);
      av.group.quaternion.set(st.pose.quat[0], st.pose.quat[1], st.pose.quat[2], st.pose.quat[3]);
    }
    // 绳索
    const up = new THREE.Vector3(0, 1, 0);
    const dirV = new THREE.Vector3();
    for (const rv of this.ropeViews) {
      const st = states.find((s) => s.rope.id === rv.ropeId);
      if (!st) continue;
      const a = new THREE.Vector3(...st.anchor);
      const p = new THREE.Vector3(...st.attach);
      dirV.subVectors(p, a);
      const len = dirV.length();
      rv.mesh.position.copy(a).add(p).multiplyScalar(0.5);
      rv.mesh.scale.set(st.rope.radius, Math.max(len, 1e-6), st.rope.radius);
      rv.mesh.quaternion.setFromUnitVectors(up, dirV.normalize());
    }

    // 实时间距校核 + 障碍高亮
    this.lastCheck = checkAtTime(this.project, t);
    this.updateClearanceHighlights();
    this.updateClearanceLines();
  }

  private updateClearanceHighlights(): void {
    const worst = new Map<string, PairClearance['status']>();
    for (const p of this.lastCheck) {
      const cur = worst.get(p.colliderId);
      const rank = { safe: 0, warning: 1, collision: 2 } as const;
      if (!cur || rank[p.status] > rank[cur]) worst.set(p.colliderId, p.status);
    }
    for (const bv of this.barViews) {
      const st = worst.get(bv.id) ?? 'safe';
      if (st === 'collision') { bv.mat.emissive.setHex(0xff2222); bv.mat.emissiveIntensity = 0.9; }
      else if (st === 'warning') { bv.mat.emissive.setHex(0xff9a1f); bv.mat.emissiveIntensity = 0.55; }
      else { bv.mat.emissive.setHex(0x000000); bv.mat.emissiveIntensity = 1; }
    }
    for (const ev of this.edgeViews) {
      const st = worst.get(ev.id) ?? 'safe';
      if (st === 'collision') { ev.mat.color.setHex(0xff3b30); ev.mat.opacity = 1; }
      else if (st === 'warning') { ev.mat.color.setHex(0xffa726); ev.mat.opacity = 0.95; }
      else { ev.mat.color.setHex(0xd8c9a3); ev.mat.opacity = 0.8; }
    }
  }

  private updateClearanceLines(): void {
    if (this.clearLines) {
      this.overlayGroup.remove(this.clearLines);
      this.clearLines.geometry.dispose();
      (this.clearLines.material as THREE.Material).dispose();
      this.clearLines = null;
    }
    const positions: number[] = [];
    const colors: number[] = [];
    const amber = new THREE.Color(0xffb020);
    const red = new THREE.Color(0xff3b30);
    for (const p of this.lastCheck) {
      if (p.status === 'safe') continue;
      positions.push(...p.ropeClosest, ...p.obstacleClosest);
      const c = p.status === 'collision' ? red : amber;
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    if (!positions.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.clearLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: true }));
    this.overlayGroup.add(this.clearLines);
  }

  /* ---------------- 指针交互 ---------------- */
  private setPointerFromEvent(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickMarker(): MarkerView | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.markers.map((m) => m.mesh), false);
    if (!hits.length) return null;
    const obj = hits[0].object;
    return this.markers.find((m) => m.mesh === obj) ?? null;
  }

  private pickSeat(): SeatInfo | null {
    if (!this.seatCushionMesh) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.seatCushionMesh, false);
    if (!hits.length || hits[0].instanceId === undefined) return null;
    return this.seats[hits[0].instanceId] ?? null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.setPointerFromEvent(e);
    this.downPos = { x: e.clientX, y: e.clientY };
    this.pointerDown = true;
    const marker = this.pickMarker();
    if (marker) {
      this.dragMarker = marker;
      this.controls.enabled = false;
      this.cb.onKeyframeSelect?.(marker.actorId, marker.index);
      // 拖拽平面：过标记点的水平面
      this.dragPlane.set(new THREE.Vector3(0, 1, 0), -marker.mesh.position.y);
      try { this.renderer.domElement.setPointerCapture(e.pointerId); } catch { /* noop */ }
      e.preventDefault();
      e.stopImmediatePropagation(); // 阻止 OrbitControls 处理本次按下
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    this.setPointerFromEvent(e);
    if (this.dragMarker) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.dragPlane, hit)) {
        const y = this.dragMarker.mesh.position.y; // Y 由面板数值编辑，拖拽只改 XZ
        this.dragMarker.mesh.position.set(hit.x, y, hit.z); // 标记球即时跟随
        this.cb.onKeyframeDrag?.(this.dragMarker.actorId, this.dragMarker.index, [hit.x, y, hit.z]);
      }
      return;
    }
    // 悬停光标
    const marker = this.pickMarker();
    const seat = marker ? null : this.pickSeat();
    this.renderer.domElement.style.cursor = marker ? 'grab' : seat ? 'pointer' : 'default';
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.dragMarker) {
      const dm = this.dragMarker;
      this.dragMarker = null;
      this.controls.enabled = true;
      try { this.renderer.domElement.releasePointerCapture(e.pointerId); } catch { /* noop */ }
      this.cb.onKeyframeDragEnd?.(dm.actorId, dm.index);
      return;
    }
    if (!this.pointerDown) return;
    this.pointerDown = false;
    const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (moved > 6) return; // 视为拖拽相机
    this.setPointerFromEvent(e);
    const seat = this.pickSeat();
    if (seat) this.cb.onSeatPick?.(seat);
  };

  /* ---------------- 循环/尺寸/销毁 ---------------- */
  private onResize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObs.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.controls.dispose();
    disposeObject(this.scene);
    this.renderer.dispose();
    if (el.parentElement === this.container) this.container.removeChild(el);
  }
}
