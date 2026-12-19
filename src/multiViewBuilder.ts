import * as THREE from 'three';
import { processImage2D } from './imageProcessor';
import type { PhotoItem, PhotoRole, ProcessedImage2D, StudioState } from './types';

interface CameraView {
  photo: PhotoItem;
  processed: ProcessedImage2D;
  kind: 'horizontal' | 'top' | 'bottom';
  azimuthRad: number;
  // Outward camera direction (unit vector from object center toward camera)
  dirX: number;
  dirY: number;
  dirZ: number;
  // Image +U (right) axis in 3D space
  rightX: number;
  rightY: number;
  rightZ: number;
  // Image +V (up) axis in 3D space
  upX: number;
  upY: number;
  upZ: number;
  // Smooth 2D signed distance field on maskWidth × maskHeight (negative = inside silhouette)
  sdf: Float32Array;
  sdfW: number;
  sdfH: number;
  // Atlas tile bounds [u0, v0, uSpan, vSpan] in UV space (Y-up)
  u0: number;
  v0: number;
  uSpan: number;
  vSpan: number;
}

/**
 * Reconstructs a true 3D volumetric mesh from 1..N photos using Visual Hull Space Carving
 * (intersection of exact 2D Euclidean Signed Distance Fields from every camera angle),
 * extracts a watertight manifold mesh via Surface Nets, applies volume-preserving Taubin
 * smoothing, and packs ALL uploaded photos into a high-resolution Texture Atlas + Bump Map.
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
  // 1. Prepare processed images and camera orientations for ALL uploaded photos
  const views = prepareCameraViews(photos, activePhoto, activeProcessed, state);
  const { atlasCanvas, bumpCanvas } = buildMultiPhotoAtlas(views, state.ecoMode ? 1024 : 1536);

  // 2. Build 3D Signed Distance Grid (Visual Hull space carving)
  const res = state.ecoMode
    ? Math.min(52, state.multiViewResolution)
    : state.multiViewResolution;
  const nx = res;
  const ny = res;
  const nz = res;

  // Pad by 1 voxel on every side with positive SDF (+1) so Surface Nets is strictly closed
  const gx = nx + 2;
  const gy = ny + 2;
  const gz = nz + 2;
  const grid = new Float32Array(gx * gy * gz);
  grid.fill(1.0);

  const horizViews = views.filter((v) => v.kind === 'horizontal');
  const uniqueAngles = countDistinctHorizontalAngles(horizViews);
  const inflateSingleView = views.length === 1 || uniqueAngles <= 1;
  const reliefStrength = state.surfaceDetail * 0.06;

  for (let iz = 1; iz <= nz; iz++) {
    const z = (iz - 0.5) / nz - 0.5; // [-0.5, 0.5]
    for (let iy = 1; iy <= ny; iy++) {
      const y = (iy - 0.5) / ny - 0.5; // [-0.5, 0.5]
      for (let ix = 1; ix <= nx; ix++) {
        const x = (ix - 0.5) / nx - 0.5; // [-0.5, 0.5]

        let maxSdf = -Infinity;

        for (let k = 0; k < views.length; k++) {
          const v = views[k];
          // Project 3D point (x, y, z) onto camera k's normalized 2D image plane [-0.5, 0.5]^2
          const pu = x * v.rightX + y * v.rightY + z * v.rightZ;
          const pv = x * v.upX + y * v.upY + z * v.upZ;
          const d2d = sampleSdf2D(v, pu + 0.5, 0.5 - pv);
          if (d2d > maxSdf) maxSdf = d2d;
        }

        if (inflateSingleView) {
          // Smooth organic 3D inflation along camera depth when only 1 angle (or Front+Back) is available:
          // Thickness profile swells smoothly based on distance inside the 2D silhouette!
          const insideDepth = Math.max(0, -maxSdf);
          const halfThick = Math.min(0.46, Math.sqrt(Math.max(0, insideDepth * 1.45)) * 0.52);
          const primary = views[0];
          const camDepth = Math.abs(x * primary.dirX + y * primary.dirY + z * primary.dirZ);
          maxSdf = Math.max(maxSdf, camDepth - halfThick);
        }

        // Optional subtle luminance surface relief carving near the boundary
        if (reliefStrength > 0.0001 && Math.abs(maxSdf) < 0.09) {
          const v0 = views[0];
          const pu = x * v0.rightX + y * v0.rightY + z * v0.rightZ + 0.5;
          const pv = 0.5 - (x * v0.upX + y * v0.upY + z * v0.upZ);
          const lum = sampleLuminance(v0.processed.sourceData, pu, pv);
          maxSdf -= (lum - 0.5) * reliefStrength;
        }

        grid[(iz * gy + iy) * gx + ix] = maxSdf;
      }
    }
  }

  // 3. Extract watertight manifold mesh via Surface Nets
  const { vertices, indices } = extractSurfaceNets(grid, gx, gy, gz);

  // Fallback to a clean box if silhouettes failed to intersect (e.g. completely disjoint masks)
  if (vertices.length < 12 || indices.length < 12) {
    const fallback = new THREE.BoxGeometry(widthM, heightM, depthM);
    fallback.translate(0, heightM * 0.5, 0);
    return {
      geometry: fallback,
      atlasCanvas,
      bumpCanvas,
      usedPhotoCount: views.length,
    };
  }

  // 4. Volume-preserving Taubin (λ, μ) mesh smoothing removes voxel staircasing cleanly
  const smoothIters = Math.max(0, Math.min(8, state.multiViewSmooth * 2));
  if (smoothIters > 0) {
    taubinSmoothMesh(vertices, indices, smoothIters);
  }

  // 5. Normalize & scale vertices to exact real-world meters (widthM × heightM × depthM), bottom at y = 0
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

  // Keep normalized coordinates [-0.5, 0.5]^3 for accurate camera UV projection,
  // while storing physical meter coordinates for the final mesh!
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

  // Compute smooth vertex normals on the indexed mesh BEFORE un-indexing per-triangle atlas UVs
  // so shading across camera seams stays completely smooth and organic!
  const tempGeo = new THREE.BufferGeometry();
  tempGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  tempGeo.setIndex(indices);
  tempGeo.computeVertexNormals();
  const smoothNormals = tempGeo.attributes.normal.array as Float32Array;

  // 6. Assign every triangle to its best-facing uploaded photo in the Multi-Photo Texture Atlas!
  const triCount = indices.length / 3;
  const outPos = new Float32Array(triCount * 9);
  const outNorm = new Float32Array(triCount * 9);
  const outUv = new Float32Array(triCount * 6);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    // Average outward normal of the triangle in normalized space
    const fnx = smoothNormals[i0 * 3] + smoothNormals[i1 * 3] + smoothNormals[i2 * 3];
    const fny = smoothNormals[i0 * 3 + 1] + smoothNormals[i1 * 3 + 1] + smoothNormals[i2 * 3 + 1];
    const fnz = smoothNormals[i0 * 3 + 2] + smoothNormals[i1 * 3 + 2] + smoothNormals[i2 * 3 + 2];
    const fLen = Math.hypot(fnx, fny, fnz) || 1;
    const ux = fnx / fLen;
    const uy = fny / fLen;
    const uz = fnz / fLen;

    // Pick the camera view whose outward direction best matches this surface normal
    let bestView = views[0];
    let bestDot = -Infinity;
    for (let k = 0; k < views.length; k++) {
      const v = views[k];
      // Slight penalty on top/bottom views unless normal strongly faces up/down
      const weight = v.kind === 'horizontal' ? 1.0 : 0.88;
      const dot = (ux * v.dirX + uy * v.dirY + uz * v.dirZ) * weight;
      if (dot > bestDot) {
        bestDot = dot;
        bestView = v;
      }
    }

    const triVerts = [i0, i1, i2];
    for (let c = 0; c < 3; c++) {
      const vi = triVerts[c];
      const pBase = (t * 3 + c) * 3;
      const uBase = (t * 3 + c) * 2;

      outPos[pBase] = vertices[vi * 3];
      outPos[pBase + 1] = vertices[vi * 3 + 1];
      outPos[pBase + 2] = vertices[vi * 3 + 2];

      outNorm[pBase] = smoothNormals[vi * 3];
      outNorm[pBase + 1] = smoothNormals[vi * 3 + 1];
      outNorm[pBase + 2] = smoothNormals[vi * 3 + 2];

      // Project normalized 3D vertex into bestView's 2D plane -> [0, 1]^2 -> atlas tile UV!
      const px = normPos[vi * 3];
      const py = normPos[vi * 3 + 1];
      const pz = normPos[vi * 3 + 2];

      const localU = Math.max(
        0.004,
        Math.min(0.996, px * bestView.rightX + py * bestView.rightY + pz * bestView.rightZ + 0.5)
      );
      const localV = Math.max(
        0.004,
        Math.min(0.996, px * bestView.upX + py * bestView.upY + pz * bestView.upZ + 0.5)
      );

      outUv[uBase] = bestView.u0 + localU * bestView.uSpan;
      outUv[uBase + 1] = bestView.v0 + localV * bestView.vSpan;
    }
  }

  tempGeo.dispose();

  const finalGeo = new THREE.BufferGeometry();
  finalGeo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  finalGeo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  finalGeo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));

  return {
    geometry: finalGeo,
    atlasCanvas,
    bumpCanvas,
    usedPhotoCount: views.length,
  };
}

function prepareCameraViews(
  photos: PhotoItem[],
  activePhoto: PhotoItem,
  activeProcessed: ProcessedImage2D,
  state: StudioState
): CameraView[] {
  // Determine explicit vs automatic turntable angles so EVERY uploaded photo gets used!
  const roleAngleDeg: Partial<Record<PhotoRole, number>> = {
    front: 0,
    auto34Right: 38,
    right: 90,
    back: 180,
    left: 270,
    auto34Left: 322,
  };

  // Check if user has multiple 'extra' photos or duplicate roles -> distribute evenly around 360°
  const usedAngles: number[] = [];
  const extraIndices: number[] = [];

  photos.forEach((p, idx) => {
    if (p.role === 'top' || p.role === 'bottom') return;
    const deg = roleAngleDeg[p.role];
    if (deg === undefined) {
      extraIndices.push(idx);
    } else if (usedAngles.some((a) => Math.abs(a - deg) < 5)) {
      // Duplicate role angle: treat additional duplicates as extra turntable angles so they aren't wasted!
      extraIndices.push(idx);
    } else {
      usedAngles.push(deg);
    }
  });

  const extraAngles = new Map<number, number>();
  if (extraIndices.length > 0) {
    // Pick candidate angles around 360° furthest from already-used angles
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

    const sdf = computeExact2DSdf(processed.mask, processed.maskWidth, processed.maskHeight);

    if (photo.role === 'top') {
      return {
        photo,
        processed,
        kind: 'top',
        azimuthRad: 0,
        dirX: 0, dirY: 1, dirZ: 0,
        rightX: 1, rightY: 0, rightZ: 0,
        upX: 0, upY: 0, upZ: -1,
        sdf,
        sdfW: processed.maskWidth,
        sdfH: processed.maskHeight,
        u0: 0, v0: 0, uSpan: 1, vSpan: 1,
      };
    }

    if (photo.role === 'bottom') {
      return {
        photo,
        processed,
        kind: 'bottom',
        azimuthRad: 0,
        dirX: 0, dirY: -1, dirZ: 0,
        rightX: 1, rightY: 0, rightZ: 0,
        upX: 0, upY: 0, upZ: 1,
        sdf,
        sdfW: processed.maskWidth,
        sdfH: processed.maskHeight,
        u0: 0, v0: 0, uSpan: 1, vSpan: 1,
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
      kind: 'horizontal',
      azimuthRad: rad,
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
      u0: 0, v0: 0, uSpan: 1, vSpan: 1,
    };
  });
}

function countDistinctHorizontalAngles(views: CameraView[]): number {
  const dirs: [number, number][] = [];
  for (const v of views) {
    // Parallel or anti-parallel (Front 0° and Back 180°) share the same projection silhouette axis!
    const exists = dirs.some(
      ([dx, dz]) => Math.abs(dx * v.dirX + dz * v.dirZ) > 0.96
    );
    if (!exists) dirs.push([v.dirX, v.dirZ]);
  }
  return dirs.length;
}

/**
 * Packs all N camera views into a single high-resolution Texture Atlas canvas + grayscale Bump Map canvas
 * with 4px extruded gutter borders around each tile so mipmaps never bleed across tiles!
 */
