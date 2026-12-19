import * as THREE from 'three';
import { processImage2D } from './imageProcessor';
import type { PhotoItem, PhotoRole, ProcessedImage2D, StudioState } from './types';

interface CameraView {
  photo: PhotoItem;
  processed: ProcessedImage2D;
  texData: Uint8ClampedArray;
  texW: number;
  texH: number;
  kind: 'horizontal' | 'top' | 'bottom';
  dirX: number;
  dirY: number;
  dirZ: number;
  rightX: number;
  rightY: number;
  rightZ: number;
  upX: number;
  upY: number;
  upZ: number;
  sdf: Float32Array;
  sdfW: number;
  sdfH: number;
}

/**
 * Reconstructs a true 3D volumetric mesh from 1..N photos using Visual Hull Space Carving
 * (smooth intersection of exact 2D Euclidean Signed Distance Fields from all views),
 * extracts a watertight manifold quad/triangle mesh via Surface Nets + Taubin smoothing,
 * and bakes a seamless Per-Texel Multi-Camera Blended Quad-Tile Texture Atlas (zero sawtooth seams!).
 */
export function buildMultiViewVolumeGeometry(
  photos: PhotoItem[],
  activePhoto: PhotoItem,
  activeProcessed: ProcessedImage2D,
  state: StudioState,
  widthM: number,
  heightM: number,
  depthM: number
): {
  geometry: THREE.BufferGeometry;
  atlasCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
  usedPhotoCount: number;
} {
  const views = prepareCameraViews(
    photos,
    activePhoto,
    activeProcessed,
    state,
    widthM >= depthM
  );

  const res = state.ecoMode
    ? Math.min(54, state.multiViewResolution)
    : state.multiViewResolution;
  const nx = res;
  const ny = res;
  const nz = res;

  const gx = nx + 2;
  const gy = ny + 2;
  const gz = nz + 2;
  const grid = new Float32Array(gx * gy * gz);
  grid.fill(1.0);

  const horizViews = views.filter((v) => v.kind === 'horizontal');
  const uniqueAngles = countDistinctHorizontalAngles(horizViews);
  const inflateSingleView = views.length === 1 || uniqueAngles <= 1;

  // Smooth log-sum-exp maximum rounds 3-cylinder corner ears naturally into a smooth capsule!
  const useSoftIntersection = views.length >= 2;
  const softK = 24;
  // Offset compensates log(1/N)/softK so isosurface f=0 stays true to silhouette boundary
  const lseBias = useSoftIntersection ? Math.log(views.length) / softK : 0;

  // Sample over [-0.58, +0.58] (with 16% safety margin around [-0.5, +0.5] silhouettes)
  // so the 3D surface NEVER collides with or clips against the outer voxel grid boundary!
  const DOMAIN_SPAN = 1.16;
  const DOMAIN_HALF = DOMAIN_SPAN * 0.5;

  for (let iz = 1; iz <= nz; iz++) {
    const z = ((iz - 0.5) / nz) * DOMAIN_SPAN - DOMAIN_HALF;
    for (let iy = 1; iy <= ny; iy++) {
      const y = ((iy - 0.5) / ny) * DOMAIN_SPAN - DOMAIN_HALF;
      for (let ix = 1; ix <= nx; ix++) {
        const x = ((ix - 0.5) / nx) * DOMAIN_SPAN - DOMAIN_HALF;

        let maxSdf = -Infinity;
        for (let k = 0; k < views.length; k++) {
          const v = views[k];
          const pu = x * v.rightX + y * v.rightY + z * v.rightZ;
          const pv = x * v.upX + y * v.upY + z * v.upZ;
          const d2d = sampleSdf2D(v, pu + 0.5, 0.5 - pv);
          if (d2d > maxSdf) maxSdf = d2d;
        }

        let finalSdf = maxSdf;
        if (useSoftIntersection) {
          let softSum = 0;
          for (let k = 0; k < views.length; k++) {
            const v = views[k];
            const pu = x * v.rightX + y * v.rightY + z * v.rightZ;
            const pv = x * v.upX + y * v.upY + z * v.upZ;
            const d2d = sampleSdf2D(v, pu + 0.5, 0.5 - pv);
            softSum += Math.exp(Math.max(-30, Math.min(20, (d2d - maxSdf) * softK)));
          }
          // Numerically stable log-sum-exp smooth maximum
          const lse = maxSdf + (Math.log(softSum) - Math.log(views.length)) / softK + lseBias * 0.55;
          finalSdf = lse;
        }

        if (inflateSingleView) {
          const insideDepth = Math.max(0, -maxSdf);
          const halfThick = Math.min(0.46, Math.sqrt(Math.max(0, insideDepth * 1.45)) * 0.52);
          const primary = views[0];
          const camDepth = Math.abs(x * primary.dirX + y * primary.dirY + z * primary.dirZ);
          finalSdf = Math.max(finalSdf, camDepth - halfThick);
        }

        grid[(iz * gy + iy) * gx + ix] = finalSdf;
      }
    }
  }

  const { vertices, indices, quads } = extractSurfaceNets(grid, gx, gy, gz);

  if (vertices.length < 12 || quads.length < 6) {
    const fallback = new THREE.BoxGeometry(widthM, heightM, depthM);
    fallback.translate(0, heightM * 0.5, 0);
    const dummy = views[0].processed.textureCanvas;
    return {
      geometry: fallback,
      atlasCanvas: dummy,
      bumpCanvas: createBumpCanvasFromAtlas(dummy),
      usedPhotoCount: views.length,
    };
  }

  const smoothIters = Math.max(1, Math.min(10, state.multiViewSmooth * 2));
  taubinSmoothMesh(vertices, indices, smoothIters);

  const vCount = vertices.length / 3;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < vCount; i++) {
    const vx = vertices[i * 3];
    const vy = vertices[i * 3 + 1];
    const vz = vertices[i * 3 + 2];
    if (vx < minX) minX = vx;
    if (vx > maxX) maxX = vx;
    if (vy < minY) minY = vy;
    if (vy > maxY) maxY = vy;
    if (vz < minZ) minZ = vz;
    if (vz > maxZ) maxZ = vz;
  }

  const spanX = Math.max(1e-5, maxX - minX);
  const spanY = Math.max(1e-5, maxY - minY);
  const spanZ = Math.max(1e-5, maxZ - minZ);

  const normPos = new Float32Array(vertices.length);
  for (let i = 0; i < vCount; i++) {
    const nxVal = (vertices[i * 3] - minX) / spanX - 0.5;
    const nyVal = (vertices[i * 3 + 1] - minY) / spanY - 0.5;
    const nzVal = (vertices[i * 3 + 2] - minZ) / spanZ - 0.5;
    normPos[i * 3] = nxVal;
    normPos[i * 3 + 1] = nyVal;
    normPos[i * 3 + 2] = nzVal;

    vertices[i * 3] = nxVal * widthM;
    vertices[i * 3 + 1] = (nyVal + 0.5) * heightM;
    vertices[i * 3 + 2] = nzVal * depthM;
  }

  // Compute smooth vertex normals on the welded mesh
  const tempGeo = new THREE.BufferGeometry();
  tempGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  tempGeo.setIndex(indices);
  tempGeo.computeVertexNormals();
  const smoothNormals = tempGeo.attributes.normal.array as Float32Array;

  // Bake seamless Per-Texel Multi-Camera Blended Quad-Tile Texture Atlas!
  const atlasSize = state.ecoMode ? 1280 : 1792;
  const { geometry, atlasCanvas } = bakeSeamlessQuadAtlas(
    vertices,
    normPos,
    smoothNormals,
    quads,
    views,
    atlasSize
  );

  tempGeo.dispose();
  const bumpCanvas = createBumpCanvasFromAtlas(atlasCanvas);

  return {
    geometry,
    atlasCanvas,
    bumpCanvas,
    usedPhotoCount: views.length,
  };
}

