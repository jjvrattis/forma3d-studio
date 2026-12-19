import * as THREE from 'three';
import { computeConvexHull, fillPolygonMask } from './perspectiveBox';
import type { BgCutMode, ProcessedImage2D, SampleId } from './types';

const MAX_TEXTURE_SIZE = 1536;
const MASK_GRID_SIZE = 148;

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Generates clean 2D procedural sample canvases so the user can test every 3D mode immediately.
 */
export function createSampleCanvas(sample: SampleId): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);

  if (sample === 'basike') {
    // Clean CAD blueprint preview of the Basike TWS oval case
    ctx.fillStyle = '#0f131d';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.22)';
    ctx.lineWidth = 1;
    for (let g = 32; g < 512; g += 32) {
      ctx.beginPath(); ctx.moveTo(g, 0); ctx.lineTo(g, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, g); ctx.lineTo(512, g); ctx.stroke();
    }
    ctx.fillStyle = '#1c1e22';
    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(76, 136, 360, 232, 112);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#c4cad2';
    ctx.font = '700 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('basike', 256, 266);
    ctx.fillStyle = '#818cf8';
    ctx.font = '600 16px ui-monospace, monospace';
    ctx.fillText('CAD 3D • 6.8 × 3.1 × 4.3 cm', 256, 430);
    return canvas;
  }

  if (sample === 'star') {
    // Vibrant 3D-ready geometric star emblem on transparent background
    const cx = 256;
    const cy = 256;
    const outerR = 205;
    const innerR = 92;
    const points = 5;

    ctx.save();
    const grad = ctx.createLinearGradient(70, 60, 440, 460);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.5, '#6366f1');
    grad.addColorStop(1, '#ec4899');

    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = (i * Math.PI) / points - Math.PI / 2;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Inner decorative ring
    ctx.beginPath();
    ctx.arc(cx, cy, 48, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    // Inner bright dot
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.restore();
    return canvas;
  }

  if (sample === 'bottle') {
    // Symmetric bottle silhouette ideal for 360° Lathe revolution
    const grad = ctx.createLinearGradient(140, 40, 370, 470);
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(0.45, '#2563eb');
    grad.addColorStop(1, '#1e3a8a');

    ctx.beginPath();
    ctx.moveTo(222, 42);
    ctx.lineTo(290, 42);
    ctx.lineTo(290, 68);
    ctx.lineTo(282, 74);
    ctx.lineTo(282, 132);
    ctx.bezierCurveTo(282, 175, 344, 195, 344, 245);
    ctx.lineTo(344, 442);
    ctx.quadraticCurveTo(344, 470, 314, 470);
    ctx.lineTo(198, 470);
    ctx.quadraticCurveTo(168, 470, 168, 442);
    ctx.lineTo(168, 245);
    ctx.bezierCurveTo(168, 195, 230, 175, 230, 132);
    ctx.lineTo(230, 74);
    ctx.lineTo(222, 68);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Product label band
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(168, 265, 176, 115);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('AQUA', 256, 318);
    ctx.fillStyle = '#0284c7';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText('FORMA 3D', 256, 350);

    // Cap
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(220, 38, 72, 32);
    return canvas;
  }

  if (sample === 'emblem') {
    // High-contrast medallion with radial height cues for 2.5D Relief
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, 512, 512);

    const bgGrad = ctx.createRadialGradient(256, 256, 25, 256, 256, 235);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(0.35, '#94a3b8');
    bgGrad.addColorStop(0.65, '#334155');
    bgGrad.addColorStop(0.85, '#cbd5e1');
    bgGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(256, 256, 224, 0, Math.PI * 2);
    ctx.fill();

    // Raised mountain & sun motif
    ctx.beginPath();
    ctx.arc(256, 178, 52, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(96, 360);
    ctx.lineTo(208, 195);
    ctx.lineTo(286, 300);
    ctx.lineTo(342, 232);
    ctx.lineTo(418, 360);
    ctx.closePath();
    const mGrad = ctx.createLinearGradient(0, 195, 0, 360);
    mGrad.addColorStop(0, '#ffffff');
    mGrad.addColorStop(1, '#475569');
    ctx.fillStyle = mGrad;
    ctx.fill();

    ctx.lineWidth = 14;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(256, 256, 210, 0, Math.PI * 2);
    ctx.stroke();
    return canvas;
  }

  // 'poster' — clean product display card
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#1e1b4b');
  grad.addColorStop(0.5, '#312e81');
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Decorative glow
  const glow = ctx.createRadialGradient(256, 210, 20, 256, 210, 190);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.75)');
  glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);

  // Inner card border
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 8;
  ctx.strokeRect(24, 24, 464, 464);

  // Minimal geometric sneaker/product icon
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(256, 205, 86, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FORMA 3D', 256, 365);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 22px system-ui, sans-serif';
  ctx.fillText('DISPLAY EM TAMANHO REAL', 256, 410);
  return canvas;
}

