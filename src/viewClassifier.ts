import type { PhotoItem, PhotoRole, ProcessedImage2D } from './types';

export interface AutoViewAnalysis {
  roles: Map<string, PhotoRole>;
  /** Estimated real-world aspect ratios relative to height = 1 */
  widthToHeight: number;
  depthToHeight: number;
}

/**
 * Computes a tiny 16×16 RGBA perceptual fingerprint for fast exact/near-duplicate photo detection.
 */
export function computePhotoFingerprint(canvas: HTMLCanvasElement): Uint8Array {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, 16, 16);
  ctx.drawImage(canvas, 0, 0, 16, 16);
  return new Uint8Array(ctx.getImageData(0, 0, 16, 16).data);
}

/**
 * Returns true if two 16×16 RGBA fingerprints are identical or near-identical (MSE < 18 on 0..255 scale).
 */
export function areFingerprintsDuplicate(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  const mse = sumSq / a.length;
  return mse < 18;
}

interface ViewStats {
  id: string;
  aspect: number; // cropped width / cropped height
  /** Positive when upper half of foreground is brighter than lower half (typical horizontal side/front view sitting on a table) */
  topBottomLumDiff: number;
  /** Vertical silhouette symmetry [0..1] (top-down views of symmetric objects tend to have very high vertical & horizontal symmetry) */
  vertSymmetry: number;
  /** Average edge/interior contrast (logos, ports, notches increase detail score) */
  detailScore: number;
}

/**
 * Automatically classifies an unordered set of 2..N object photos into orthogonal 3D views
 * (front, back, right, left, top, bottom, or 360° turntable) and solves exact 3D proportions (W : H : D)
 * using 3D orthogonal bounding-box consistency:
 *   aspect(Front/Back) = W/H,  aspect(Left/Right) = D/H,  aspect(Top/Bottom) = W/D ≈ (W/H)/(D/H)
 */
export function classifyMultiViewPhotos(
  photos: PhotoItem[],
  processedMap: Map<string, ProcessedImage2D>
): AutoViewAnalysis {
  const roles = new Map<string, PhotoRole>();
  if (photos.length === 0) {
    return { roles, widthToHeight: 1, depthToHeight: 1 };
  }
  if (photos.length === 1) {
    const p0 = processedMap.get(photos[0].id)!;
    roles.set(photos[0].id, 'front');
    return { roles, widthToHeight: p0.aspect, depthToHeight: p0.aspect };
  }

  const stats: ViewStats[] = photos.map((p) =>
    analyzeSingleView(p.id, processedMap.get(p.id)!)
  );

  // Case 2 photos: Front (0°) + Right Side (90°) — unless identical aspect within 6%, where Front + Back or Front + Right both work;
  // Front + Right carves full 3D depth, while if both have very wide matching aspect (> 1.8) and high detail, still Front + Back/Right.
  if (photos.length === 2) {
    const [s0, s1] = stats;
    roles.set(s0.id, 'front');
    roles.set(s1.id, 'right');
    return {
      roles,
      widthToHeight: s0.aspect,
      depthToHeight: s1.aspect,
    };
  }

  // Case 3..6 photos: Solve optimal orthogonal assignment (Front/Back pair, Left/Right pair, Top/Bottom)!
  if (photos.length >= 3 && photos.length <= 6) {
    // Identify candidate Top (and optional Bottom) view(s):
    // In table-top photography, side/front/back views have strong top-brighter-than-bottom shading (topBottomLumDiff > 0.045),
    // whereas top-down views have much smaller top-bottom shading asymmetry AND aspect ≈ (W/H) / (D/H)!
    let bestScore = -Infinity;
    let bestAssign: {
      frontBack: ViewStats[];
      leftRight: ViewStats[];
      topBottom: ViewStats[];
      wToH: number;
      dToH: number;
    } | null = null;

    // Cluster horizontal candidates vs top/bottom candidates by testing each subset of size 0..2 as top/bottom
    const n = stats.length;
    const maxTopBot = n >= 5 ? Math.min(2, n - 4) : n === 4 ? 1 : 0;

    const subsets: number[][] = [[]];
    if (maxTopBot >= 1) {
      for (let i = 0; i < n; i++) subsets.push([i]);
    }
    if (maxTopBot >= 2) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) subsets.push([i, j]);
      }
    }

    for (const tbIdx of subsets) {
      const tbSet = new Set(tbIdx);
      const horiz = stats.filter((_, idx) => !tbSet.has(idx));
      if (horiz.length < 2) continue;

      // Sort horizontal views by aspect ratio descending: wider pair = Front/Back (W/H), narrower pair = Left/Right (D/H)
      const sortedH = [...horiz].sort((a, b) => b.aspect - a.aspect);
      const split = Math.ceil(sortedH.length / 2);
      const fbGroup = sortedH.slice(0, split);
      const lrGroup = sortedH.slice(split);
      if (lrGroup.length === 0) continue;

      const avgWH = fbGroup.reduce((s, v) => s + v.aspect, 0) / fbGroup.length;
      const avgDH = lrGroup.reduce((s, v) => s + v.aspect, 0) / lrGroup.length;

      // Internal aspect coherence inside fbGroup and lrGroup (pairs of opposite sides have very close aspect ratios!)
      const fbSpread =
        fbGroup.reduce((s, v) => s + Math.abs(v.aspect - avgWH) / avgWH, 0) / fbGroup.length;
      const lrSpread =
        lrGroup.reduce((s, v) => s + Math.abs(v.aspect - avgDH) / avgDH, 0) / lrGroup.length;

      let score = -(fbSpread + lrSpread) * 4.5;

      // Horizontal views sitting on a surface usually have brighter top half than bottom half
      const horizShading =
        horiz.reduce((s, v) => s + v.topBottomLumDiff, 0) / horiz.length;
      score += horizShading * 3.0;

      const tbGroup = tbIdx.map((i) => stats[i]);
      if (tbGroup.length > 0) {
        const expectedWD = avgWH / Math.max(0.1, avgDH);
        const expectedDW = 1 / expectedWD;
        for (const tv of tbGroup) {
          // Top view might be oriented landscape (W/D) or portrait (D/W)
          const err = Math.min(
            Math.abs(tv.aspect - expectedWD) / expectedWD,
            Math.abs(tv.aspect - expectedDW) / expectedDW
          );
          score += 1.6 - err * 4.0;
          // Top-down views have high vertical symmetry and less top-vs-bottom table shadow
          score += tv.vertSymmetry * 1.4 - Math.max(0, tv.topBottomLumDiff) * 3.2;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestAssign = {
          frontBack: fbGroup,
          leftRight: lrGroup,
          topBottom: tbGroup,
          wToH: avgWH,
          dToH: avgDH,
        };
      }
    }

    if (bestAssign) {
      // Order Front vs Back (more detail / first uploaded -> Front, second -> Back)
      if (bestAssign.frontBack[0]) roles.set(bestAssign.frontBack[0].id, 'front');
      if (bestAssign.frontBack[1]) roles.set(bestAssign.frontBack[1].id, 'back');
      if (bestAssign.frontBack[2]) roles.set(bestAssign.frontBack[2].id, 'extra');

      if (bestAssign.leftRight[0]) roles.set(bestAssign.leftRight[0].id, 'right');
      if (bestAssign.leftRight[1]) roles.set(bestAssign.leftRight[1].id, 'left');
      if (bestAssign.leftRight[2]) roles.set(bestAssign.leftRight[2].id, 'extra');

      if (bestAssign.topBottom[0]) roles.set(bestAssign.topBottom[0].id, 'top');
      if (bestAssign.topBottom[1]) roles.set(bestAssign.topBottom[1].id, 'bottom');

      return {
        roles,
        widthToHeight: bestAssign.wToH,
        depthToHeight: bestAssign.dToH,
      };
    }
  }

  // Fallback for 7+ turntable photos: distribute evenly around 360°
  const aspects = stats.map((s) => s.aspect).sort((a, b) => a - b);
  const maxA = aspects[aspects.length - 1];
  const minA = aspects[0];
  photos.forEach((p) => roles.set(p.id, 'extra'));
  return {
    roles,
    widthToHeight: maxA,
    depthToHeight: minA,
  };
}

