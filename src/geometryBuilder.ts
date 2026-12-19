import * as THREE from 'three';
import { extractLatheProfile, extractShapesFromMask, processImage2D } from './imageProcessor';
import { extractPerspectiveBoxTextures } from './perspectiveBox';
import type { PhotoItem, ProcessedImage2D, ScaleReference, StudioState } from './types';

export interface BuiltModelResult {
  group: THREE.Group;
  triangleCount: number;
  dispose: () => void;
}

/**
 * Builds the 3D object from 1..N uploaded photos in EXACT physical scale:
 * 1 Three.js unit = 1 meter (glTF / WebXR / AR Quick Look standard).
 * Object bottom always rests at y = 0 so AR placement sits naturally on tables/floors.
 */
export function build3DObject(
  processed: ProcessedImage2D,
  state: StudioState,
  photos: PhotoItem[],
  activePhoto: PhotoItem
): BuiltModelResult {
  const widthM = Math.max(0.01, state.widthCm / 100);
  const heightM = Math.max(0.01, state.heightCm / 100);
  const depthM = Math.max(0.002, state.depthCm / 100);

  const effectiveSideColor = state.autoSideColor ? processed.dominantEdgeHex : state.sideColor;

  const extraTextures: THREE.Texture[] = [];
  const makeTex = (
    canvas: HTMLCanvasElement,
    wrapS: THREE.Wrapping = THREE.ClampToEdgeWrapping
  ) => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = wrapS;
    t.anisotropy = state.ecoMode ? 2 : 8;
    t.needsUpdate = true;
    extraTextures.push(t);
    return t;
  };

  const primaryTex = makeTex(processed.textureCanvas);

  const frontMat = new THREE.MeshStandardMaterial({
    map: primaryTex,
    roughness: state.roughness,
    metalness: state.metalness,
    side: THREE.FrontSide,
  });

  const sideMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(effectiveSideColor),
    roughness: state.roughness,
    metalness: state.metalness,
  });

  const group = new THREE.Group();
  group.name = 'Forma3D_Object';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [frontMat, sideMat];

  // Helper to get a cleanly cropped flat texture canvas for a secondary photo
  const getFlatCanvas = (photo: PhotoItem): HTMLCanvasElement => {
    if (photo.id === activePhoto.id) return processed.textureCanvas;
    const p = processImage2D(photo.rawCanvas, {
      bgCutMode: state.bgCutMode,
      bgTolerance: state.bgTolerance,
      edgeErode: state.edgeErode,
      fillConvexHull: state.fillConvexHull,
      invertMask: state.invertMask,
    });
    return p.textureCanvas;
  };

  if (state.mode === 'photoBox') {
    const texSize = state.ecoMode ? 512 : 768;
    const faceSlots: {
      front: HTMLCanvasElement | null;
      back: HTMLCanvasElement | null;
      right: HTMLCanvasElement | null;
      left: HTMLCanvasElement | null;
      top: HTMLCanvasElement | null;
      bottom: HTMLCanvasElement | null;
    } = {
      front: null,
      back: null,
      right: null,
      left: null,
      top: null,
      bottom: null,
    };

    // Pass 1: Unwarp any 3/4 perspective photos using their own 7-point cage
    for (const p of photos) {
      if (p.role === 'auto34Right' || p.role === 'auto34Left') {
        const viewSide = p.role === 'auto34Left' ? 'left' : 'right';
        const extracted = extractPerspectiveBoxTextures(p.rawCanvas, p.cage, viewSide, texSize);
        if (!faceSlots.front) {
          faceSlots.front = extracted.front;
          if (viewSide === 'right' && !faceSlots.right) faceSlots.right = extracted.side;
          if (viewSide === 'left' && !faceSlots.left) faceSlots.left = extracted.side;
          if (!faceSlots.top) faceSlots.top = extracted.top;
        } else {
          // A second 3/4 photo fills the opposite side (back + opposite lateral!)
          if (!faceSlots.back) faceSlots.back = extracted.front;
          if (viewSide === 'left' && !faceSlots.left) faceSlots.left = extracted.side;
          else if (viewSide === 'right' && !faceSlots.right) faceSlots.right = extracted.side;
          else if (!faceSlots.left) faceSlots.left = extracted.side;
          else if (!faceSlots.right) faceSlots.right = extracted.side;
          if (!faceSlots.top) faceSlots.top = extracted.top;
          else if (!faceSlots.bottom) faceSlots.bottom = extracted.top;
        }
      }
    }

    // Pass 2: Explicit flat face assignments override cleanly
    const extraPhotos: PhotoItem[] = [];
    for (const p of photos) {
      if (p.role === 'front') faceSlots.front = getFlatCanvas(p);
      else if (p.role === 'back') faceSlots.back = getFlatCanvas(p);
      else if (p.role === 'right') faceSlots.right = getFlatCanvas(p);
      else if (p.role === 'left') faceSlots.left = getFlatCanvas(p);
      else if (p.role === 'top') faceSlots.top = getFlatCanvas(p);
      else if (p.role === 'bottom') faceSlots.bottom = getFlatCanvas(p);
      else if (p.role === 'extra') extraPhotos.push(p);
    }

    // Pass 3: Extra photos fill any still-empty face slots in logical order
    const fillOrder: (keyof typeof faceSlots)[] = ['front', 'back', 'right', 'left', 'top', 'bottom'];
    for (const p of extraPhotos) {
      const slot = fillOrder.find((k) => !faceSlots[k]);
      if (slot) faceSlots[slot] = getFlatCanvas(p);
    }

    // Fallbacks so every face is populated
    const frontC = faceSlots.front || processed.textureCanvas;
    const backC = faceSlots.back || frontC;
    const rightC = faceSlots.right || faceSlots.left || frontC;
    const leftC = faceSlots.left || faceSlots.right || frontC;
    const topC = faceSlots.top;
    const bottomC = faceSlots.bottom;

    const makeFaceMat = (canvas: HTMLCanvasElement | null, fallbackColor = effectiveSideColor) => {
      const m = canvas
        ? new THREE.MeshStandardMaterial({
            map: makeTex(canvas),
            roughness: state.roughness,
            metalness: state.metalness,
          })
        : new THREE.MeshStandardMaterial({
            color: new THREE.Color(fallbackColor),
            roughness: Math.min(1, state.roughness + 0.2),
            metalness: state.metalness * 0.5,
          });
      materials.push(m);
      return m;
    };

    // Real 3D BoxGeometry in exact meters: [+x right, -x left, +y top, -y bottom, +z front, -z back]
    const boxGeo = new THREE.BoxGeometry(widthM, heightM, depthM);
    boxGeo.translate(0, heightM * 0.5, 0);
    geometries.push(boxGeo);

    const mesh = new THREE.Mesh(boxGeo, [
      makeFaceMat(rightC),
      makeFaceMat(leftC),
      makeFaceMat(topC),
      makeFaceMat(bottomC),
      makeFaceMat(frontC),
      makeFaceMat(backC),
    ]);
    mesh.name = 'MultiPhotoProductBox';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (state.mode === 'extrude') {
    const shapes = extractShapesFromMask(processed, state.extrudeSmooth);
    const bevelMax = Math.min(widthM, heightM, depthM) * 0.35;
    const bevelM = Math.min(bevelMax, Math.max(0, state.extrudeBevelCm / 100));
    const coreDepth = Math.max(0.001, depthM - bevelM * 2);

    const scaledShapes = shapes.map((s) => scaleShapeToMeters(s, widthM, heightM));

    const geo = new THREE.ExtrudeGeometry(scaledShapes, {
      depth: coreDepth,
      bevelEnabled: bevelM > 0.0002,
      bevelThickness: bevelM,
      bevelSize: bevelM * 0.85,
      bevelSegments: state.ecoMode ? 2 : 4,
      curveSegments: state.ecoMode ? 8 : 14,
    });

    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cy = bb.min.y;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    geo.translate(-cx, -cy, -cz);
    geo.computeVertexNormals();

    // Check if user supplied a 2nd photo for the back face
    const backPhoto =
      photos.find((p) => p.role === 'back') ||
      photos.find((p) => p.id !== activePhoto.id) ||
      null;

    if (backPhoto) {
      const backTex = makeTex(getFlatCanvas(backPhoto));
      const backMat = new THREE.MeshStandardMaterial({
        map: backTex,
        roughness: state.roughness,
        metalness: state.metalness,
        side: THREE.FrontSide,
      });
      materials.push(backMat);
      splitExtrudeFrontBackMaterials(geo, widthM, heightM);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, [frontMat, sideMat, backMat]);
      mesh.name = 'ExtrudedShapeDoubleSided';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else {
      remapPlanarUVs(geo, widthM, heightM);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, [frontMat, sideMat]);
      mesh.name = 'ExtrudedShape';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  } else if (state.mode === 'relief') {
    const geo = buildWatertightReliefGeometry(processed, widthM, heightM, depthM, state);
    geometries.push(geo);

    const mesh = new THREE.Mesh(geo, [frontMat, sideMat]);
    mesh.name = 'ReliefMesh';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (state.mode === 'lathe') {
    const profile = extractLatheProfile(processed);
    const scaledProfile = profile.map(
      (pt) => new THREE.Vector2(pt.x * widthM, (pt.y + 0.5) * heightM)
    );
    const segments = Math.max(12, Math.min(72, state.latheSegments));
    const geo = new THREE.LatheGeometry(scaledProfile, segments);
    geo.computeVertexNormals();
    geometries.push(geo);

    // If multiple photos are uploaded, stitch them horizontally into a full 360° panoramic wrap!
    const wrapCanvas =
      photos.length > 1
        ? stitchPanoramicTexture(photos.map((p) => getFlatCanvas(p)))
        : processed.textureCanvas;
    const latheTex = makeTex(wrapCanvas, THREE.RepeatWrapping);
    const latheMat = new THREE.MeshStandardMaterial({
      map: latheTex,
      roughness: state.roughness,
      metalness: state.metalness,
    });
    materials.push(latheMat);

    const mesh = new THREE.Mesh(geo, latheMat);
    mesh.name = 'RevolvedObject';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else {
    // Display / Box / Stand / N-Photo 3D Prism
    buildDisplayGeometry(
      group,
      widthM,
      heightM,
      depthM,
      state,
      photos,
      activePhoto,
      getFlatCanvas,
      makeTex,
      frontMat,
      sideMat,
      geometries,
      materials
    );
  }

  let triangleCount = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const g = obj.geometry;
      triangleCount += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    }
  });

  return {
    group,
    triangleCount: Math.round(triangleCount),
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      extraTextures.forEach((t) => t.dispose());
    },
  };
}

