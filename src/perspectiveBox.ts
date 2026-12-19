import type { BoxCagePoints, BoxViewSide, NormPoint } from './types';

export interface Pt {
  x: number;
  y: number;
}

/**
 * Computes the 2D Convex Hull (counter-clockwise) of a point set using Andrew's Monotone Chain.
 */
export function computeConvexHull(points: Pt[]): Pt[] {
  if (points.length <= 3) return [...points];
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));

  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Pt[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Pt[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Rasterizes a convex polygon (in pixel coordinates) into a binary mask Uint8Array (setting inside = 1).
 */
export function fillPolygonMask(mask: Uint8Array, w: number, h: number, poly: Pt[]): void {
  if (poly.length < 3) return;
  let minY = h - 1;
  let maxY = 0;
  for (const p of poly) {
    if (p.y < minY) minY = Math.max(0, Math.floor(p.y));
    if (p.y > maxY) maxY = Math.min(h - 1, Math.ceil(p.y));
  }

  const intersections: number[] = [];
  for (let y = minY; y <= maxY; y++) {
    intersections.length = 0;
    const fy = y + 0.5;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if ((a.y <= fy && b.y > fy) || (b.y <= fy && a.y > fy)) {
        const t = (fy - a.y) / (b.y - a.y);
        intersections.push(a.x + t * (b.x - a.x));
      }
    }
    if (intersections.length < 2) continue;
    intersections.sort((a, b) => a - b);
    const row = y * w;
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(0, Math.floor(intersections[k]));
      const x1 = Math.min(w - 1, Math.ceil(intersections[k + 1]));
      for (let x = x0; x <= x1; x++) {
        mask[row + x] = 1;
      }
    }
  }
}

/**
 * Automatically detects the 7 perspective corners of a 3/4 photographed product box
 * (such as a milk carton, cereal box, perfume box, etc.) using the Convex Hull of non-background pixels.
 */
