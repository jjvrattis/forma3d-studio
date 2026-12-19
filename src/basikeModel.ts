import * as THREE from 'three';

export interface BasikeOptions {
  widthM: number; // default 0.068 m (6.8 cm)
  heightM: number; // default 0.031 m (3.1 cm)
  depthM: number; // default 0.043 m (4.3 cm)
  bodyColor: string; // default '#1a1c20'
  logoColor: string; // default '#c4cad2'
  brandText: string; // default 'basike'
  lidOpenDeg: number; // 0..95 degrees
  roughness: number; // default 0.48
  metalness: number; // default 0.04
  highDetail: boolean;
}

/**
 * Procedurally constructs an accurate, CAD-grade 3D Basike TWS Earbud Charging Case
 * recreated directly from the 5 reference views:
 * - Superellipse (n = 2.35) stadium-pebble plan silhouette
 * - Two-piece injection-molded shell (Lower Body + hinged Upper Lid) with dark circumferential parting seam
 * - Molded front thumb-notch recess along the front parting line (+Z)
 * - Recessed back hinge plate (-Z) with silkscreened 'basike' mark
 * - Physical 3D recessed USB-C charging port (-Z) with metallic inner sleeve and contact tongue
 * - Crisp vector 'basike' silkscreened mark centered on the top lid (+Y)
 * - Molded interior cradle with dual earbud wells & 4 gold pogo-pin contacts (visible when lid opens!)
 */