/**
 * Loads an uploaded File (PNG/JPG/WebP/SVG) into an HTMLCanvasElement bounded to MAX_TEXTURE_SIZE.
 */
export async function loadFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
      el.src = url;
    });

    const natW = img.naturalWidth || 512;
    const natH = img.naturalHeight || 512;
    const scale = Math.min(1, MAX_TEXTURE_SIZE / Math.max(natW, natH));
    const width = Math.max(16, Math.round(natW * scale));
    const height = Math.max(16, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Removes solid background cleanly (protecting internal white when mode='border'),
 * applies edge erosion to strip anti-aliased white fringes, auto-crops tightly to the
 * foreground bounding box so UVs never slide onto empty margins, and dilates foreground
 * RGB colors into transparent pixels so WebGL bilinear filtering NEVER produces white halos.
 */
export function processImage2D(
  rawCanvas: HTMLCanvasElement,
  options: {
    bgCutMode: BgCutMode;
    bgTolerance: number;
    edgeErode: number;
    fillConvexHull: boolean;
    invertMask: boolean;
  }
): ProcessedImage2D {
  const w = rawCanvas.width;
  const h = rawCanvas.height;

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(rawCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const totalPixels = w * h;

  // Check whether image already has meaningful alpha transparency (e.g. PNG/SVG)
  let transparentCount = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) transparentCount++;
  }
  const hasNativeAlpha = transparentCount > totalPixels * 0.02;

  // Compute alpha mask: 1 = foreground, 0 = background
  const fgMask = new Uint8Array(totalPixels);

  if (options.bgCutMode === 'none') {
    // Keep the entire image (respecting existing PNG transparency only if present)
    for (let p = 0; p < totalPixels; p++) {
      fgMask[p] = hasNativeAlpha ? (data[p * 4 + 3] >= 90 ? 1 : 0) : 1;
    }
  } else if (hasNativeAlpha) {
    for (let p = 0; p < totalPixels; p++) {
      fgMask[p] = data[p * 4 + 3] >= 90 ? 1 : 0;
    }
  } else {
    // Sample robust background color using median of the 4 corners + border midpoints
    const sampleCoords: [number, number][] = [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
      [Math.floor(w / 2), 0],
      [Math.floor(w / 2), h - 1],
      [0, Math.floor(h / 2)],
      [w - 1, Math.floor(h / 2)],
    ];
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (const [sx, sy] of sampleCoords) {
      const idx = (sy * w + sx) * 4;
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    }
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    const bgR = rs[mid];
    const bgG = gs[mid];
    const bgB = bs[mid];

    const tolSq = options.bgTolerance * options.bgTolerance * 3;
    // Local step barrier stops flood-fill from crossing crisp outlines into white areas inside the subject
    const stepBarrierSq = Math.max(18, options.bgTolerance * 0.85) ** 2 * 3;

    if (options.bgCutMode === 'global') {
      for (let p = 0; p < totalPixels; p++) {
        const idx = p * 4;
        const dr = data[idx] - bgR;
        const dg = data[idx + 1] - bgG;
        const db = data[idx + 2] - bgB;
        fgMask[p] = dr * dr + dg * dg + db * db <= tolSq ? 0 : 1;
      }
    } else {
      // 'border': Edge-connected flood-fill only (protects white details inside the subject!)
      fgMask.fill(1);
      const visited = new Uint8Array(totalPixels);
      const queue = new Int32Array(totalPixels);
      let head = 0;
      let tail = 0;

      const trySeed = (x: number, y: number) => {
        const p = y * w + x;
        if (visited[p]) return;
        const idx = p * 4;
        const dr = data[idx] - bgR;
        const dg = data[idx + 1] - bgG;
        const db = data[idx + 2] - bgB;
        if (dr * dr + dg * dg + db * db <= tolSq) {
          visited[p] = 1;
          fgMask[p] = 0;
          queue[tail++] = p;
        }
      };

      for (let x = 0; x < w; x++) {
        trySeed(x, 0);
        trySeed(x, h - 1);
      }
      for (let y = 0; y < h; y++) {
        trySeed(0, y);
        trySeed(w - 1, y);
      }

      const tryNeighbor = (nx: number, ny: number, pr: number, pg: number, pb: number) => {
        const np = ny * w + nx;
        if (visited[np]) return;
        const idx = np * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        if (dr * dr + dg * dg + db * db > tolSq) return;
        const sr = r - pr;
        const sg = g - pg;
        const sb = b - pb;
        if (sr * sr + sg * sg + sb * sb > stepBarrierSq) return;
        visited[np] = 1;
        fgMask[np] = 0;
        queue[tail++] = np;
      };

      while (head < tail) {
        const p = queue[head++];
        const x = p % w;
        const y = (p - x) / w;
        const idx = p * 4;
        const pr = data[idx];
        const pg = data[idx + 1];
        const pb = data[idx + 2];
        if (x > 0) tryNeighbor(x - 1, y, pr, pg, pb);
        if (x < w - 1) tryNeighbor(x + 1, y, pr, pg, pb);
        if (y > 0) tryNeighbor(x, y - 1, pr, pg, pb);
        if (y < h - 1) tryNeighbor(x, y + 1, pr, pg, pb);
      }
    }
  }

  if (options.invertMask) {
    for (let p = 0; p < totalPixels; p++) {
      fgMask[p] = fgMask[p] ? 0 : 1;
    }
  }

  // Optional Convex Hull fill restores white panels/sides/tops on white backgrounds
  // (e.g., milk cartons, product boxes, cards) without jagged bites!
  if (options.fillConvexHull && options.bgCutMode !== 'none') {
    const step = Math.max(1, Math.floor(Math.max(w, h) / 260));
    const hullPts: { x: number; y: number }[] = [];
    for (let y = 0; y < h; y += step) {
      const row = y * w;
      let firstX = -1;
      let lastX = -1;
      for (let x = 0; x < w; x++) {
        if (fgMask[row + x]) {
          if (firstX < 0) firstX = x;
          lastX = x;
        }
      }
      if (firstX >= 0) {
        hullPts.push({ x: firstX, y });
        if (lastX !== firstX) hullPts.push({ x: lastX, y });
      }
    }
    if (hullPts.length >= 6) {
      const hull = computeConvexHull(hullPts);
      fillPolygonMask(fgMask, w, h, hull);
    }
  }

  // Optional 1-4px edge erosion strips off semi-white anti-aliased halo fringes around the silhouette
  const erodePasses =
    options.bgCutMode === 'none' && !options.invertMask ? 0 : Math.max(0, Math.min(4, options.edgeErode));
  for (let pass = 0; pass < erodePasses; pass++) {
    const next = new Uint8Array(fgMask);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        if (fgMask[p] === 0) continue;
        if (
          fgMask[p - 1] === 0 ||
          fgMask[p + 1] === 0 ||
          fgMask[p - w] === 0 ||
          fgMask[p + w] === 0
        ) {
          next[p] = 0;
        }
      }
    }
    fgMask.set(next);
  }

  // Apply mask to alpha & find tight foreground bounding box (auto-crop empty margins!)
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let fgCount = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      if (fgMask[p]) {
        fgCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (!hasNativeAlpha || options.invertMask) {
          data[p * 4 + 3] = 255;
        }
      } else {
        data[p * 4 + 3] = 0;
      }
    }
  }

  // Safety fallback if mask became empty
  if (fgCount < 16 || maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = w - 1;
    maxY = h - 1;
    for (let p = 0; p < totalPixels; p++) {
      data[p * 4 + 3] = 255;
      fgMask[p] = 1;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Tightly crop to foreground bounds (with small 2px safety pad) so UVs align 1:1 with 3D mesh
  const pad = options.bgCutMode === 'none' && !hasNativeAlpha ? 0 : 2;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.max(4, Math.min(w - cropX, maxX - minX + 1 + pad * 2));
  const cropH = Math.max(4, Math.min(h - cropY, maxY - minY + 1 + pad * 2));

  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = cropW;
  previewCanvas.height = cropH;
  const pCtx = previewCanvas.getContext('2d', { willReadFrequently: true })!;
  pCtx.drawImage(workCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  const croppedData = pCtx.getImageData(0, 0, cropW, cropH);

  // Build edge-color-bled textureCanvas: dilate foreground RGB into transparent background pixels
  // so WebGL linear filtering, mipmaps, and extruded bevels NEVER sample white background RGB!
  const textureCanvas = createEdgeBledTextureCanvas(croppedData);

  // Build downsampled binary mask from the cropped previewCanvas
  const aspect = cropW / cropH;
  const maskW = aspect >= 1 ? MASK_GRID_SIZE : Math.max(24, Math.round(MASK_GRID_SIZE * aspect));
  const maskH = aspect >= 1 ? Math.max(24, Math.round(MASK_GRID_SIZE / aspect)) : MASK_GRID_SIZE;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
  mctx.drawImage(previewCanvas, 0, 0, maskW, maskH);
  const mData = mctx.getImageData(0, 0, maskW, maskH).data;

  const mask = new Uint8Array(maskW * maskH);
  let mFg = 0;
  for (let i = 0; i < mask.length; i++) {
    const isOpaque = mData[i * 4 + 3] >= 90;
    mask[i] = isOpaque ? 1 : 0;
    if (isOpaque) mFg++;
  }
  if (mFg < 4) {
    mask.fill(1);
  }

  // Sample dominant perimeter color of the foreground for natural automatic side coloring
  let edgeR = 0;
  let edgeG = 0;
  let edgeB = 0;
  let edgeCnt = 0;
  for (let y = 1; y < h - 1; y += 2) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 2) {
      const p = row + x;
      if (!fgMask[p]) continue;
      if (!fgMask[p - 1] || !fgMask[p + 1] || !fgMask[p - w] || !fgMask[p + w]) {
        const idx = p * 4;
        edgeR += data[idx];
        edgeG += data[idx + 1];
        edgeB += data[idx + 2];
        edgeCnt++;
      }
    }
  }
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const dominantEdgeHex =
    edgeCnt > 0
      ? `#${toHex(edgeR / edgeCnt)}${toHex(edgeG / edgeCnt)}${toHex(edgeB / edgeCnt)}`
      : '#e2e8f0';

  return {
    width: cropW,
    height: cropH,
    aspect,
    dominantEdgeHex,
    previewCanvas,
    textureCanvas,
    maskWidth: maskW,
    maskHeight: maskH,
    mask,
    sourceData: croppedData,
  };
}