function buildMultiPhotoAtlas(
  views: CameraView[],
  atlasSize: number
): { atlasCanvas: HTMLCanvasElement; bumpCanvas: HTMLCanvasElement } {
  const n = views.length;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);

  const atlasW = atlasSize;
  const atlasH = Math.max(256, Math.round((atlasSize * rows) / cols));
  const cellW = Math.floor(atlasW / cols);
  const cellH = Math.floor(atlasH / rows);
  const pad = 4;

  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = atlasW;
  atlasCanvas.height = atlasH;
  const ctx = atlasCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, atlasW, atlasH);

  views.forEach((v, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = col * cellW;
    const y0 = row * cellH;
    const innerW = Math.max(16, cellW - pad * 2);
    const innerH = Math.max(16, cellH - pad * 2);

    // Fill outer cell slightly larger first for bleed-free border gutter, then crisp inner tile
    ctx.drawImage(v.processed.textureCanvas, x0, y0, cellW, cellH);
    ctx.drawImage(v.processed.textureCanvas, x0 + pad, y0 + pad, innerW, innerH);

    // Convert canvas top-down Y into WebGL bottom-up UV coordinates
    v.u0 = (x0 + pad) / atlasW;
    v.uSpan = innerW / atlasW;
    v.v0 = 1 - (y0 + pad + innerH) / atlasH;
    v.vSpan = innerH / atlasH;
  });

  // Generate matching grayscale high-frequency Bump Map canvas for realistic studio light glints
  const bumpCanvas = createBumpCanvasFromAtlas(atlasCanvas);
  return { atlasCanvas, bumpCanvas };
}