export function buildProceduralBasikeCase(opts: BasikeOptions): {
  group: THREE.Group;
  dispose: () => void;
} {
  const W = opts.widthM;
  const H = opts.heightM;
  const D = opts.depthM;
  const rxMax = W * 0.5;
  const rzMax = D * 0.5;
  const splitY = H * 0.58; // Parting seam at 58% height (measured from reference photos)

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const group = new THREE.Group();
  group.name = 'Basike_3D_ChargingCase';

  const segTheta = opts.highDetail ? 112 : 84;
  const superN = 2.35; // Stadium-oval superellipse exponent

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(opts.bodyColor),
    roughness: opts.roughness,
    metalness: opts.metalness,
    envMapIntensity: 0.45,
  });
  materials.push(bodyMat);

  const darkCavityMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#090a0d'),
    roughness: 0.75,
    metalness: 0.1,
    envMapIntensity: 0.15,
  });
  materials.push(darkCavityMat);

  const hingePlateColor = new THREE.Color(opts.bodyColor).offsetHSL(0, 0, -0.025);
  const usbMetalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#475569'),
    roughness: 0.32,
    metalness: 0.82,
    envMapIntensity: 0.7,
  });
  const goldPinMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#f59e0b'),
    roughness: 0.22,
    metalness: 0.92,
  });
  materials.push(usbMetalMat, goldPinMat);

  // --- 1. LOWER BODY SHELL (y: 0 -> splitY) ---
  const lowerGeo = buildLowerBodyGeometry(W, H, D, splitY, superN, segTheta, opts.highDetail);
  geometries.push(lowerGeo);
  const lowerMesh = new THREE.Mesh(lowerGeo, bodyMat);
  lowerMesh.name = 'Basike_LowerBody';
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  group.add(lowerMesh);

  // --- 2. DARK PARTING SEAM INNER LIP & MOLDED INTERIOR CRADLE ---
  const cradleGroup = buildInteriorCradle(
    rxMax,
    rzMax,
    splitY,
    superN,
    segTheta,
    bodyMat,
    darkCavityMat,
    goldPinMat,
    geometries
  );
  group.add(cradleGroup);

  // --- 3. FRONT THUMB-NOTCH DARK ACCENT CAVITY (+Z) ---
  const notchW = W * 0.28;
  const notchH = H * 0.052;
  const notchGeo = createStadiumExtrude(notchW, notchH, D * 0.035);
  notchGeo.translate(0, splitY - notchH * 0.42, rzMax - D * 0.042);
  geometries.push(notchGeo);
  const notchInsert = new THREE.Mesh(notchGeo, darkCavityMat);
  notchInsert.name = 'FrontThumbNotchCavity';
  group.add(notchInsert);

  // --- 4. BACK HINGE PLATE WITH 'basike' LOGO & REAL 3D USB-C PORT (-Z) ---
  const backFeatures = buildBackHingeAndUsbC(
    W,
    H,
    D,
    splitY,
    superN,
    hingePlateColor,
    opts.logoColor,
    opts.brandText,
    opts.roughness,
    opts.metalness,
    darkCavityMat,
    usbMetalMat,
    geometries,
    materials,
    textures
  );
  group.add(backFeatures);

  // --- 5. HINGED UPPER LID SHELL (y: splitY -> H) + TOP 'basike' LOGO ---
  // Pivot positioned at the rear hinge line (-Z at y = splitY) so lid opens realistically!
  const hingeZ = -rzMax * 0.94;
  const lidPivot = new THREE.Group();
  lidPivot.name = 'Basike_LidPivot';
  lidPivot.position.set(0, splitY, hingeZ);

  const lidTopTexCanvas = createTopLidLogoTexture(
    opts.bodyColor,
    opts.logoColor,
    opts.brandText,
    W / D
  );
  const lidTopTex = new THREE.CanvasTexture(lidTopTexCanvas);
  lidTopTex.colorSpace = THREE.SRGBColorSpace;
  lidTopTex.anisotropy = 16;
  lidTopTex.needsUpdate = true;
  textures.push(lidTopTex);

  const lidMat = new THREE.MeshStandardMaterial({
    map: lidTopTex,
    roughness: opts.roughness,
    metalness: opts.metalness,
    envMapIntensity: 0.45,
  });
  materials.push(lidMat);

  const upperGeo = buildUpperLidGeometry(W, H, D, splitY, superN, segTheta, opts.highDetail);
  // Shift lid geometry relative to hinge pivot (0, splitY, hingeZ)
  upperGeo.translate(0, -splitY, -hingeZ);
  geometries.push(upperGeo);

  const upperMesh = new THREE.Mesh(upperGeo, lidMat);
  upperMesh.name = 'Basike_UpperLid';
  upperMesh.castShadow = true;
  upperMesh.receiveShadow = true;
  lidPivot.add(upperMesh);

  // Inner dark lid ceiling cap when opened
  const innerCeilingGeo = buildSuperellipseCapDisk(rxMax * 0.93, rzMax * 0.93, superN, 56, true);
  innerCeilingGeo.translate(0, H * 0.015, -hingeZ);
  geometries.push(innerCeilingGeo);
  const innerCeiling = new THREE.Mesh(innerCeilingGeo, darkCavityMat);
  lidPivot.add(innerCeiling);

  // Rotate lid open around -X (tilting backward on rear hinge)
  const openRad = (Math.max(0, Math.min(95, opts.lidOpenDeg)) * Math.PI) / 180;
  lidPivot.rotation.x = -openRad;
  group.add(lidPivot);

  return {
    group,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}

function scos(theta: number, exp: number): number {
  const c = Math.cos(theta);
  return Math.sign(c) * Math.pow(Math.abs(c), exp);
}

function ssin(theta: number, exp: number): number {
  const s = Math.sin(theta);
  return Math.sign(s) * Math.pow(Math.abs(s), exp);
}

/**
 * Lower body shell from flat resting base (y = 0) up to parting lip (y = splitY - gap),
 * including the smoothly sculpted front thumb-notch indentation along +Z!
 */