export function detectBoxCageFromCanvas(
  rawCanvas: HTMLCanvasElement,
  viewSide: BoxViewSide,
  tolerance = 22
): BoxCagePoints {
  const w = rawCanvas.width;
  const h = rawCanvas.height;
  const ctx = rawCanvas.getContext('2d', { willReadFrequently: true })!;
  const data = ctx.getImageData(0, 0, w, h).data;

  // Sample median corner background color
  const corners = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  const rs = corners.map(([x, y]) => data[(y * w + x) * 4]).sort((a, b) => a - b);
  const gs = corners.map(([x, y]) => data[(y * w + x) * 4 + 1]).sort((a, b) => a - b);
  const bs = corners.map(([x, y]) => data[(y * w + x) * 4 + 2]).sort((a, b) => a - b);
  const bgR = rs[1];
  const bgG = gs[1];
  const bgB = bs[1];
  const tolSq = tolerance * tolerance * 3;

  // Collect boundary foreground points (downsampled step for speed)
  const step = Math.max(1, Math.floor(Math.max(w, h) / 220));
  const fgPts: Pt[] = [];

  for (let y = 0; y < h; y += step) {
    let firstX = -1;
    let lastX = -1;
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      if (a < 80) continue;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      if (dr * dr + dg * dg + db * db > tolSq) {
        if (firstX < 0) firstX = x;
        lastX = x;
      }
    }
    if (firstX >= 0) {
      fgPts.push({ x: firstX, y });
      if (lastX !== firstX) fgPts.push({ x: lastX, y });
    }
  }

  if (fgPts.length < 10) {
    return defaultBoxCage(viewSide);
  }

  const hull = computeConvexHull(fgPts);
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (const p of hull) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);

  // Pick extremal hull vertices along the 6 hexagonal directions of a 3/4 box silhouette:
  // Topmost (back), Bottommost (cb), Leftmost-Upper (tl), Leftmost-Lower (bl),
  // Rightmost-Upper (tr), Rightmost-Lower (br)
  const pickBest = (score: (p: Pt) => number): Pt => {
    let best = hull[0];
    let bestScore = -Infinity;
    for (const p of hull) {
      const s = score(p);
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    return best;
  };

  // Normalize inside bbox so scoring is aspect-ratio invariant
  const nx = (p: Pt) => (p.x - minX) / bw;
  const ny = (p: Pt) => (p.y - minY) / bh;

  const back = pickBest((p) => -ny(p) * 1.4 - Math.abs(nx(p) - (viewSide === 'right' ? 0.35 : 0.65)) * 0.25);
  const cb = pickBest((p) => ny(p) * 1.4 - Math.abs(nx(p) - (viewSide === 'right' ? 0.7 : 0.3)) * 0.2);

  // Left & right vertical edges: strictly outer 5% of bbox so corners snap cleanly without sliding along slanted top/bottom edges
  const leftEdge = hull.filter((p) => nx(p) <= 0.05);
  const rightEdge = hull.filter((p) => nx(p) >= 0.95);

  const tl =
    leftEdge.length > 0
      ? leftEdge.reduce((a, b) => (a.y < b.y ? a : b))
      : pickBest((p) => -nx(p) * 1.3 - ny(p) * 0.5);

  const bl =
    leftEdge.length > 0
      ? leftEdge.reduce((a, b) => (a.y > b.y ? a : b))
      : pickBest((p) => -nx(p) * 1.3 + ny(p) * 0.5);

  const tr =
    rightEdge.length > 0
      ? rightEdge.reduce((a, b) => (a.y < b.y ? a : b))
      : pickBest((p) => nx(p) * 1.3 - ny(p) * 0.5);

  const br =
    rightEdge.length > 0
      ? rightEdge.reduce((a, b) => (a.y > b.y ? a : b))
      : pickBest((p) => nx(p) * 1.3 + ny(p) * 0.5);

  // Parallelogram rule for the interior front-top corner:
  // In a 3/4 perspective box, the top face is a near-parallelogram: ct ≈ tl + tr - back
  let ctX = tl.x + tr.x - back.x;
  let ctY = tl.y + tr.y - back.y;

  // Blend ctX slightly toward cb.x because the front vertical spine is nearly vertical
  ctX = ctX * 0.45 + cb.x * 0.55;
  // Ensure ct stays cleanly inside the box vertically
  ctY = Math.max(Math.min(tl.y, tr.y) + bh * 0.02, Math.min(Math.max(tl.y, tr.y) + bh * 0.12, ctY));

  const toNorm = (p: Pt): NormPoint => ({
    x: Math.max(0.005, Math.min(0.995, p.x / w)),
    y: Math.max(0.005, Math.min(0.995, p.y / h)),
  });

  // Sanity guard: if image is flat/rectangular (no clear 3/4 hexagon), fall back gracefully
  const topDepth = Math.abs(ctY - back.y) / bh;
  const sideRatio =
    viewSide === 'right' ? (tr.x - ctX) / bw : (ctX - tl.x) / bw;

  if (topDepth < 0.03 || sideRatio < 0.06 || sideRatio > 0.75) {
    return defaultBoxCage(viewSide, {
      minX: minX / w,
      maxX: maxX / w,
      minY: minY / h,
      maxY: maxY / h,
    });
  }

  return {
    back: toNorm(back),
    tl: toNorm(tl),
    tr: toNorm(tr),
    ct: toNorm({ x: ctX, y: ctY }),
    bl: toNorm(bl),
    cb: toNorm(cb),
    br: toNorm(br),
  };
}

export function defaultBoxCage(
  viewSide: BoxViewSide,
  bounds = { minX: 0.08, maxX: 0.92, minY: 0.06, maxY: 0.94 }
): BoxCagePoints {
  const bw = bounds.maxX - bounds.minX;
  const bh = bounds.maxY - bounds.minY;
  const x = (t: number) => bounds.minX + bw * t;
  const y = (t: number) => bounds.minY + bh * t;

  if (viewSide === 'right') {
    return {
      back: { x: x(0.32), y: y(0.0) },
      tl: { x: x(0.0), y: y(0.07) },
      tr: { x: x(1.0), y: y(0.05) },
      ct: { x: x(0.73), y: y(0.13) },
      bl: { x: x(0.0), y: y(0.89) },
      cb: { x: x(0.73), y: y(1.0) },
      br: { x: x(1.0), y: y(0.88) },
    };
  }
  return {
    back: { x: x(0.68), y: y(0.0) },
    tl: { x: x(0.0), y: y(0.05) },
    tr: { x: x(1.0), y: y(0.07) },
    ct: { x: x(0.27), y: y(0.13) },
    bl: { x: x(0.0), y: y(0.88) },
    cb: { x: x(0.27), y: y(1.0) },
    br: { x: x(1.0), y: y(0.89) },
  };
}