/**
 * Stitches N photos side-by-side into a single panoramic texture for 360° Lathe wrapping.
 */
function stitchPanoramicTexture(canvases: HTMLCanvasElement[]): HTMLCanvasElement {
  const n = canvases.length;
  const tileH = 512;
  const tileW = Math.max(128, Math.min(512, Math.floor(2048 / n)));
  const out = document.createElement('canvas');
  out.width = tileW * n;
  out.height = tileH;
  const ctx = out.getContext('2d')!;
  for (let i = 0; i < n; i++) {
    ctx.drawImage(canvases[i], i * tileW, 0, tileW, tileH);
  }
  return out;
}

/**
 * Splits ExtrudeGeometry cap triangles (materialIndex 0) into front (material 0)
 * and back (material 2, with horizontally un-mirrored UVs) for 2-photo extrusion!
 */
function splitExtrudeFrontBackMaterials(
  geo: THREE.BufferGeometry,
  widthM: number,
  heightM: number
): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const minX = bb.min.x;
  const minY = bb.min.y;
  const spanX = Math.max(1e-5, bb.max.x - bb.min.x || widthM);
  const spanY = Math.max(1e-5, bb.max.y - bb.min.y || heightM);

  const capGroup = geo.groups[0];
  const sideGroup = geo.groups[1];
  if (!capGroup || !sideGroup) {
    remapPlanarUVs(geo, widthM, heightM);
    return;
  }

  // Reorder non-indexed triangles in capGroup into frontCap followed by backCap
  const newPos: number[] = [];
  const newNorm: number[] = [];
  const newUv: number[] = [];

  const pushVert = (i: number, flipU: boolean) => {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    newPos.push(x, y, z);
    newNorm.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    let u = Math.max(0, Math.min(1, (x - minX) / spanX));
    if (flipU) u = 1 - u;
    const v = Math.max(0, Math.min(1, (y - minY) / spanY));
    newUv.push(u, v);
  };

  let frontCount = 0;
  let backCount = 0;
  const backTris: number[] = [];

  for (let i = capGroup.start; i < capGroup.start + capGroup.count; i += 3) {
    const nz = (norm.getZ(i) + norm.getZ(i + 1) + norm.getZ(i + 2)) / 3;
    if (nz >= 0) {
      pushVert(i, false);
      pushVert(i + 1, false);
      pushVert(i + 2, false);
      frontCount += 3;
    } else {
      backTris.push(i);
    }
  }

  for (const i of backTris) {
    pushVert(i, true);
    pushVert(i + 1, true);
    pushVert(i + 2, true);
    backCount += 3;
  }

  const sideStart = frontCount + backCount;
  let sideCount = 0;
  for (let i = sideGroup.start; i < sideGroup.start + sideGroup.count; i++) {
    newPos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    newNorm.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    newUv.push(uv.getX(i), uv.getY(i));
    sideCount++;
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(newNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  geo.clearGroups();
  geo.addGroup(0, frontCount, 0);
  geo.addGroup(frontCount, backCount, 2);
  geo.addGroup(sideStart, sideCount, 1);
}

/**
 * Builds an optional real-world scale reference object next to the main 3D model
 * (excluded from export — viewport helper only).
 */
export function buildScaleReference(
  ref: ScaleReference,
  mainWidthCm: number
): THREE.Group | null {
  if (ref === 'none') return null;

  const group = new THREE.Group();
  group.name = 'ScaleReferenceHelper';
  const offsetX = (mainWidthCm / 100) * 0.5 + 0.08;

  if (ref === 'card') {
    const w = 0.0856;
    const h = 0.054;
    const d = 0.0012;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.3 })
    );
    mesh.position.set(offsetX + w / 2, h / 2, 0);
    const chip = new THREE.Mesh(
      new THREE.BoxGeometry(0.013, 0.01, 0.0015),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.25, metalness: 0.85 })
    );
    chip.position.set(offsetX + 0.018, h * 0.52, 0);
    group.add(mesh, chip);
    return group;
  }

  if (ref === 'phone') {
    const w = 0.074;
    const h = 0.15;
    const d = 0.008;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.65 })
    );
    body.position.set(offsetX + w / 2, h / 2, 0);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 0.9, h * 0.92),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.2 })
    );
    screen.position.set(offsetX + w / 2, h / 2, d / 2 + 0.0005);
    group.add(body, screen);
    return group;
  }

  const r = 0.033;
  const h = 0.122;
  const can = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, h, 28),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.8 })
  );
  can.position.set(offsetX + r, h / 2, 0);
  group.add(can);
  return group;
}