/**
 * Bakes a seamless multi-camera blended texture across every Surface Nets quad tile
 * so transitions between Front, Side, Back, and Top views are silky-smooth with ZERO sawtooth seams!
 */
function bakeSeamlessQuadAtlas(
  physVerts: number[],
  normPos: Float32Array,
  smoothNormals: Float32Array,
  quads: [number, number, number, number][],
  views: CameraView[],
  targetAtlasSize: number
): { geometry: THREE.BufferGeometry; atlasCanvas: HTMLCanvasElement } {
  const qCount = quads.length;
  const gridCols = Math.ceil(Math.sqrt(qCount));
  const gridRows = Math.ceil(qCount / gridCols);

  const cellPx = Math.max(6, Math.floor(targetAtlasSize / gridCols));
  const pad = 1;
  const inner = Math.max(4, cellPx - pad * 2);
  const atlasW = gridCols * cellPx;
  const atlasH = gridRows * cellPx;

  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = atlasW;
  atlasCanvas.height = atlasH;
  const ctx = atlasCanvas.getContext('2d')!;
  const imgData = ctx.createImageData(atlasW, atlasH);
  const pixels = imgData.data;

  // Sample average bottom-edge color from horizontal views as clean underside fallback when no 'bottom' photo exists
  const baseRgb = sampleAverageUndersideColor(views);

  // Pre-fill background with baseRgb
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = baseRgb[0];
    pixels[i + 1] = baseRgb[1];
    pixels[i + 2] = baseRgb[2];
    pixels[i + 3] = 255;
  }

  const outPos = new Float32Array(qCount * 12); // 4 verts * 3
  const outNorm = new Float32Array(qCount * 12);
  const outUv = new Float32Array(qCount * 8); // 4 verts * 2
  const outIdx = new Uint32Array(qCount * 6);

  const nViews = views.length;

  for (let q = 0; q < qCount; q++) {
    const [i0, i1, i2, i3] = quads[q];
    const col = q % gridCols;
    const row = Math.floor(q / gridCols);
    const x0 = col * cellPx + pad;
    const y0 = row * cellPx + pad;

    // Normalized 3D positions of the 4 quad corners
    const p0x = normPos[i0 * 3], p0y = normPos[i0 * 3 + 1], p0z = normPos[i0 * 3 + 2];
    const p1x = normPos[i1 * 3], p1y = normPos[i1 * 3 + 1], p1z = normPos[i1 * 3 + 2];
    const p2x = normPos[i2 * 3], p2y = normPos[i2 * 3 + 1], p2z = normPos[i2 * 3 + 2];
    const p3x = normPos[i3 * 3], p3y = normPos[i3 * 3 + 1], p3z = normPos[i3 * 3 + 2];

    // Smooth vertex normals of the 4 quad corners
    const n0x = smoothNormals[i0 * 3], n0y = smoothNormals[i0 * 3 + 1], n0z = smoothNormals[i0 * 3 + 2];
    const n1x = smoothNormals[i1 * 3], n1y = smoothNormals[i1 * 3 + 1], n1z = smoothNormals[i1 * 3 + 2];
    const n2x = smoothNormals[i2 * 3], n2y = smoothNormals[i2 * 3 + 1], n2z = smoothNormals[i2 * 3 + 2];
    const n3x = smoothNormals[i3 * 3], n3y = smoothNormals[i3 * 3 + 1], n3z = smoothNormals[i3 * 3 + 2];

    // Shade interior texels (inner × inner)
    for (let iv = 0; iv < inner; iv++) {
      const t = (iv + 0.5) / inner;
      const omt = 1 - t;
      const pyRow = (y0 + iv) * atlasW;

      for (let iu = 0; iu < inner; iu++) {
        const s = (iu + 0.5) / inner;
        const oms = 1 - s;

        const w0 = oms * omt;
        const w1 = s * omt;
        const w2 = s * t;
        const w3 = oms * t;

        const px = w0 * p0x + w1 * p1x + w2 * p2x + w3 * p3x;
        const py = w0 * p0y + w1 * p1y + w2 * p2y + w3 * p3y;
        const pz = w0 * p0z + w1 * p1z + w2 * p2z + w3 * p3z;

        let nx = w0 * n0x + w1 * n1x + w2 * n2x + w3 * n3x;
        let ny = w0 * n0y + w1 * n1y + w2 * n2y + w3 * n3y;
        let nz = w0 * n0z + w1 * n1z + w2 * n2z + w3 * n3z;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumW = 0;

        for (let k = 0; k < nViews; k++) {
          const v = views[k];
          const cosA = nx * v.dirX + ny * v.dirY + nz * v.dirZ;
          if (cosA <= 0.04) continue;

          const uImg = Math.max(0, Math.min(1, px * v.rightX + py * v.rightY + pz * v.rightZ + 0.5));
          const vImg = Math.max(0, Math.min(1, 0.5 - (px * v.upX + py * v.upY + pz * v.upZ)));

          // Suppress grazing silhouette rims so oblique edge slivers never smear onto neighboring faces
          const d2d = sampleSdf2D(v, uImg, vImg);
          const rim = Math.max(0.03, Math.min(1.0, -d2d / 0.07));

          // Sharp 7th-power angular weight keeps text/logos 100% crisp on primary faces
          // while blending corners smoothly across 45° transitions!
          const c2 = cosA * cosA;
          const c6 = c2 * c2 * c2;
          const weight = c6 * cosA * (rim * rim);

          // Bilinear sample from edge-bled textureData
          const fx = uImg * (v.texW - 1);
          const fy = vImg * (v.texH - 1);
          const tx0 = fx | 0;
          const ty0 = fy | 0;
          const tx1 = tx0 < v.texW - 1 ? tx0 + 1 : tx0;
          const ty1 = ty0 < v.texH - 1 ? ty0 + 1 : ty0;
          const dx = fx - tx0;
          const dy = fy - ty0;

          const td = v.texData;
          const o00 = (ty0 * v.texW + tx0) * 4;
          const o10 = (ty0 * v.texW + tx1) * 4;
          const o01 = (ty1 * v.texW + tx0) * 4;
          const o11 = (ty1 * v.texW + tx1) * 4;

          const b00 = (1 - dx) * (1 - dy);
          const b10 = dx * (1 - dy);
          const b01 = (1 - dx) * dy;
          const b11 = dx * dy;

          sumR += (td[o00] * b00 + td[o10] * b10 + td[o01] * b01 + td[o11] * b11) * weight;
          sumG += (td[o00 + 1] * b00 + td[o10 + 1] * b10 + td[o01 + 1] * b01 + td[o11 + 1] * b11) * weight;
          sumB += (td[o00 + 2] * b00 + td[o10 + 2] * b10 + td[o01 + 2] * b01 + td[o11 + 2] * b11) * weight;
          sumW += weight;
        }

        const dstOff = (pyRow + x0 + iu) * 4;
        if (sumW > 1e-6) {
          const invW = 1 / sumW;
          pixels[dstOff] = Math.round(sumR * invW);
          pixels[dstOff + 1] = Math.round(sumG * invW);
          pixels[dstOff + 2] = Math.round(sumB * invW);
        } else {
          pixels[dstOff] = baseRgb[0];
          pixels[dstOff + 1] = baseRgb[1];
          pixels[dstOff + 2] = baseRgb[2];
        }
        pixels[dstOff + 3] = 255;
      }
    }

    // Extrude 1px gutter border around the tile so bilinear filtering never bleeds across quad tiles
    const copyPx = (sx: number, sy: number, dx: number, dy: number) => {
      const sOff = (sy * atlasW + sx) * 4;
      const dOff = (dy * atlasW + dx) * 4;
      pixels[dOff] = pixels[sOff];
      pixels[dOff + 1] = pixels[sOff + 1];
      pixels[dOff + 2] = pixels[sOff + 2];
      pixels[dOff + 3] = 255;
    };

    for (let i = 0; i < inner; i++) {
      copyPx(x0 + i, y0, x0 + i, y0 - 1); // top gutter
      copyPx(x0 + i, y0 + inner - 1, x0 + i, y0 + inner); // bottom gutter
      copyPx(x0, y0 + i, x0 - 1, y0 + i); // left gutter
      copyPx(x0 + inner - 1, y0 + i, x0 + inner, y0 + i); // right gutter
    }
    copyPx(x0, y0, x0 - 1, y0 - 1);
    copyPx(x0 + inner - 1, y0, x0 + inner, y0 - 1);
    copyPx(x0, y0 + inner - 1, x0 - 1, y0 + inner);
    copyPx(x0 + inner - 1, y0 + inner - 1, x0 + inner, y0 + inner);

    // Emit 4 vertices + 2 triangles for quad q
    const qVerts = [i0, i1, i2, i3];
    const vBase = q * 4;
    for (let c = 0; c < 4; c++) {
      const srcVi = qVerts[c];
      const pOff = (vBase + c) * 3;
      outPos[pOff] = physVerts[srcVi * 3];
      outPos[pOff + 1] = physVerts[srcVi * 3 + 1];
      outPos[pOff + 2] = physVerts[srcVi * 3 + 2];

      outNorm[pOff] = smoothNormals[srcVi * 3];
      outNorm[pOff + 1] = smoothNormals[srcVi * 3 + 1];
      outNorm[pOff + 2] = smoothNormals[srcVi * 3 + 2];
    }

    const uLeft = x0 / atlasW;
    const uRight = (x0 + inner) / atlasW;
    const vTop = 1 - y0 / atlasH;
    const vBot = 1 - (y0 + inner) / atlasH;

    const uOff = vBase * 2;
    outUv[uOff] = uLeft;      outUv[uOff + 1] = vTop; // v0: s=0, t=0
    outUv[uOff + 2] = uRight; outUv[uOff + 3] = vTop; // v1: s=1, t=0
    outUv[uOff + 4] = uRight; outUv[uOff + 5] = vBot; // v2: s=1, t=1
    outUv[uOff + 6] = uLeft;  outUv[uOff + 7] = vBot; // v3: s=0, t=1

    const iOff = q * 6;
    outIdx[iOff] = vBase;
    outIdx[iOff + 1] = vBase + 1;
    outIdx[iOff + 2] = vBase + 2;
    outIdx[iOff + 3] = vBase;
    outIdx[iOff + 4] = vBase + 2;
    outIdx[iOff + 5] = vBase + 3;
  }

  ctx.putImageData(imgData, 0, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  geo.setIndex(new THREE.BufferAttribute(outIdx, 1));

  return { geometry: geo, atlasCanvas };
}