function buildLowerBodyGeometry(
  W: number,
  H: number,
  D: number,
  splitY: number,
  superN: number,
  segTheta: number,
  highDetail: boolean
): THREE.BufferGeometry {
  const rxMax = W * 0.5;
  const rzMax = D * 0.5;
  const exp = 2 / superN;
  const bowlRings = highDetail ? 26 : 18;
  const seamGap = H * 0.008;
  const topLipY = splitY - seamGap;

  // Build profile rings (y, radialScale) from bottom center (0, 0) up to parting lip
  const rings: { y: number; scale: number; allowNotch: boolean }[] = [];
  rings.push({ y: 0, scale: 0.0001, allowNotch: false }); // Center bottom pole
  rings.push({ y: 0, scale: 0.28, allowNotch: false });
  rings.push({ y: 0, scale: 0.54, allowNotch: false }); // Flat resting base pad

  for (let k = 1; k <= bowlRings; k++) {
    const u = k / bowlRings; // 0..1 from base pad edge up to equator
    // Smooth super-elliptical bowl curve: vertical tangent at u = 1, horizontal tangent at u = 0!
    const y = topLipY * Math.pow(u, 0.86);
    const bowlCurve = Math.pow(1 - Math.pow(1 - u, 2.35), 0.52);
    const scale = 0.54 + 0.46 * bowlCurve;
    rings.push({ y, scale, allowNotch: true });
  }

  // Subtle 0.4 mm inward chamfer right at the parting seam for crisp studio highlight!
  rings.push({ y: topLipY + seamGap * 0.55, scale: 0.984, allowNotch: true });

  const positions: number[] = [];
  const uvs: number[] = [];
  const cols = segTheta + 1;

  const notchHalfW = W * 0.155;
  const notchCenterY = topLipY;
  const notchHalfH = H * 0.048;
  const notchDepthZ = D * 0.032;

  for (let j = 0; j < rings.length; j++) {
    const { y, scale, allowNotch } = rings[j];
    const vCoord = j / (rings.length - 1);

    for (let i = 0; i <= segTheta; i++) {
      const uCoord = i / segTheta;
      const theta = uCoord * Math.PI * 2;
      let x = rxMax * scale * scos(theta, exp);
      let z = rzMax * scale * ssin(theta, exp);

      // Molded front thumb-notch indentation on +Z front lip
      if (allowNotch && z > 0) {
        const dxNorm = Math.abs(x) / notchHalfW;
        const dyNorm = Math.abs(y - notchCenterY) / notchHalfH;
        if (dxNorm < 1.25 && dyNorm < 1.15) {
          // Smooth stadium-pill indentation profile
          const xFactor =
            dxNorm <= 0.72
              ? 1.0
              : Math.max(0, 0.5 + 0.5 * Math.cos(((dxNorm - 0.72) / 0.53) * Math.PI));
          const yFactor = Math.max(0, 0.5 + 0.5 * Math.cos((Math.min(1.15, dyNorm) / 1.15) * Math.PI));
          z -= notchDepthZ * xFactor * yFactor;
        }
      }

      positions.push(x, y, z);
      uvs.push(uCoord, vCoord);
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < segTheta; i++) {
      const v00 = j * cols + i;
      const v01 = v00 + 1;
      const v10 = (j + 1) * cols + i;
      const v11 = v10 + 1;
      indices.push(v00, v10, v11, v00, v11, v01);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Upper domed lid shell from parting lip (y = splitY + gap) up to smooth crowned top (y = H),
 * with planar top-down UV mapping so the vector 'basike' silkscreen logo renders razor-sharp!
 */
function buildUpperLidGeometry(
  W: number,
  H: number,
  D: number,
  splitY: number,
  superN: number,
  segTheta: number,
  highDetail: boolean
): THREE.BufferGeometry {
  const rxMax = W * 0.5;
  const rzMax = D * 0.5;
  const exp = 2 / superN;
  const domeRings = highDetail ? 28 : 20;
  const seamGap = H * 0.008;
  const botLipY = splitY + seamGap * 0.45;
  const lidSpanY = H - botLipY;

  const rings: { y: number; scale: number }[] = [];
  // Crisp bottom parting bevel
  rings.push({ y: botLipY, scale: 0.984 });
  rings.push({ y: botLipY + lidSpanY * 0.04, scale: 1.0 });

  for (let k = 1; k <= domeRings; k++) {
    const u = k / domeRings; // 0 (equator) -> 1 (top center pole)
    const scale = Math.max(0.0001, 1 - u);
    // Gentle Apple/Basike crowned dome profile: full shoulders, sleek flat-ish crown
    const heightFrac = Math.pow(1 - Math.pow(scale, 2.55), 0.68);
    const y = botLipY + lidSpanY * (0.04 + 0.96 * heightFrac);
    rings.push({ y, scale });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const cols = segTheta + 1;

  for (let j = 0; j < rings.length; j++) {
    const { y, scale } = rings[j];
    for (let i = 0; i <= segTheta; i++) {
      const theta = (i / segTheta) * Math.PI * 2;
      const x = rxMax * scale * scos(theta, exp);
      const z = rzMax * scale * ssin(theta, exp);
      positions.push(x, y, z);

      // Top-down planar UV projection: x in [-rxMax, +rxMax] -> u in [0, 1],
      // z in [-rzMax (back), +rzMax (front)] -> v in [1 (top of canvas), 0 (bottom of canvas)]
      const uPlanar = 0.5 + x / W;
      const vPlanar = 0.5 - z / D;
      uvs.push(uPlanar, vPlanar);
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < segTheta; i++) {
      const v00 = j * cols + i;
      const v01 = v00 + 1;
      const v10 = (j + 1) * cols + i;
      const v11 = v10 + 1;
      indices.push(v00, v10, v11, v00, v11, v01);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the rear recessed hinge plate with silkscreened 'basike' logo and
 * the physical 3D recessed USB-C charging port below it (matching reference photo 2!).
 */
function buildBackHingeAndUsbC(
  W: number,
  H: number,
  D: number,
  splitY: number,
  superN: number,
  hingePlateColor: THREE.Color,
  logoColor: string,
  brandText: string,
  roughness: number,
  metalness: number,
  darkCavityMat: THREE.Material,
  usbMetalMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
  textures: THREE.Texture[]
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'BackHingeAndUsbC';

  const rzBack = -D * 0.5;
  void superN;

  // 1. Flush curved/beveled Hinge Plate right below parting line on -Z
  const plateW = W * 0.285;
  const plateH = H * 0.165;
  const plateD = D * 0.03;
  const plateY = splitY - plateH * 0.52;

  const plateCanvas = createBackHingePlateTexture(
    `#${hingePlateColor.getHexString()}`,
    logoColor,
    brandText
  );
  const plateTex = new THREE.CanvasTexture(plateCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  plateTex.anisotropy = 16;
  plateTex.needsUpdate = true;
  textures.push(plateTex);

  const plateFrontMat = new THREE.MeshStandardMaterial({
    map: plateTex,
    roughness: Math.min(1, roughness + 0.05),
    metalness,
    envMapIntensity: 0.35,
  });
  const plateSideMat = new THREE.MeshStandardMaterial({
    color: hingePlateColor,
    roughness: Math.min(1, roughness + 0.08),
    metalness,
  });
  materials.push(plateFrontMat, plateSideMat);

  const plateGeo = new THREE.BoxGeometry(plateW, plateH, plateD);
  geometries.push(plateGeo);
  // BoxGeometry face -Z is index 5!
  const plateMesh = new THREE.Mesh(plateGeo, [
    plateSideMat,
    plateSideMat,
    plateSideMat,
    plateSideMat,
    plateSideMat,
    plateFrontMat,
  ]);
  plateMesh.position.set(0, plateY, rzBack + plateD * 0.42);
  g.add(plateMesh);

  // Dark micro-groove outline framing the hinge plate
  const frameGeo = new THREE.BoxGeometry(plateW * 1.03, plateH * 1.08, plateD * 0.88);
  geometries.push(frameGeo);
  const frameMesh = new THREE.Mesh(frameGeo, darkCavityMat);
  frameMesh.position.set(0, plateY, rzBack + plateD * 0.48);
  g.add(frameMesh);

  // 2. Physical 3D USB-C Port centered directly below the hinge plate!
  // Compute surface Z of the lower bowl at usbY so the port sits flush on the curved back wall
  const usbY = splitY * 0.56;
  const uBowl = Math.pow(usbY / (splitY * 0.986), 1 / 0.86);
  const bowlScale = 0.54 + 0.46 * Math.pow(1 - Math.pow(1 - Math.min(1, uBowl), 2.35), 0.52);
  const surfaceBackZ = -D * 0.5 * bowlScale;
  // Tilt port slightly to follow lower bowl curvature normal
  const tiltAngle = -0.22;

  const usbGroup = new THREE.Group();
  usbGroup.position.set(0, usbY, surfaceBackZ);
  usbGroup.rotation.x = tiltAngle;

  const portW = W * 0.135; // ~9.2 mm on 6.8 cm case
  const portH = H * 0.105; // ~3.2 mm on 3.1 cm case
  const portDepth = D * 0.06;

  // Outer metallic/plastic USB-C stadium rim
  const outerRimGeo = createHollowStadiumRing(portW, portH, portW * 0.84, portH * 0.72, portDepth * 0.4);
  geometries.push(outerRimGeo);
  const outerRim = new THREE.Mesh(outerRimGeo, usbMetalMat);
  outerRim.position.z = -portDepth * 0.12;
  usbGroup.add(outerRim);

  // Deep dark USB-C recessed cavity
  const cavityGeo = createStadiumExtrude(portW * 0.85, portH * 0.73, portDepth);
  geometries.push(cavityGeo);
  const cavity = new THREE.Mesh(cavityGeo, darkCavityMat);
  cavity.position.z = -portDepth * 0.05;
  usbGroup.add(cavity);

  // Center USB-C internal connector tongue (pin bar)
  const tongueGeo = new THREE.BoxGeometry(portW * 0.62, portH * 0.18, portDepth * 0.55);
  geometries.push(tongueGeo);
  const tongue = new THREE.Mesh(tongueGeo, usbMetalMat);
  tongue.position.z = portDepth * 0.05;
  usbGroup.add(tongue);

  g.add(usbGroup);
  return g;
}

/**
 * Molded interior charging deck with 2 sculpted earbud wells and 4 gold pogo pins
 * (hidden inside when closed, revealed smoothly when user opens the lid!).
 */
function buildInteriorCradle(
  rxMax: number,
  rzMax: number,
  splitY: number,
  superN: number,
  segTheta: number,
  bodyMat: THREE.Material,
  darkCavityMat: THREE.Material,
  goldPinMat: THREE.Material,
  geometries: THREE.BufferGeometry[]
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'InteriorChargingCradle';

  // Dark inner parting lip cylinder bridging the 0.4 mm seam gap
  const exp = 2 / superN;
  const lipH = splitY * 0.08;
  const lipPos: number[] = [];
  const lipIdx: number[] = [];
  for (let r = 0; r < 2; r++) {
    const y = splitY - lipH * 0.5 + r * lipH;
    for (let i = 0; i <= segTheta; i++) {
      const theta = (i / segTheta) * Math.PI * 2;
      lipPos.push(rxMax * 0.972 * scos(theta, exp), y, rzMax * 0.972 * ssin(theta, exp));
    }
  }
  const cols = segTheta + 1;
  for (let i = 0; i < segTheta; i++) {
    const a = i, b = i + 1, c = cols + i, d = cols + i + 1;
    lipIdx.push(a, c, d, a, d, b);
  }
  const lipGeo = new THREE.BufferGeometry();
  lipGeo.setAttribute('position', new THREE.Float32BufferAttribute(lipPos, 3));
  lipGeo.setIndex(lipIdx);
  lipGeo.computeVertexNormals();
  geometries.push(lipGeo);
  g.add(new THREE.Mesh(lipGeo, darkCavityMat));

  // Upper deck surface at y = splitY * 0.96
  const deckGeo = buildSuperellipseCapDisk(rxMax * 0.965, rzMax * 0.965, superN, 64, false);
  deckGeo.translate(0, splitY * 0.96, 0);
  geometries.push(deckGeo);
  g.add(new THREE.Mesh(deckGeo, bodyMat));

  // Two recessed oval earbud wells (Left & Right) + 2 gold pogo charging pins each
  const wellOffsetX = rxMax * 0.46;
  const wellR = Math.min(rxMax * 0.34, rzMax * 0.54);
  for (const sign of [-1, 1]) {
    const wellGeo = new THREE.SphereGeometry(wellR, 24, 14, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
    wellGeo.scale(1.1, 0.55, 1.32);
    wellGeo.translate(sign * wellOffsetX, splitY * 0.962, 0);
    geometries.push(wellGeo);
    // Flip normals inward so concave well catches interior shadow
    const norm = wellGeo.attributes.normal;
    for (let i = 0; i < norm.count; i++) {
      norm.setXYZ(i, -norm.getX(i), -norm.getY(i), -norm.getZ(i));
    }
    const idx = wellGeo.getIndex()!;
    const arr = Array.from(idx.array);
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    wellGeo.setIndex(arr);
    g.add(new THREE.Mesh(wellGeo, darkCavityMat));

    // Gold pogo charging contacts inside each well
    for (const pz of [-wellR * 0.25, wellR * 0.25]) {
      const pinGeo = new THREE.CylinderGeometry(wellR * 0.075, wellR * 0.075, wellR * 0.18, 12);
      pinGeo.translate(sign * wellOffsetX, splitY * 0.96 - wellR * 0.48, pz);
      geometries.push(pinGeo);
      g.add(new THREE.Mesh(pinGeo, goldPinMat));
    }
  }

  return g;
}

function buildSuperellipseCapDisk(
  rx: number,
  rz: number,
  superN: number,
  segs: number,
  faceDown: boolean
): THREE.BufferGeometry {
  const exp = 2 / superN;
  const pos: number[] = [0, 0, 0];
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    pos.push(rx * scos(t, exp), 0, rz * ssin(t, exp));
  }
  const idx: number[] = [];
  for (let i = 1; i <= segs; i++) {
    if (faceDown) idx.push(0, i, i + 1);
    else idx.push(0, i + 1, i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createStadiumShape(w: number, h: number): THREE.Shape {
  const r = Math.min(w, h) * 0.5;
  const hw = Math.max(0, w * 0.5 - r);
  const shape = new THREE.Shape();
  shape.absarc(hw, 0, r, -Math.PI * 0.5, Math.PI * 0.5, false);
  shape.absarc(-hw, 0, r, Math.PI * 0.5, Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

function createStadiumExtrude(w: number, h: number, depth: number): THREE.BufferGeometry {
  const shape = createStadiumShape(w, h);
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 16,
  });
}

function createHollowStadiumRing(
  outerW: number,
  outerH: number,
  innerW: number,
  innerH: number,
  depth: number
): THREE.BufferGeometry {
  const outer = createStadiumShape(outerW, outerH);
  const rIn = Math.min(innerW, innerH) * 0.5;
  const hwIn = Math.max(0, innerW * 0.5 - rIn);
  const hole = new THREE.Path();
  hole.absarc(hwIn, 0, rIn, -Math.PI * 0.5, Math.PI * 0.5, false);
  hole.absarc(-hwIn, 0, rIn, Math.PI * 0.5, Math.PI * 1.5, false);
  hole.closePath();
  outer.holes.push(hole);
  return new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.18,
    bevelSize: depth * 0.15,
    bevelSegments: 2,
    curveSegments: 16,
  });
}

/**
 * Renders the crisp vector 'basike' logo onto the top lid texture canvas (matching reference photo 0!).
 */
function createTopLidLogoTexture(
  bgHex: string,
  logoHex: string,
  brandText: string,
  aspectWD: number
): HTMLCanvasElement {
  const cw = 1536;
  const ch = Math.max(512, Math.round(cw / Math.max(0.5, aspectWD)));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, cw, ch);

  drawBasikeVectorMark(ctx, cw * 0.5, ch * 0.51, cw * 0.31, logoHex, brandText);
  return canvas;
}

function createBackHingePlateTexture(
  plateHex: string,
  logoHex: string,
  brandText: string
): HTMLCanvasElement {
  const cw = 768;
  const ch = 256;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = plateHex;
  ctx.fillRect(0, 0, cw, ch);

  drawBasikeVectorMark(ctx, cw * 0.5, ch * 0.52, cw * 0.56, logoHex, brandText);
  return canvas;
}

/**
 * Draws the exact custom geometric 'basike' wordmark seen on the real product
 * (distinctive lowercase 'b' with short left stem + floating circular dot above it,
 * geometric single-story 'a', 's', 'i', 'k', 'e') — or clean geometric sans-serif for custom text!
 */
function drawBasikeVectorMark(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  targetWidth: number,
  color: string,
  text: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;

  if (text.trim().toLowerCase() !== 'basike') {
    const fontSize = Math.round(targetWidth * 0.28);
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, centerX, centerY);
    ctx.restore();
    return;
  }

  // Exact vector construction of 'basike' in normalized units (total width = 6.25u, x-height = 1.0u)
  const u = targetWidth / 6.25;
  const sw = u * 0.21; // crisp geometric stroke weight
  const startX = centerX - targetWidth * 0.5;
  const baseY = centerY + u * 0.42; // baseline
  const xTopY = baseY - u * 0.96; // x-height top
  const ascY = baseY - u * 1.32; // ascender top

  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.lineWidth = sw;

  // 1. 'b' (signature Basike mark: circular bowl + short left collar + floating round dot above left stem!)
  const bx = startX + u * 0.52;
  const by = (baseY + xTopY) * 0.5;
  const br = u * 0.44;
  ctx.beginPath();
  ctx.arc(bx, by, br, 0, Math.PI * 2);
  ctx.stroke();
  // Left vertical stem from baseline up to xTopY + slight lip
  ctx.beginPath();
  ctx.moveTo(bx - br, baseY + sw * 0.05);
  ctx.lineTo(bx - br, xTopY - sw * 0.18);
  ctx.stroke();
  // Signature detached circular dot floating above the left stem of 'b'!
  ctx.beginPath();
  ctx.arc(bx - br, ascY + sw * 0.22, sw * 0.54, 0, Math.PI * 2);
  ctx.fill();

  // 2. 'a' (geometric single-story circle + right vertical stem)
  const ax = startX + u * 1.66;
  ctx.beginPath();
  ctx.arc(ax, by, br, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ax + br, xTopY - sw * 0.1);
  ctx.lineTo(ax + br, baseY + sw * 0.1);
  ctx.stroke();

  // 3. 's' (clean geometric double-curve 's' with exact tangent inflection at center)
  const sx = startX + u * 2.74;
  const sr = (baseY - xTopY) * 0.25;
  ctx.beginPath();
  ctx.arc(sx, xTopY + sr, sr, -Math.PI * 0.14, -Math.PI * 1.5, true);
  ctx.arc(sx, baseY - sr, sr, -Math.PI * 0.5, Math.PI * 0.86, false);
  ctx.stroke();

  // 4. 'i' (vertical stem + matching round dot)
  const ix = startX + u * 3.48;
  ctx.beginPath();
  ctx.moveTo(ix, xTopY - sw * 0.1);
  ctx.lineTo(ix, baseY + sw * 0.1);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(ix, ascY + sw * 0.22, sw * 0.54, 0, Math.PI * 2);
  ctx.fill();

  // 5. 'k' (full ascender stem + crisp geometric upper & lower diagonals)
  const kx = startX + u * 3.98;
  ctx.beginPath();
  ctx.moveTo(kx, ascY);
  ctx.lineTo(kx, baseY + sw * 0.1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(kx + u * 0.72, xTopY - sw * 0.05);
  ctx.lineTo(kx + sw * 0.18, by + u * 0.05);
  ctx.lineTo(kx + u * 0.76, baseY + sw * 0.08);
  ctx.stroke();

  // 6. 'e' (circular bowl with open lower-right gap + horizontal crossbar)
  const ex = startX + u * 5.48;
  ctx.beginPath();
  ctx.arc(ex, by, br, Math.PI * 0.22, Math.PI * 2.02, false);
  ctx.lineTo(ex - br, by);
  ctx.stroke();

  ctx.restore();
}