/**
 * Generates a subtle grayscale bump map from any texture canvas so text, seams, and surface details
 * catch realistic 3D specular highlights at zero extra polygon cost.
 */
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

/**
 * Exact 2D Euclidean Signed Distance Transform (Meijster separable 1D+1D algorithm).
 * Returns normalized distance in image-width units: negative inside mask=1, positive outside mask=0.
 */
function computeExact2DSdf(mask: Uint8Array, w: number, h: number): Float32Array {
  const outsideDist = edt2D(mask, w, h, 1); // distance to nearest foreground (1)
  const insideDist = edt2D(mask, w, h, 0); // distance to nearest background (0)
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

  // Pass 1: Vertical 1D squared distance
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

  // Pass 2: Horizontal 1D lower envelope of parabolas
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
  // Outside [0, 1]^2, extrapolate smoothly so points outside camera bounds stay positive (outside)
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

  const val =
    s00 * (1 - fx) * (1 - fy) +
    s10 * fx * (1 - fy) +
    s01 * (1 - fx) * fy +
    s11 * fx * fy;

  return val + extra;
}

function sampleLuminance(src: ImageData, uNorm: number, vNorm: number): number {
  const x = Math.max(0, Math.min(src.width - 1, Math.floor(uNorm * src.width)));
  const y = Math.max(0, Math.min(src.height - 1, Math.floor(vNorm * src.height)));
  const idx = (y * src.width + x) * 4;
  return (0.299 * src.data[idx] + 0.587 * src.data[idx + 1] + 0.114 * src.data[idx + 2]) / 255;
}