function sampleAverageUndersideColor(views: CameraView[]): [number, number, number] {
  const botView = views.find((v) => v.kind === 'bottom');
  if (botView) {
    const cx = botView.texW >> 1;
    const cy = botView.texH >> 1;
    const idx = (cy * botView.texW + cx) * 4;
    return [botView.texData[idx], botView.texData[idx + 1], botView.texData[idx + 2]];
  }
  let r = 0, g = 0, b = 0, cnt = 0;
  for (const v of views) {
    if (v.kind !== 'horizontal') continue;
    const y = Math.max(0, Math.floor(v.texH * 0.88));
    for (let s = 0.25; s <= 0.75; s += 0.125) {
      const x = Math.floor(v.texW * s);
      const idx = (y * v.texW + x) * 4;
      r += v.texData[idx];
      g += v.texData[idx + 1];
      b += v.texData[idx + 2];
      cnt++;
    }
  }
  if (cnt === 0) return [40, 44, 52];
  return [Math.round(r / cnt), Math.round(g / cnt), Math.round(b / cnt)];
}

function prepareCameraViews(
  photos: PhotoItem[],
  activePhoto: PhotoItem,
  activeProcessed: ProcessedImage2D,
  state: StudioState,
  objectIsWiderThanDeep: boolean
): CameraView[] {
  const roleAngleDeg: Partial<Record<PhotoRole, number>> = {
    front: 0,
    auto34Right: 38,
    right: 90,
    back: 180,
    left: 270,
    auto34Left: 322,
  };

  const usedAngles: number[] = [];
  const extraIndices: number[] = [];

  photos.forEach((p, idx) => {
    if (p.role === 'top' || p.role === 'bottom') return;
    const deg = roleAngleDeg[p.role];
    if (deg === undefined) {
      extraIndices.push(idx);
    } else if (usedAngles.some((a) => Math.abs(a - deg) < 5)) {
      extraIndices.push(idx);
    } else {
      usedAngles.push(deg);
    }
  });

  const extraAngles = new Map<number, number>();
  if (extraIndices.length > 0) {
    const totalHoriz = usedAngles.length + extraIndices.length;
    const candidates: number[] = [];
    for (let i = 0; i < totalHoriz * 2; i++) {
      candidates.push(((i * 360) / (totalHoriz * 2)) % 360);
    }
    for (const idx of extraIndices) {
      let bestDeg = 0;
      let bestMinDist = -1;
      for (const c of candidates) {
        let minDist = 360;
        for (const u of usedAngles) {
          const diff = Math.abs(((c - u + 540) % 360) - 180);
          if (diff < minDist) minDist = diff;
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestDeg = c;
        }
      }
      usedAngles.push(bestDeg);
      extraAngles.set(idx, bestDeg);
    }
  }

  return photos.map((photo, idx) => {
    const processed =
      photo.id === activePhoto.id
        ? activeProcessed
        : processImage2D(photo.rawCanvas, {
            bgCutMode: state.bgCutMode,
            bgTolerance: state.bgTolerance,
            edgeErode: state.edgeErode,
            fillConvexHull: state.fillConvexHull,
            invertMask: state.invertMask,
          });

    const tCtx = processed.textureCanvas.getContext('2d', { willReadFrequently: true })!;
    const tImg = tCtx.getImageData(0, 0, processed.textureCanvas.width, processed.textureCanvas.height);

    const sdf = computeExact2DSdf(processed.mask, processed.maskWidth, processed.maskHeight);

    if (photo.role === 'top' || photo.role === 'bottom') {
      const isTop = photo.role === 'top';
      // Auto-align major axis of top/bottom photo with major horizontal axis of the 3D object!
      const photoIsLandscape = processed.aspect >= 1.0;
      const needs90Rot = photoIsLandscape !== objectIsWiderThanDeep;

      if (!needs90Rot) {
        return {
          photo,
          processed,
          texData: tImg.data,
          texW: tImg.width,
          texH: tImg.height,
          kind: isTop ? 'top' : 'bottom',
          dirX: 0, dirY: isTop ? 1 : -1, dirZ: 0,
          rightX: 1, rightY: 0, rightZ: 0,
          upX: 0, upY: 0, upZ: isTop ? -1 : 1,
          sdf,
          sdfW: processed.maskWidth,
          sdfH: processed.maskHeight,
        };
      }
      return {
        photo,
        processed,
        texData: tImg.data,
        texW: tImg.width,
        texH: tImg.height,
        kind: isTop ? 'top' : 'bottom',
        dirX: 0, dirY: isTop ? 1 : -1, dirZ: 0,
        rightX: 0, rightY: 0, rightZ: 1,
        upX: isTop ? 1 : -1, upY: 0, upZ: 0,
        sdf,
        sdfW: processed.maskWidth,
        sdfH: processed.maskHeight,
      };
    }

    const deg = extraAngles.has(idx)
      ? extraAngles.get(idx)!
      : (roleAngleDeg[photo.role] ?? (idx * 360) / Math.max(1, photos.length));
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);

    return {
      photo,
      processed,
      texData: tImg.data,
      texW: tImg.width,
      texH: tImg.height,
      kind: 'horizontal',
      dirX: sinA,
      dirY: 0,
      dirZ: cosA,
      rightX: cosA,
      rightY: 0,
      rightZ: -sinA,
      upX: 0,
      upY: 1,
      upZ: 0,
      sdf,
      sdfW: processed.maskWidth,
      sdfH: processed.maskHeight,
    };
  });
}

