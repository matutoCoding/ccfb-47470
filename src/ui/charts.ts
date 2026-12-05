/** 轻量 Canvas 折线图（DPR 适配、多序列、坐标网格、可选游标）。 */

export interface ChartSeries {
  label: string;
  color: string;
  points: Array<[number, number]>;
  /** 虚线 */
  dash?: boolean;
  /** 填充到 0 */
  fill?: boolean;
}

export interface ChartOptions {
  height?: number;
  yMin?: number;
  yMax?: number;
  yLabel?: string;
  xLabel?: string;
  /** 阈值线（水平） */
  thresholds?: Array<{ value: number; color: string; label?: string }>;
  /** 时间游标 x 值 */
  cursorX?: number | null;
  cursorColor?: string;
  /** 图例 */
  legend?: boolean;
  /** 数值格式化 */
  formatY?: (v: number) => string;
}

export function drawLineChart(canvas: HTMLCanvasElement, series: ChartSeries[], opts: ChartOptions = {}): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const cssH = opts.height ?? 180;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = 52, padR = 14, padT = opts.legend ? 26 : 12, padB = 26;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;

  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const s of series) for (const [x, y] of s.points) {
    if (x < xMin) xMin = x; if (x > xMax) xMax = x;
    if (y < yMin) yMin = y; if (y > yMax) yMax = y;
  }
  if (!Number.isFinite(xMin)) { xMin = 0; xMax = 1; yMin = 0; yMax = 1; }
  if (opts.yMin !== undefined) yMin = opts.yMin;
  if (opts.yMax !== undefined) yMax = opts.yMax;
  if (yMax - yMin < 1e-9) { yMin -= 0.5; yMax += 0.5; }
  const xPad = (xMax - xMin) * 0.02 || 0.1;
  xMin -= xPad; xMax += xPad;

  const X = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const Y = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;
  const fmtY = opts.formatY ?? ((v: number) => v.toFixed(1));

  // 网格 + Y 刻度（5 条）
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const yv = yMin + ((yMax - yMin) * i) / ticks;
    const py = Y(yv);
    ctx.strokeStyle = 'rgba(120,130,150,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + plotW, py); ctx.stroke();
    ctx.fillStyle = '#8a93a6';
    ctx.fillText(fmtY(yv), padL - 6, py);
  }
  // X 刻度（时间）
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let i = 0; i <= 4; i++) {
    const xv = xMin + ((xMax - xMin) * i) / 4;
    const px = X(xv);
    ctx.fillStyle = '#8a93a6';
    ctx.fillText(`${xv.toFixed(0)}s`, px, padT + plotH + 7);
  }

  // 阈值线
  for (const th of opts.thresholds ?? []) {
    if (th.value < yMin || th.value > yMax) continue;
    const py = Y(th.value);
    ctx.strokeStyle = th.color; ctx.lineWidth = 1.4; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + plotW, py); ctx.stroke();
    ctx.setLineDash([]);
    if (th.label) {
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillStyle = th.color; ctx.font = '10px system-ui';
      ctx.fillText(th.label, padL + 6, py - 2);
    }
  }

  // 序列
  for (const s of series) {
    if (s.points.length < 2) continue;
    if (s.fill) {
      ctx.beginPath();
      ctx.moveTo(X(s.points[0][0]), Y(0));
      for (const [x, y] of s.points) ctx.lineTo(X(x), Y(y));
      ctx.lineTo(X(s.points[s.points.length - 1][0]), Y(0));
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, s.color + '33');
      grad.addColorStop(1, s.color + '05');
      ctx.fillStyle = grad; ctx.fill();
    }
    ctx.beginPath();
    s.points.forEach(([x, y], i) => { const px = X(x), py = Y(y); i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); });
    ctx.strokeStyle = s.color; ctx.lineWidth = 1.8;
    ctx.setLineDash(s.dash ? [5, 4] : []);
    ctx.lineJoin = 'round'; ctx.stroke();
    ctx.setLineDash([]);
  }

  // 游标
  if (opts.cursorX !== null && opts.cursorX !== undefined && opts.cursorX >= xMin && opts.cursorX <= xMax) {
    const px = X(opts.cursorX);
    ctx.strokeStyle = opts.cursorColor ?? '#2f6fed'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, padT + plotH); ctx.stroke();
  }

  // 图例
  if (opts.legend && series.length) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '11px system-ui';
    let lx = padL;
    for (const s of series) {
      ctx.strokeStyle = s.color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(lx, 12); ctx.lineTo(lx + 16, 12); ctx.stroke();
      ctx.fillStyle = '#c7cede';
      ctx.fillText(s.label, lx + 21, 12);
      lx += ctx.measureText(s.label).width + 44;
    }
  }
}

/** 迷你火花线（无坐标轴） */
export function drawSparkline(canvas: HTMLCanvasElement, values: number[], color: string, min?: number, max?: number): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 120;
  const h = canvas.clientHeight || 32;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (values.length < 2) return;
  let lo = min ?? Math.min(...values);
  let hi = max ?? Math.max(...values);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const X = (i: number) => (i / (values.length - 1)) * w;
  const Y = (v: number) => h - 2 - ((v - lo) / (hi - lo)) * (h - 4);
  ctx.beginPath();
  values.forEach((v, i) => (i === 0 ? ctx.moveTo(X(i), Y(v)) : ctx.lineTo(X(i), Y(v))));
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
}