/**
 * Estimates relative 3D box proportions (width, height, depth ratios) directly from the 7 cage points.
 */
export function estimateBoxProportions(
  cage: BoxCagePoints,
  imgW: number,
  imgH: number,
  viewSide: BoxViewSide
): { widthRatio: number; heightRatio: number; depthRatio: number } {
  const dist = (a: NormPoint, b: NormPoint) =>
    Math.hypot((a.x - b.x) * imgW, (a.y - b.y) * imgH);

  const frontW =
    viewSide === 'right'
      ? (dist(cage.tl, cage.ct) + dist(cage.bl, cage.cb)) * 0.5
      : (dist(cage.ct, cage.tr) + dist(cage.cb, cage.br)) * 0.5;

  const sideW =
    viewSide === 'right'
      ? (dist(cage.ct, cage.tr) + dist(cage.cb, cage.br)) * 0.5
      : (dist(cage.tl, cage.ct) + dist(cage.bl, cage.cb)) * 0.5;

  const h = (dist(cage.tl, cage.bl) + dist(cage.ct, cage.cb) + dist(cage.tr, cage.br)) / 3;

  // Compensate gently for foreshortening on the angled side face (~1.35x)
  const wEff = Math.max(10, frontW);
  const hEff = Math.max(10, h);
  const dEff = Math.max(10, sideW * 1.35);

  return {
    widthRatio: wEff / hEff,
    heightRatio: 1,
    depthRatio: dEff / hEff,
  };
}

/**
 * Extracts flat, perspective-corrected Front, Side, and Top textures from a single 3/4 product photo
 * using exact 8-DOF planar homography + bilinear filtering.
 */
export function extractPerspectiveBoxTextures(
  rawCanvas: HTMLCanvasElement,
  cage: BoxCagePoints,
  viewSide: BoxViewSide,
  texSize = 512
): {
  front: HTMLCanvasElement;
  side: HTMLCanvasElement;
  top: HTMLCanvasElement;
} {
  const w = rawCanvas.width;
  const h = rawCanvas.height;
  const toPx = (p: NormPoint): Pt => ({ x: p.x * w, y: p.y * h });

  const back = toPx(cage.back);
  const tl = toPx(cage.tl);
  const tr = toPx(cage.tr);
  const ct = toPx(cage.ct);
  const bl = toPx(cage.bl);
  const cb = toPx(cage.cb);
  const br = toPx(cage.br);

  const srcCtx = rawCanvas.getContext('2d', { willReadFrequently: true })!;
  const srcData = srcCtx.getImageData(0, 0, w, h);

  if (viewSide === 'right') {
    const front = unwarpQuadToCanvas(srcData, [tl, ct, cb, bl], texSize, texSize);
    const side = unwarpQuadToCanvas(srcData, [ct, tr, br, cb], Math.round(texSize * 0.75), texSize);
    const top = unwarpQuadToCanvas(srcData, [back, tr, ct, tl], texSize, Math.round(texSize * 0.75));
    return { front, side, top };
  }

  // viewSide === 'left'
  const side = unwarpQuadToCanvas(srcData, [tl, ct, cb, bl], Math.round(texSize * 0.75), texSize);
  const front = unwarpQuadToCanvas(srcData, [ct, tr, br, cb], texSize, texSize);
  const top = unwarpQuadToCanvas(srcData, [tl, back, tr, ct], texSize, Math.round(texSize * 0.75));
  return { front, side, top };
}