/**
 * Dilates opaque pixel RGB colors outward into transparent pixels (10 passes),
 * then sets alpha = 255 so solid 3D meshes never show white/black edge bleeding.
 */
function createEdgeBledTextureCanvas(src: ImageData): HTMLCanvasElement {
  const { width: w, height: h } = src;
  const total = w * h;
  const rgb = new Uint8ClampedArray(src.data);
  let valid = new Uint8Array(total);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let validCount = 0;

  for (let p = 0; p < total; p++) {
    if (rgb[p * 4 + 3] >= 128) {
      valid[p] = 1;
      sumR += rgb[p * 4];
      sumG += rgb[p * 4 + 1];
      sumB += rgb[p * 4 + 2];
      validCount++;
    }
  }

  const avgR = validCount > 0 ? Math.round(sumR / validCount) : 128;
  const avgG = validCount > 0 ? Math.round(sumG / validCount) : 128;
  const avgB = validCount > 0 ? Math.round(sumB / validCount) : 128;

  // 12 outward color-bleed passes eliminate white halos even across wide bevels & mipmaps
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  for (let pass = 0; pass < 12; pass++) {
    const nextValid = new Uint8Array(valid);
    const nextRgb = new Uint8ClampedArray(rgb);
    let filledAny = false;

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        if (valid[p]) continue;
        let nr = 0;
        let ng = 0;
        let nb = 0;
        let cnt = 0;
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const np = ny * w + nx;
          if (!valid[np]) continue;
          const idx = np * 4;
          nr += rgb[idx];
          ng += rgb[idx + 1];
          nb += rgb[idx + 2];
          cnt++;
        }
        if (cnt > 0) {
          const idx = p * 4;
          nextRgb[idx] = Math.round(nr / cnt);
          nextRgb[idx + 1] = Math.round(ng / cnt);
          nextRgb[idx + 2] = Math.round(nb / cnt);
          nextRgb[idx + 3] = 255;
          nextValid[p] = 1;
          filledAny = true;
        }
      }
    }
    rgb.set(nextRgb);
    valid = nextValid;
    if (!filledAny) break;
  }

  // Fill any far-away remaining transparent pixels with foreground average color (never pure white!)
  for (let p = 0; p < total; p++) {
    const idx = p * 4;
    if (!valid[p]) {
      rgb[idx] = avgR;
      rgb[idx + 1] = avgG;
      rgb[idx + 2] = avgB;
    }
    rgb[idx + 3] = 255;
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  ctx.putImageData(new ImageData(rgb, w, h), 0, 0);
  return out;
}