/**
 * Naive Surface Nets isosurface extraction at f = 0.
 * Produces a 100% closed, watertight manifold mesh with outward-facing CCW triangles.
 */
function extractSurfaceNets(
  grid: Float32Array,
  gx: number,
  gy: number,
  gz: number
): { vertices: number[]; indices: number[] } {
  const cellVertIndex = new Int32Array((gx - 1) * (gy - 1) * (gz - 1));
  cellVertIndex.fill(-1);

  const vertices: number[] = [];
  const indices: number[] = [];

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

  // Step 1: Place one interpolated vertex in every surface-crossing cell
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
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, d, c, a, c, b);
    }
  };

  // Step 2: Connect 4 cells around every sign-changing interior grid edge
  for (let z = 1; z < gz - 1; z++) {
    for (let y = 1; y < gy - 1; y++) {
      for (let x = 1; x < gx - 1; x++) {
        const v0 = grid[idx3(x, y, z)];
        const in0 = v0 < 0;

        // X-edge: (x, y, z) -> (x+1, y, z)
        if (x < gx - 2) {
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

        // Y-edge: (x, y, z) -> (x, y+1, z)
        if (y < gy - 2) {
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

        // Z-edge: (x, y, z) -> (x, y, z+1)
        if (z < gz - 2) {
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

  return { vertices, indices };
}

/**
 * Taubin (λ = 0.5, μ = -0.53) smoothing: eliminates voxel faceting without shrinking volume.
 */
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