/**
 * Unwarps a quadrilateral [topLeft, topRight, bottomRight, bottomLeft] from srcData
 * into a clean rectangular canvas (outW × outH) via exact projective homography.
 */
function unwarpQuadToCanvas(
  src: ImageData,
  srcQuad: [Pt, Pt, Pt, Pt],
  outW: number,
  outH: number
): HTMLCanvasElement {
  const dstQuad: [Pt, Pt, Pt, Pt] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  // Solve homography H mapping destination pixel (u, v) -> source pixel (x, y)
  const H = solveHomography(dstQuad, srcQuad);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(outW, outH);
  const dst = outImg.data;
  const sdata = src.data;
  const sw = src.width;
  const sh = src.height;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  for (let v = 0; v < outH; v++) {
    const rowOff = v * outW * 4;
    for (let u = 0; u < outW; u++) {
      const denom = h6 * u + h7 * v + 1;
      const sx = (h0 * u + h1 * v + h2) / denom;
      const sy = (h3 * u + h4 * v + h5) / denom;

      // Bilinear sampling clamped inside source bounds
      const cx = Math.max(0, Math.min(sw - 1.001, sx));
      const cy = Math.max(0, Math.min(sh - 1.001, sy));
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = cx - x0;
      const fy = cy - y0;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const oi = rowOff + u * 4;
      dst[oi] = Math.round(sdata[i00] * w00 + sdata[i10] * w10 + sdata[i01] * w01 + sdata[i11] * w11);
      dst[oi + 1] = Math.round(
        sdata[i00 + 1] * w00 + sdata[i10 + 1] * w10 + sdata[i01 + 1] * w01 + sdata[i11 + 1] * w11
      );
      dst[oi + 2] = Math.round(
        sdata[i00 + 2] * w00 + sdata[i10 + 2] * w10 + sdata[i01 + 2] * w01 + sdata[i11 + 2] * w11
      );
      dst[oi + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Solves 8-DOF homography [h0..h7] with h8 = 1 mapping src[i] -> dst[i].
 */
function solveHomography(src: [Pt, Pt, Pt, Pt], dst: [Pt, Pt, Pt, Pt]): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const diag = A[col][col] || 1e-12;
    for (let j = col; j < n; j++) A[col][j] /= diag;
    b[col] /= diag;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }

  return b;
}

/**
 * Draws the interactive 7-point 3D box wireframe overlay on top of the 2D preview canvas.
 */
export function drawBoxCageOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cage: BoxCagePoints,
  viewSide: BoxViewSide,
  activeKey: keyof BoxCagePoints | null
): void {
  const px = (p: NormPoint) => ({ x: p.x * w, y: p.y * h });
  const back = px(cage.back);
  const tl = px(cage.tl);
  const tr = px(cage.tr);
  const ct = px(cage.ct);
  const bl = px(cage.bl);
  const cb = px(cage.cb);
  const br = px(cage.br);

  const drawFace = (pts: Pt[], fill: string, stroke: string) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    ctx.restore();
  };

  if (viewSide === 'right') {
    drawFace([tl, ct, cb, bl], 'rgba(56, 189, 248, 0.14)', '#38bdf8'); // Front = Cyan
    drawFace([ct, tr, br, cb], 'rgba(52, 211, 153, 0.16)', '#34d399'); // Side = Emerald
    drawFace([back, tr, ct, tl], 'rgba(251, 191, 36, 0.16)', '#fbbf24'); // Top = Amber
  } else {
    drawFace([tl, ct, cb, bl], 'rgba(52, 211, 153, 0.16)', '#34d399');
    drawFace([ct, tr, br, cb], 'rgba(56, 189, 248, 0.14)', '#38bdf8');
    drawFace([tl, back, tr, ct], 'rgba(251, 191, 36, 0.16)', '#fbbf24');
  }

  const keys: (keyof BoxCagePoints)[] = ['back', 'tl', 'tr', 'ct', 'bl', 'cb', 'br'];
  for (const k of keys) {
    const pt = px(cage[k]);
    const isActive = k === activeKey;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, isActive ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fillStyle = k === 'ct' ? '#f43f5e' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
  }
}