function countDistinctHorizontalAngles(views: CameraView[]): number {
  const dirs: [number, number][] = [];
  for (const v of views) {
    const exists = dirs.some(
      ([dx, dz]) => Math.abs(dx * v.dirX + dz * v.dirZ) > 0.96
    );
    if (!exists) dirs.push([v.dirX, v.dirZ]);
  }
  return dirs.length;
}

export function createBumpCanvasFromAtlas(source: HTMLCanvasElement): HTMLCanvasElement {
  const bw = Math.min(768, source.width);
  const bh = Math.min(768, source.height);
  const bump = document.createElement('canvas');
  bump.width = bw;
  bump.height = bh;
  const bctx = bump.getContext('2d', { willReadFrequently: true })!;
  bctx.drawImage(source, 0, 0, bw, bh);
  const img = bctx.getImageData(0, 0, bw, bh);
  const d = img.data;

  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = lum;
    d[i + 1] = lum;
    d[i + 2] = lum;
    d[i + 3] = 255;
  }
  bctx.putImageData(img, 0, 0);
  return bump;
}

function computeExact2DSdf(mask: Uint8Array, w: number, h: number): Float32Array {
  const outsideDist = edt2D(mask, w, h, 1);
  const insideDist = edt2D(mask, w, h, 0);
  const norm = 1 / Math.max(w, h);
  const sdf = new Float32Array(w * h);
  for (let i = 0; i < sdf.length; i++) {
    sdf[i] = mask[i] ? -(insideDist[i] - 0.5) * norm : (outsideDist[i] - 0.5) * norm;
  }
  return sdf;
}