/**
 * Extracts closed contour loops from a binary mask using Marching Squares,
 * then simplifies & smooths them into THREE.Shape objects (with holes!).
 * Coordinates are normalized to [-0.5, 0.5] in X and [-0.5, 0.5] in Y (Y-up).
 */
export function extractShapesFromMask(
  processed: ProcessedImage2D,
  smoothPasses: number
): THREE.Shape[] {
  const { maskWidth: w, maskHeight: h, mask } = processed;
  // Pad by 1 pixel of 0s around all sides so every contour is strictly closed
  const pw = w + 2;
  const ph = h + 2;
  const grid = new Uint8Array(pw * ph);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      grid[(y + 1) * pw + (x + 1)] = mask[y * w + x];
    }
  }

  // Marching Squares segment table (in grid cell coords: x,y to x+1,y+1)
  // Edge midpoints: 0=top(x+0.5,y), 1=right(x+1,y+0.5), 2=bottom(x+0.5,y+1), 3=left(x,y+0.5)
  const edgeTable: Record<number, [number, number][]> = {
    1: [[3, 2]],
    2: [[2, 1]],
    3: [[3, 1]],
    4: [[0, 1]],
    5: [[3, 0], [2, 1]],
    6: [[0, 2]],
    7: [[3, 0]],
    8: [[0, 3]],
    9: [[0, 2]],
    10: [[0, 1], [2, 3]],
    11: [[0, 1]],
    12: [[1, 3]],
    13: [[1, 2]],
    14: [[2, 3]],
  };

  const pointOnEdge = (cx: number, cy: number, edge: number): [number, number] => {
    switch (edge) {
      case 0:
        return [cx * 2 + 1, cy * 2];
      case 1:
        return [cx * 2 + 2, cy * 2 + 1];
      case 2:
        return [cx * 2 + 1, cy * 2 + 2];
      default:
        return [cx * 2, cy * 2 + 1];
    }
  };

  // Adjacency map from half-integer key -> next half-integer points
  const adj = new Map<string, [number, number][]>();
  const keyOf = (hx: number, hy: number) => `${hx},${hy}`;

  for (let y = 0; y < ph - 1; y++) {
    for (let x = 0; x < pw - 1; x++) {
      const tl = grid[y * pw + x];
      const tr = grid[y * pw + (x + 1)];
      const br = grid[(y + 1) * pw + (x + 1)];
      const bl = grid[(y + 1) * pw + x];
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      const segs = edgeTable[code];
      if (!segs) continue;

      for (const [e1, e2] of segs) {
        const p1 = pointOnEdge(x, y, e1);
        const p2 = pointOnEdge(x, y, e2);
        const k1 = keyOf(p1[0], p1[1]);
        const k2 = keyOf(p2[0], p2[1]);
        if (!adj.has(k1)) adj.set(k1, []);
        if (!adj.has(k2)) adj.set(k2, []);
        adj.get(k1)!.push(p2);
        adj.get(k2)!.push(p1);
      }
    }
  }

  // Stitch edges into closed loops
  const visitedEdges = new Set<string>();
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const rawLoops: Point2D[][] = [];

  for (const [startKey, neighbors] of adj.entries()) {
    for (const nextPt of neighbors) {
      const nextKey = keyOf(nextPt[0], nextPt[1]);
      if (visitedEdges.has(edgeKey(startKey, nextKey))) continue;

      const [sx, sy] = startKey.split(',').map(Number);
      const loop: [number, number][] = [[sx, sy]];
      let prevKey = startKey;
      let curr: [number, number] = nextPt;
      let currKey = nextKey;
      visitedEdges.add(edgeKey(prevKey, currKey));

      let guard = 0;
      while (currKey !== startKey && guard < 20000) {
        guard++;
        loop.push(curr);
        const candidates = adj.get(currKey) || [];
        let chosen: [number, number] | null = null;
        for (const c of candidates) {
          const ck = keyOf(c[0], c[1]);
          if (ck !== prevKey && !visitedEdges.has(edgeKey(currKey, ck))) {
            chosen = c;
            break;
          }
        }
        if (!chosen) {
          // Close back to start if available
          const canClose = candidates.some((c) => keyOf(c[0], c[1]) === startKey);
          if (canClose) break;
          break;
        }
        const chosenKey = keyOf(chosen[0], chosen[1]);
        visitedEdges.add(edgeKey(currKey, chosenKey));
        prevKey = currKey;
        curr = chosen;
        currKey = chosenKey;
      }

      if (loop.length >= 6) {
        // Convert from padded doubled grid coordinates to normalized [-0.5, 0.5] Y-up coordinates
        const pts: Point2D[] = loop.map(([hx, hy]) => {
          const gx = hx / 2 - 1; // back to [0, w]
          const gy = hy / 2 - 1; // back to [0, h]
          return {
            x: Math.max(0, Math.min(w, gx)) / w - 0.5,
            y: 0.5 - Math.max(0, Math.min(h, gy)) / h,
          };
        });
        rawLoops.push(pts);
      }
    }
  }

  // Simplify (RDP) and smooth (Chaikin) loops, filtering out tiny noise specks
  const cleanLoops: { pts: Point2D[]; area: number }[] = [];
  const epsilon = 0.0045 + smoothPasses * 0.0012;

  for (const pts of rawLoops) {
    let poly = rdpClosed(pts, epsilon);
    for (let s = 0; s < smoothPasses; s++) {
      if (poly.length < 3 || poly.length > 350) break;
      poly = chaikinClosed(poly);
    }
    if (poly.length < 3) continue;
    const area = Math.abs(signedPolygonArea(poly));
    if (area < 0.0008) continue;
    cleanLoops.push({ pts: poly, area });
  }

  if (cleanLoops.length === 0) {
    // Fallback full square
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.5, 0.5);
    shape.lineTo(-0.5, 0.5);
    shape.closePath();
    return [shape];
  }

  // Sort largest area first so outer shapes come before holes
  cleanLoops.sort((a, b) => b.area - a.area);

  // Determine nesting depth for each loop (even depth = outer shape, odd depth = hole)
  const depths = cleanLoops.map(() => 0);
  const parents = cleanLoops.map(() => -1);

  for (let i = 0; i < cleanLoops.length; i++) {
    const testPt = cleanLoops[i].pts[0];
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPolygon(testPt, cleanLoops[j].pts)) {
        depths[i] = depths[j] + 1;
        parents[i] = j;
        break;
      }
    }
  }

  const shapeByLoopIndex = new Map<number, THREE.Shape>();
  const shapes: THREE.Shape[] = [];

  for (let i = 0; i < cleanLoops.length; i++) {
    const pts = cleanLoops[i].pts;
    if (depths[i] % 2 === 0) {
      // Ensure CCW winding for outer shape
      const ordered = signedPolygonArea(pts) < 0 ? [...pts].reverse() : pts;
      const shape = new THREE.Shape();
      shape.moveTo(ordered[0].x, ordered[0].y);
      for (let k = 1; k < ordered.length; k++) {
        shape.lineTo(ordered[k].x, ordered[k].y);
      }
      shape.closePath();
      shapeByLoopIndex.set(i, shape);
      shapes.push(shape);
    } else {
      // Hole inside parent outer shape (CW winding)
      const parentShape = shapeByLoopIndex.get(parents[i]);
      if (parentShape) {
        const ordered = signedPolygonArea(pts) > 0 ? [...pts].reverse() : pts;
        const hole = new THREE.Path();
        hole.moveTo(ordered[0].x, ordered[0].y);
        for (let k = 1; k < ordered.length; k++) {
          hole.lineTo(ordered[k].x, ordered[k].y);
        }
        hole.closePath();
        parentShape.holes.push(hole);
      }
    }
  }

  return shapes.length > 0 ? shapes : [];
}