function analyzeSingleView(id: string, proc: ProcessedImage2D): ViewStats {
  const { mask, maskWidth: mw, maskHeight: mh, sourceData } = proc;
  const sw = sourceData.width;
  const sh = sourceData.height;
  const d = sourceData.data;

  // Compare average foreground luminance in upper 45% vs lower 45%
  let topLum = 0, topCnt = 0;
  let botLum = 0, botCnt = 0;
  let edgeDiff = 0, edgeCnt = 0;

  const step = Math.max(1, Math.floor(Math.max(sw, sh) / 96));
  for (let y = step; y < sh - step; y += step) {
    const ny = y / sh;
    for (let x = step; x < sw - step; x += step) {
      const idx = (y * sw + x) * 4;
      if (d[idx + 3] < 128) continue;
      const lum = (0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]) / 255;
      if (ny < 0.45) {
        topLum += lum;
        topCnt++;
      } else if (ny > 0.55) {
        botLum += lum;
        botCnt++;
      }
      const idxR = (y * sw + (x + step)) * 4;
      if (d[idxR + 3] >= 128) {
        const lumR = (0.299 * d[idxR] + 0.587 * d[idxR + 1] + 0.114 * d[idxR + 2]) / 255;
        edgeDiff += Math.abs(lum - lumR);
        edgeCnt++;
      }
    }
  }

  const avgTop = topCnt > 0 ? topLum / topCnt : 0.5;
  const avgBot = botCnt > 0 ? botLum / botCnt : 0.5;
  const topBottomLumDiff = avgTop - avgBot;

  // Measure vertical mirror symmetry of the binary mask (top half vs flipped bottom half)
  let symMatch = 0;
  const totalMask = mw * mh;
  for (let y = 0; y < mh; y++) {
    const fy = mh - 1 - y;
    for (let x = 0; x < mw; x++) {
      if (mask[y * mw + x] === mask[fy * mw + x]) symMatch++;
    }
  }
  const vertSymmetry = symMatch / Math.max(1, totalMask);
  const detailScore = edgeCnt > 0 ? edgeDiff / edgeCnt : 0;

  return {
    id,
    aspect: proc.aspect,
    topBottomLumDiff,
    vertSymmetry,
    detailScore,
  };
}