function edt2D(mask: Uint8Array, w: number, h: number, targetVal: number): Float32Array {
  const INF = 1e9;
  const g = new Float32Array(w * h);

  for (let x = 0; x < w; x++) {
    let dist = INF;
    for (let y = 0; y < h; y++) {
      if (mask[y * w + x] === targetVal) dist = 0;
      else if (dist < INF) dist += 1;
      g[y * w + x] = dist * dist;
    }
    dist = INF;
    for (let y = h - 1; y >= 0; y--) {
      if (mask[y * w + x] === targetVal) dist = 0;
      else if (dist < INF) dist += 1;
      const d2 = dist * dist;
      if (d2 < g[y * w + x]) g[y * w + x] = d2;
    }
  }

  const out = new Float32Array(w * h);
  const v = new Int32Array(w);
  const z = new Float32Array(w + 1);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;

    for (let q = 1; q < w; q++) {
      const fq = g[row + q];
      let s = ((fq + q * q) - (g[row + v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((fq + q * q) - (g[row + v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }

    k = 0;
    for (let q = 0; q < w; q++) {
      while (z[k + 1] < q) k++;
      const dx = q - v[k];
      out[row + q] = Math.sqrt(dx * dx + g[row + v[k]]);
    }
  }
  return out;
}

function sampleSdf2D(v: CameraView, uNorm: number, vNorm: number): number {
  const overU = uNorm < 0 ? -uNorm : uNorm > 1 ? uNorm - 1 : 0;
  const overV = vNorm < 0 ? -vNorm : vNorm > 1 ? vNorm - 1 : 0;
  const extra = Math.hypot(overU, overV);

  const cu = Math.max(0, Math.min(1, uNorm)) * (v.sdfW - 1);
  const cv = Math.max(0, Math.min(1, vNorm)) * (v.sdfH - 1);
  const x0 = Math.floor(cu);
  const y0 = Math.floor(cv);
  const x1 = Math.min(v.sdfW - 1, x0 + 1);
  const y1 = Math.min(v.sdfH - 1, y0 + 1);
  const fx = cu - x0;
  const fy = cv - y0;

  const s00 = v.sdf[y0 * v.sdfW + x0];
  const s10 = v.sdf[y0 * v.sdfW + x1];
  const s01 = v.sdf[y1 * v.sdfW + x0];
  const s11 = v.sdf[y1 * v.sdfW + x1];

  return (
    s00 * (1 - fx) * (1 - fy) +
    s10 * fx * (1 - fy) +
    s01 * (1 - fx) * fy +
    s11 * fx * fy +
    extra
  );
}

function extractSurfaceNets(
  grid: Float32Array,
  gx: number,
  gy: number,
  gz: number
): {
  vertices: number[];
  indices: number[];
  quads: [number, number, number, number][];
} {
  const cellVertIndex = new Int32Array((gx - 1) * (gy - 1) * (gz - 1));
  cellVertIndex.fill(-1);

  const vertices: number[] = [];
  const indices: number[] = [];
  const quads: [number, number, number, number][] = [];

  const idx3 = (x: number, y: number, z: number) => (z * gy + y) * gx + x;
  const cellIdx = (x: number, y: number, z: number) => (z * (gy - 1) + y) * (gx - 1) + x;

  const cubeCorners: [number, number, number][] = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const cubeEdges: [number, number][] = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  const vals = new Float32Array(8);

  for (let z = 0; z < gz - 1; z++) {
    for (let y = 0; y < gy - 1; y++) {
      for (let x = 0; x < gx - 1; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = cubeCorners[c];
          const v = grid[idx3(x + dx, y + dy, z + dz)];
          vals[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, crossings = 0;
        for (const [e0, e1] of cubeEdges) {
          const v0 = vals[e0];
          const v1 = vals[e1];
          if ((v0 < 0) !== (v1 < 0)) {
            const t = v0 / (v0 - v1);
            const c0 = cubeCorners[e0];
            const c1 = cubeCorners[e1];
            sx += x + c0[0] + t * (c1[0] - c0[0]);
            sy += y + c0[1] + t * (c1[1] - c0[1]);
            sz += z + c0[2] + t * (c1[2] - c0[2]);
            crossings++;
          }
        }

        if (crossings > 0) {
          cellVertIndex[cellIdx(x, y, z)] = vertices.length / 3;
          vertices.push(sx / crossings, sy / crossings, sz / crossings);
        }
      }
    }
  }

  const emitQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (!flip) {
      quads.push([a, b, c, d]);
      indices.push(a, b, c, a, c, d);
    } else {
      quads.push([a, d, c, b]);
      indices.push(a, d, c, a, c, b);
    }
  };

  for (let z = 1; z < gz - 1; z++) {
    for (let y = 1; y < gy - 1; y++) {
      for (let x = 1; x < gx - 1; x++) {
        const v0 = grid[idx3(x, y, z)];
        const in0 = v0 < 0;

        if (x < gx - 1) {
          const in1 = grid[idx3(x + 1, y, z)] < 0;
          if (in0 !== in1) {
            emitQuad(
              cellVertIndex[cellIdx(x, y - 1, z - 1)],
              cellVertIndex[cellIdx(x, y, z - 1)],
              cellVertIndex[cellIdx(x, y, z)],
              cellVertIndex[cellIdx(x, y - 1, z)],
              !in0
            );
          }
        }

        if (y < gy - 1) {
          const in1 = grid[idx3(x, y + 1, z)] < 0;
          if (in0 !== in1) {
            emitQuad(
              cellVertIndex[cellIdx(x - 1, y, z - 1)],
              cellVertIndex[cellIdx(x - 1, y, z)],
              cellVertIndex[cellIdx(x, y, z)],
              cellVertIndex[cellIdx(x, y, z - 1)],
              !in0
            );
          }
        }

        if (z < gz - 1) {
          const in1 = grid[idx3(x, y, z + 1)] < 0;
          if (in0 !== in1) {
            emitQuad(
              cellVertIndex[cellIdx(x - 1, y - 1, z)],
              cellVertIndex[cellIdx(x, y - 1, z)],
              cellVertIndex[cellIdx(x, y, z)],
              cellVertIndex[cellIdx(x - 1, y, z)],
              !in0
            );
          }
        }
      }
    }
  }

  return { vertices, indices, quads };
}

function taubinSmoothMesh(vertices: number[], indices: number[], iterations: number): void {
  const vCount = vertices.length / 3;
  const adj: number[][] = Array.from({ length: vCount }, () => []);

  const addEdge = (a: number, b: number) => {
    if (!adj[a].includes(b)) adj[a].push(b);
    if (!adj[b].includes(a)) adj[b].push(a);
  };

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  const temp = new Float32Array(vertices.length);

  const laplacianStep = (weight: number) => {
    for (let i = 0; i < vCount; i++) {
      const nbrs = adj[i];
      if (nbrs.length === 0) {
        temp[i * 3] = vertices[i * 3];
        temp[i * 3 + 1] = vertices[i * 3 + 1];
        temp[i * 3 + 2] = vertices[i * 3 + 2];
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const n = nbrs[k] * 3;
        ax += vertices[n];
        ay += vertices[n + 1];
        az += vertices[n + 2];
      }
      const inv = 1 / nbrs.length;
      ax *= inv;
      ay *= inv;
      az *= inv;

      const vx = vertices[i * 3];
      const vy = vertices[i * 3 + 1];
      const vz = vertices[i * 3 + 2];

      temp[i * 3] = vx + weight * (ax - vx);
      temp[i * 3 + 1] = vy + weight * (ay - vy);
      temp[i * 3 + 2] = vz + weight * (az - vz);
    }
    for (let j = 0; j < vertices.length; j++) {
      vertices[j] = temp[j];
    }
  };

  for (let it = 0; it < iterations; it++) {
    laplacianStep(0.5);
    laplacianStep(-0.53);
  }
}