function scaleShapeToMeters(shape: THREE.Shape, widthM: number, heightM: number): THREE.Shape {
  const pts = shape.getPoints().map((p) => new THREE.Vector2(p.x * widthM, p.y * heightM));
  const scaled = new THREE.Shape(pts);
  for (const hole of shape.holes) {
    const hPts = hole.getPoints().map((p) => new THREE.Vector2(p.x * widthM, p.y * heightM));
    scaled.holes.push(new THREE.Path(hPts));
  }
  return scaled;
}

function remapPlanarUVs(geo: THREE.BufferGeometry, widthM: number, heightM: number): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const minX = bb.min.x;
  const minY = bb.min.y;
  const spanX = Math.max(1e-5, bb.max.x - bb.min.x || widthM);
  const spanY = Math.max(1e-5, bb.max.y - bb.min.y || heightM);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const u = Math.max(0, Math.min(1, (x - minX) / spanX));
    const v = Math.max(0, Math.min(1, (y - minY) / spanY));
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

function buildWatertightReliefGeometry(
  processed: ProcessedImage2D,
  widthM: number,
  heightM: number,
  depthM: number,
  state: StudioState
): THREE.BufferGeometry {
  const maxGrid = state.ecoMode ? Math.min(96, state.reliefResolution) : state.reliefResolution;
  const aspect = processed.aspect;
  const segX = aspect >= 1 ? maxGrid : Math.max(16, Math.round(maxGrid * aspect));
  const segY = aspect >= 1 ? Math.max(16, Math.round(maxGrid / aspect)) : maxGrid;
  const cols = segX + 1;
  const rows = segY + 1;

  const { width: sw, height: sh, data: sdata } = processed.sourceData;
  let heights = new Float32Array(cols * rows);

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / segY;
    const sy = Math.min(sh - 1, Math.floor(v * sh));
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / segX;
      const sx = Math.min(sw - 1, Math.floor(u * sw));
      const idx = (sy * sw + sx) * 4;
      const a = sdata[idx + 3] / 255;
      let lum = (0.299 * sdata[idx] + 0.587 * sdata[idx + 1] + 0.114 * sdata[idx + 2]) / 255;
      if (state.reliefInvert) lum = 1 - lum;
      heights[iy * cols + ix] = lum * a;
    }
  }

  for (let pass = 0; pass < state.reliefBlur; pass++) {
    const next = new Float32Array(heights.length);
    for (let iy = 0; iy < rows; iy++) {
      for (let ix = 0; ix < cols; ix++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = Math.max(0, Math.min(rows - 1, iy + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const nx = Math.max(0, Math.min(cols - 1, ix + dx));
            sum += heights[ny * cols + nx];
            cnt++;
          }
        }
        next[iy * cols + ix] = sum / cnt;
      }
    }
    heights = next;
  }

  const baseThickness = depthM * 0.28;
  const reliefSpan = depthM * 0.72;
  const backZ = -depthM * 0.5;

  const positions: number[] = [];
  const uvs: number[] = [];
  const frontIndices: number[] = [];
  const sideIndices: number[] = [];

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / segY;
    const y = (1 - v) * heightM;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / segX;
      const x = (u - 0.5) * widthM;
      const z = backZ + baseThickness + heights[iy * cols + ix] * reliefSpan;
      positions.push(x, y, z);
      uvs.push(u, 1 - v);
    }
  }

  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = (iy + 1) * cols + ix;
      const d = c + 1;
      frontIndices.push(a, c, b, b, c, d);
    }
  }

  const backStart = positions.length / 3;
  positions.push(
    -widthM * 0.5, 0, backZ,
    widthM * 0.5, 0, backZ,
    widthM * 0.5, heightM, backZ,
    -widthM * 0.5, heightM, backZ
  );
  uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
  sideIndices.push(backStart, backStart + 2, backStart + 1, backStart, backStart + 3, backStart + 2);

  const pushQuad = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number
  ) => {
    const start = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    sideIndices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  };

  for (let ix = 0; ix < segX; ix++) {
    const f1 = ix * 3;
    const f2 = (ix + 1) * 3;
    pushQuad(
      positions[f1], positions[f1 + 1], positions[f1 + 2],
      positions[f2], positions[f2 + 1], positions[f2 + 2],
      positions[f2], positions[f2 + 1], backZ,
      positions[f1], positions[f1 + 1], backZ
    );
  }
  for (let ix = 0; ix < segX; ix++) {
    const f1 = (segY * cols + ix) * 3;
    const f2 = (segY * cols + ix + 1) * 3;
    pushQuad(
      positions[f2], positions[f2 + 1], positions[f2 + 2],
      positions[f1], positions[f1 + 1], positions[f1 + 2],
      positions[f1], positions[f1 + 1], backZ,
      positions[f2], positions[f2 + 1], backZ
    );
  }
  for (let iy = 0; iy < segY; iy++) {
    const f1 = (iy * cols) * 3;
    const f2 = ((iy + 1) * cols) * 3;
    pushQuad(
      positions[f2], positions[f2 + 1], positions[f2 + 2],
      positions[f1], positions[f1 + 1], positions[f1 + 2],
      positions[f1], positions[f1 + 1], backZ,
      positions[f2], positions[f2 + 1], backZ
    );
  }
  for (let iy = 0; iy < segY; iy++) {
    const f1 = (iy * cols + segX) * 3;
    const f2 = ((iy + 1) * cols + segX) * 3;
    pushQuad(
      positions[f1], positions[f1 + 1], positions[f1 + 2],
      positions[f2], positions[f2 + 1], positions[f2 + 2],
      positions[f2], positions[f2 + 1], backZ,
      positions[f1], positions[f1 + 1], backZ
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex([...frontIndices, ...sideIndices]);
  geo.addGroup(0, frontIndices.length, 0);
  geo.addGroup(frontIndices.length, sideIndices.length, 1);
  geo.computeVertexNormals();
  return geo;
}

function buildDisplayGeometry(
  group: THREE.Group,
  widthM: number,
  heightM: number,
  depthM: number,
  state: StudioState,
  photos: PhotoItem[],
  activePhoto: PhotoItem,
  getFlatCanvas: (p: PhotoItem) => HTMLCanvasElement,
  makeTex: (c: HTMLCanvasElement) => THREE.Texture,
  frontMat: THREE.Material,
  sideMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[]
): void {
  const style = state.displayStyle;

  if (style === 'prism') {
    // N-Photo 3D Prism: places EVERY uploaded photo on its own 3D face around a regular polygon!
    const n = Math.max(3, photos.length);
    const radius = widthM / (2 * Math.sin(Math.PI / n));

    // Top & bottom caps
    const capGeo = new THREE.CylinderGeometry(radius, radius, heightM, n, 1, false);
    capGeo.translate(0, heightM * 0.5, 0);
    // Keep only caps via simple closed prism core slightly inset
    const coreGeo = new THREE.CylinderGeometry(radius * 0.996, radius * 0.996, heightM, n);
    coreGeo.translate(0, heightM * 0.5, 0);
    capGeo.dispose();
    geometries.push(coreGeo);
    const core = new THREE.Mesh(coreGeo, sideMat);
    core.castShadow = true;
    core.receiveShadow = true;
    group.add(core);

    const apothem = radius * Math.cos(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const photo = photos[i % photos.length];
      const faceMat = new THREE.MeshStandardMaterial({
        map: makeTex(getFlatCanvas(photo)),
        roughness: state.roughness,
        metalness: state.metalness,
      });
      materials.push(faceMat);

      const angle = (i * 2 * Math.PI) / n;
      const planeGeo = new THREE.PlaneGeometry(widthM, heightM);
      geometries.push(planeGeo);
      const panel = new THREE.Mesh(planeGeo, faceMat);
      panel.position.set(
        Math.sin(angle) * (apothem + 0.0005),
        heightM * 0.5,
        Math.cos(angle) * (apothem + 0.0005)
      );
      panel.rotation.y = angle;
      panel.name = `PrismFace_${i + 1}`;
      group.add(panel);
    }
    return;
  }

  const backPhoto = photos.find((p) => p.role === 'back') || photos.find((p) => p.id !== activePhoto.id);
  const backMat = backPhoto
    ? new THREE.MeshStandardMaterial({
        map: makeTex(getFlatCanvas(backPhoto)),
        roughness: state.roughness,
        metalness: state.metalness,
      })
    : frontMat;
  if (backMat !== frontMat) materials.push(backMat);

  if (style === 'box') {
    const rightP = photos.find((p) => p.role === 'right') || photos[2];
    const leftP = photos.find((p) => p.role === 'left') || photos[3] || rightP;
    const topP = photos.find((p) => p.role === 'top') || photos[4];
    const bottomP = photos.find((p) => p.role === 'bottom') || photos[5];

    const optMat = (p?: PhotoItem) => {
      if (!p) return sideMat;
      const m = new THREE.MeshStandardMaterial({
        map: makeTex(getFlatCanvas(p)),
        roughness: state.roughness,
        metalness: state.metalness,
      });
      materials.push(m);
      return m;
    };

    const boxGeo = new THREE.BoxGeometry(widthM, heightM, depthM);
    boxGeo.translate(0, heightM * 0.5, 0);
    geometries.push(boxGeo);
    const mesh = new THREE.Mesh(boxGeo, [
      optMat(rightP),
      optMat(leftP),
      optMat(topP),
      optMat(bottomP),
      frontMat,
      backMat,
    ]);
    mesh.name = 'DisplayBox';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return;
  }

  if (style === 'stand') {
    const r = Math.min(widthM, heightM) * 0.1;
    const hw = widthM * 0.5;
    const hh = heightM * 0.5;
    const shape = new THREE.Shape();
    shape.moveTo(-hw + r, -hh);
    shape.lineTo(hw - r, -hh);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
    shape.lineTo(hw, hh - r);
    shape.quadraticCurveTo(hw, hh, hw - r, hh);
    shape.lineTo(-hw + r, hh);
    shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
    shape.lineTo(-hw, -hh + r);
    shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: depthM,
      bevelEnabled: true,
      bevelThickness: Math.min(depthM * 0.2, 0.004),
      bevelSize: Math.min(depthM * 0.2, 0.004),
      bevelSegments: 3,
    });
    geo.translate(0, hh, -depthM * 0.5);
    geo.computeVertexNormals();
    if (backMat !== frontMat) {
      splitExtrudeFrontBackMaterials(geo, widthM, heightM);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, [frontMat, sideMat, backMat]);
      mesh.name = 'DisplayStand';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else {
      remapPlanarUVs(geo, widthM, heightM);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, [frontMat, sideMat]);
      mesh.name = 'DisplayStand';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return;
  }

  // 'frame' — Framed artwork with front & optional back photo
  const border = Math.min(widthM, heightM) * 0.06;
  const backGeo = new THREE.BoxGeometry(widthM, heightM, depthM * 0.7);
  backGeo.translate(0, heightM * 0.5, -depthM * 0.15);
  geometries.push(backGeo);

  const artW = Math.max(0.005, widthM - border * 2);
  const artH = Math.max(0.005, heightM - border * 2);
  const artGeo = new THREE.PlaneGeometry(artW, artH);
  artGeo.translate(0, heightM * 0.5, depthM * 0.22);
  geometries.push(artGeo);

  const railDepth = depthM;
  const topRail = new THREE.BoxGeometry(widthM, border, railDepth);
  topRail.translate(0, heightM - border * 0.5, 0);
  const botRail = new THREE.BoxGeometry(widthM, border, railDepth);
  botRail.translate(0, border * 0.5, 0);
  const leftRail = new THREE.BoxGeometry(border, artH, railDepth);
  leftRail.translate(-widthM * 0.5 + border * 0.5, heightM * 0.5, 0);
  const rightRail = new THREE.BoxGeometry(border, artH, railDepth);
  rightRail.translate(widthM * 0.5 - border * 0.5, heightM * 0.5, 0);
  geometries.push(topRail, botRail, leftRail, rightRail);

  const frameMesh = new THREE.Mesh(backGeo, sideMat);
  const artMesh = new THREE.Mesh(artGeo, frontMat);
  const rails = [topRail, botRail, leftRail, rightRail].map((g, i) => {
    const m = new THREE.Mesh(g, sideMat);
    m.name = `FrameRail_${i}`;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  });

  if (backPhoto) {
    const backArtGeo = new THREE.PlaneGeometry(artW, artH);
    backArtGeo.rotateY(Math.PI);
    backArtGeo.translate(0, heightM * 0.5, -depthM * 0.51);
    geometries.push(backArtGeo);
    const backArtMesh = new THREE.Mesh(backArtGeo, backMat);
    group.add(backArtMesh);
  }

  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  artMesh.name = 'FramedArtwork';
  group.add(frameMesh, artMesh, ...rails);
}