/**
 * Extracts a 1D radial profile (radius vs vertical height) from the 2D silhouette
 * for 360° Lathe revolution (bottles, vases, cups, trophies, etc.).
 */
export function extractLatheProfile(processed: ProcessedImage2D): THREE.Vector2[] {
  const { maskWidth: w, maskHeight: h, mask } = processed;

  // Find vertical bounds of the silhouette
  let minY = h;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxY <= minY) {
    return [
      new THREE.Vector2(0, -0.5),
      new THREE.Vector2(0.45, -0.5),
      new THREE.Vector2(0.45, 0.5),
      new THREE.Vector2(0, 0.5),
    ];
  }

  const rows = maxY - minY + 1;
  const rawRadii = new Float32Array(rows);
  let maxRadiusPx = 1;

  for (let row = 0; row < rows; row++) {
    const y = minY + row;
    let left = w;
    let right = -1;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    const r = right >= left ? (right - left + 1) * 0.5 : 0;
    rawRadii[row] = r;
    if (r > maxRadiusPx) maxRadiusPx = r;
  }

  // Smooth the radial profile lightly to avoid staircase ridges
  const smoothed = new Float32Array(rows);
  for (let i = 0; i < rows; i++) {
    let sum = 0;
    let cnt = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = Math.max(0, Math.min(rows - 1, i + k));
      sum += rawRadii[idx];
      cnt++;
    }
    smoothed[i] = sum / cnt;
  }

  // Build bottom-to-top profile in normalized coordinates: radius in [0, 0.5], y in [-0.5, 0.5]
  const step = Math.max(1, Math.floor(rows / 64));
  const points: THREE.Vector2[] = [];
  points.push(new THREE.Vector2(0, -0.5)); // closed bottom center

  for (let row = rows - 1; row >= 0; row -= step) {
    const t = 1 - row / Math.max(1, rows - 1); // 0 at bottom, 1 at top
    const normR = Math.max(0.008, (smoothed[row] / maxRadiusPx) * 0.5);
    points.push(new THREE.Vector2(normR, t - 0.5));
  }
  // Ensure exact top row included
  const topR = Math.max(0.008, (smoothed[0] / maxRadiusPx) * 0.5);
  points.push(new THREE.Vector2(topR, 0.5));
  points.push(new THREE.Vector2(0, 0.5)); // closed top center

  return points;
}

function signedPolygonArea(pts: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function perpDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdpOpen(pts: Point2D[], eps: number): Point2D[] {
  if (pts.length <= 2) return pts;
  let maxDist = -1;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > eps) {
    const left = rdpOpen(pts.slice(0, maxIdx + 1), eps);
    const right = rdpOpen(pts.slice(maxIdx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function rdpClosed(pts: Point2D[], eps: number): Point2D[] {
  if (pts.length <= 4) return pts;
  const half = Math.floor(pts.length / 2);
  const a = rdpOpen(pts.slice(0, half + 1), eps);
  const b = rdpOpen([...pts.slice(half), pts[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function chaikinClosed(pts: Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    out.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y });
    out.push({ x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
  }
  return out;
}
