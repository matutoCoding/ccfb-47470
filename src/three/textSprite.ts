import * as THREE from 'three';

/** 用 Canvas 生成文字标签精灵（始终面向相机） */
export function makeTextSprite(text: string, opts: { color?: string; bg?: string; fontSize?: number; scale?: number } = {}): THREE.Sprite {
  const fontSize = opts.fontSize ?? 42;
  const pad = 14;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = fontSize + pad * 2;
  canvas.width = w;
  canvas.height = h;
  const c2 = canvas.getContext('2d')!;
  c2.font = font;
  if (opts.bg) {
    c2.fillStyle = opts.bg;
    roundRect(c2, 2, 2, w - 4, h - 4, 10);
    c2.fill();
  }
  c2.fillStyle = opts.color ?? '#e8edf7';
  c2.textAlign = 'center';
  c2.textBaseline = 'middle';
  c2.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
  const sprite = new THREE.Sprite(mat);
  const scale = opts.scale ?? 0.006; // 像素→米的粗略比例
  sprite.scale.set(w * scale, h * scale, 1);
  return sprite;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 释放对象树中的几何体/材质/纹理 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}

function disposeMaterial(m: THREE.Material): void {
  const anyMat = m as unknown as Record<string, unknown>;
  for (const key of ['map', 'emissiveMap', 'alphaMap']) {
    const tex = anyMat[key] as THREE.Texture | undefined;
    if (tex && typeof tex.dispose === 'function') tex.dispose();
  }
  m.dispose();
}
