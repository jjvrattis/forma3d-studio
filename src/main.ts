import './styles.css';
import { LiveCameraAR } from './cameraAR';
import {
  exportToGLB,
  exportToUSDZ,
  generateEmbedSnippet,
  generateStandaloneHTML,
  triggerDownload,
} from './exporters';
import { build3DObject, buildScaleReference } from './geometryBuilder';
import { createSampleCanvas, loadFileToCanvas, processImage2D } from './imageProcessor';
import {
  defaultBoxCage,
  detectBoxCageFromCanvas,
  drawBoxCageOverlay,
  estimateBoxProportions,
} from './perspectiveBox';
import { StudioViewport } from './sceneManager';
import {
  areFingerprintsDuplicate,
  classifyMultiViewPhotos,
  computePhotoFingerprint,
} from './viewClassifier';
import type {
  BgCutMode,
  BoxCagePoints,
  BoxViewSide,
  ConvertMode,
  DisplayStyle,
  LightPreset,
  MaterialPreset,
  PhotoItem,
  PhotoRole,
  ProcessedImage2D,
  SampleId,
  ScaleReference,
  StudioState,
} from './types';

const ROLE_OPTIONS: { value: PhotoRole; label: string }[] = [
  { value: 'front', label: '0° Frente' },
  { value: 'right', label: '90° Lateral Direita' },
  { value: 'back', label: '180° Verso' },
  { value: 'left', label: '270° Lateral Esquerda' },
  { value: 'top', label: 'Topo (+Y)' },
  { value: 'bottom', label: 'Base (-Y)' },
  { value: 'auto34Right', label: '3/4 Direita (Caixa 3 faces)' },
  { value: 'auto34Left', label: '3/4 Esquerda (Caixa 3 faces)' },
  { value: 'extra', label: 'Ângulo 360° Auto' },
];

const state: StudioState = {
  mode: 'basikeCode',
  ecoMode: true,
  bgCutMode: 'border',
  bgTolerance: 24,
  edgeErode: 1,
  fillConvexHull: false,
  invertMask: false,
  widthCm: 6.8,
  heightCm: 3.1,
  depthCm: 4.3,
  lockAspect: true,
  imageAspect: 1,
  scaleRef: 'card',
  basikeLidOpenDeg: 0,
  basikeBodyColor: '#1c1e22',
  basikeLogoColor: '#c4cad2',
  basikeBrandText: 'basike',
  multiViewResolution: 56,
  multiViewSmooth: 3,
  extrudeBevelCm: 0.25,
  extrudeSmooth: 2,
  reliefResolution: 96,
  reliefBlur: 1,
  reliefInvert: false,
  latheSegments: 48,
  displayStyle: 'frame',
  boxViewSide: 'right',
  boxCage: defaultBoxCage('right'),
  boxAutoProportioned: false,
  materialPreset: 'original',
  surfaceDetail: 0.05,
  autoSideColor: true,
  sideColor: '#e2e8f0',
  roughness: 0.48,
  metalness: 0.04,
  lightPreset: 'studio',
};

let photoCounter = 0;
let photos: PhotoItem[] = [];
let activePhotoId = '';
let isSampleOnly = true;
let processedImage: ProcessedImage2D | null = null;
let rebuildTimer: number | null = null;
let activeGlbUrl: string | null = null;
let activeUsdzUrl: string | null = null;
let toastTimer: number | null = null;
let draggingCageKey: keyof BoxCagePoints | null = null;

// DOM references
const viewportHost = document.getElementById('viewport-canvas-host')!;
const preview2DCanvas = document.getElementById('preview-2d') as HTMLCanvasElement;
const imgDimsEl = document.getElementById('img-dims')!;
const photoCountEl = document.getElementById('photo-count')!;
const photoListEl = document.getElementById('photo-list')!;
const btnAddPhotos = document.getElementById('btn-add-photos')!;
const btnClearPhotos = document.getElementById('btn-clear-photos')!;
const scaleReadoutEl = document.getElementById('scale-readout')!;
const meshStatsEl = document.getElementById('mesh-stats')!;
const toastEl = document.getElementById('toast')!;

const dropzone = document.getElementById('dropzone')!;
const fileInput = document.getElementById('file-input') as HTMLInputElement;

const bgCutModeSelect = document.getElementById('bg-cut-mode') as HTMLSelectElement;
const bgToleranceInput = document.getElementById('bg-tolerance') as HTMLInputElement;
const bgToleranceVal = document.getElementById('bg-tolerance-val') as HTMLOutputElement;
const edgeErodeInput = document.getElementById('edge-erode') as HTMLInputElement;
const edgeErodeVal = document.getElementById('edge-erode-val') as HTMLOutputElement;
const fillConvexInput = document.getElementById('fill-convex') as HTMLInputElement;
const invertMaskInput = document.getElementById('invert-mask') as HTMLInputElement;
const boxViewSideSelect = document.getElementById('box-view-side') as HTMLSelectElement;
const autoSideColorInput = document.getElementById('auto-side-color') as HTMLInputElement;

const dimWidthInput = document.getElementById('dim-width') as HTMLInputElement;
const dimHeightInput = document.getElementById('dim-height') as HTMLInputElement;
const dimDepthInput = document.getElementById('dim-depth') as HTMLInputElement;
const lockAspectInput = document.getElementById('lock-aspect') as HTMLInputElement;
const scaleRefSelect = document.getElementById('scale-ref') as HTMLSelectElement;

const mvResInput = document.getElementById('mv-res') as HTMLInputElement;
const mvResVal = document.getElementById('mv-res-val') as HTMLOutputElement;
const mvSmoothInput = document.getElementById('mv-smooth') as HTMLInputElement;
const mvSmoothVal = document.getElementById('mv-smooth-val') as HTMLOutputElement;

const basikeLidInput = document.getElementById('basike-lid') as HTMLInputElement;
const basikeLidVal = document.getElementById('basike-lid-val') as HTMLOutputElement;
const basikeBodyColorInput = document.getElementById('basike-body-color') as HTMLInputElement;
const basikeLogoColorInput = document.getElementById('basike-logo-color') as HTMLInputElement;
const basikeBrandTextInput = document.getElementById('basike-brand-text') as HTMLInputElement;

const extrudeBevelInput = document.getElementById('extrude-bevel') as HTMLInputElement;
const extrudeBevelVal = document.getElementById('extrude-bevel-val') as HTMLOutputElement;
const extrudeSmoothInput = document.getElementById('extrude-smooth') as HTMLInputElement;
const extrudeSmoothVal = document.getElementById('extrude-smooth-val') as HTMLOutputElement;

const reliefResInput = document.getElementById('relief-res') as HTMLInputElement;
const reliefResVal = document.getElementById('relief-res-val') as HTMLOutputElement;
const reliefBlurInput = document.getElementById('relief-blur') as HTMLInputElement;
const reliefBlurVal = document.getElementById('relief-blur-val') as HTMLOutputElement;
const reliefInvertInput = document.getElementById('relief-invert') as HTMLInputElement;

const latheSegmentsInput = document.getElementById('lathe-segments') as HTMLInputElement;
const latheSegmentsVal = document.getElementById('lathe-segments-val') as HTMLOutputElement;
const displayStyleSelect = document.getElementById('display-style') as HTMLSelectElement;

const sideColorInput = document.getElementById('side-color') as HTMLInputElement;
const matDetailInput = document.getElementById('mat-detail') as HTMLInputElement;
const matDetailVal = document.getElementById('mat-detail-val') as HTMLOutputElement;
const matRoughnessInput = document.getElementById('mat-roughness') as HTMLInputElement;
const matRoughnessVal = document.getElementById('mat-roughness-val') as HTMLOutputElement;
const matMetalnessInput = document.getElementById('mat-metalness') as HTMLInputElement;
const matMetalnessVal = document.getElementById('mat-metalness-val') as HTMLOutputElement;
const lightPresetSelect = document.getElementById('light-preset') as HTMLSelectElement;

const ecoModeInput = document.getElementById('eco-mode') as HTMLInputElement;
const btnResetCam = document.getElementById('btn-reset-cam')!;
const btnAutoRotate = document.getElementById('btn-autorotate')!;
const btnWireframe = document.getElementById('btn-wireframe')!;
const btnGrid = document.getElementById('btn-grid')!;

// Dialogs
const exportDialog = document.getElementById('export-dialog') as HTMLDialogElement;
const exportScaleSummary = document.getElementById('export-scale-summary')!;
const embedCodeEl = document.getElementById('embed-code')!;
const arDialog = document.getElementById('ar-dialog') as HTMLDialogElement;
const modelViewerEl = document.getElementById('ar-model-viewer') as HTMLElement & {
  src: string;
  iosSrc?: string;
};

const camVideo = document.getElementById('cam-video') as HTMLVideoElement;
const camOverlay = document.getElementById('cam-overlay') as HTMLCanvasElement;
const camStatus = document.getElementById('cam-status')!;
const camError = document.getElementById('cam-error')!;
const camDimsBadge = document.getElementById('cam-dims-badge')!;
const camDistanceInput = document.getElementById('cam-distance') as HTMLInputElement;
const camDistanceVal = document.getElementById('cam-distance-val') as HTMLOutputElement;

const viewport = new StudioViewport(viewportHost);
const liveCamera = new LiveCameraAR(camVideo, camOverlay, camStatus, camError);

function getActivePhoto(): PhotoItem {
  return photos.find((p) => p.id === activePhotoId) || photos[0];
}

function makePhotoItem(
  name: string,
  canvas: HTMLCanvasElement,
  role: PhotoRole,
  fingerprint?: Uint8Array
): PhotoItem {
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 72;
  thumbCanvas.height = 72;
  const tctx = thumbCanvas.getContext('2d')!;
  const scale = Math.min(72 / canvas.width, 72 / canvas.height);
  const tw = Math.round(canvas.width * scale);
  const th = Math.round(canvas.height * scale);
  tctx.drawImage(canvas, (72 - tw) / 2, (72 - th) / 2, tw, th);

  const viewSide: BoxViewSide = role === 'auto34Left' ? 'left' : 'right';
  const cage = detectBoxCageFromCanvas(canvas, viewSide, state.bgTolerance);

  return {
    id: `photo_${++photoCounter}`,
    name,
    role,
    rawCanvas: canvas,
    thumbUrl: thumbCanvas.toDataURL('image/png'),
    fingerprint: fingerprint || computePhotoFingerprint(canvas),
    cage,
  };
}

/**
 * Runs 3D orthogonal silhouette analysis across all uploaded photos to assign
 * Front, Back, Right, Left, Top, Bottom roles and compute true 3D physical proportions (W : H : D)!
 */
function autoClassifyAndProportionMultiView(): void {
  if (photos.length < 2) return;
  const procMap = new Map<string, ProcessedImage2D>();
  for (const p of photos) {
    procMap.set(
      p.id,
      processImage2D(p.rawCanvas, {
        bgCutMode: state.bgCutMode,
        bgTolerance: state.bgTolerance,
        edgeErode: state.edgeErode,
        fillConvexHull: state.fillConvexHull,
        invertMask: state.invertMask,
      })
    );
  }
  const analysis = classifyMultiViewPhotos(photos, procMap);
  for (const p of photos) {
    const r = analysis.roles.get(p.id);
    if (r) p.role = r;
  }

  // Derive true 3D height & depth from current widthCm using orthogonal aspect ratios!
  const baseW = Math.max(2, state.widthCm || 20);
  const wToH = Math.max(0.15, Math.min(8, analysis.widthToHeight));
  const dToH = Math.max(0.15, Math.min(8, analysis.depthToHeight));
  const newH = Math.max(1, Number((baseW / wToH).toFixed(1)));
  const newD = Math.max(1, Number(((baseW / wToH) * dToH).toFixed(1)));

  state.heightCm = newH;
  state.depthCm = newD;
  dimHeightInput.value = String(newH);
  dimDepthInput.value = String(newD);

  // Set active preview to the detected Front photo for intuitive editing
  const frontPhoto = photos.find((p) => p.role === 'front') || photos[0];
  activePhotoId = frontPhoto.id;
  processedImage = procMap.get(activePhotoId) || null;
  renderPhotoGallery();
}

/**
 * Assigns distinct orthogonal / 360° camera angles across photos so EVERY uploaded image
 * carves a different angle of the 3D object instead of duplicating a single view!
 */
function inferRoleForNewPhoto(existingCount: number, totalAfterAdd: number): PhotoRole {
  if (totalAfterAdd === 1) {
    return state.mode === 'photoBox' ? 'auto34Right' : 'front';
  }
  const multiOrder: PhotoRole[] = [
    'front',
    'right',
    'back',
    'left',
    'top',
    'bottom',
    'extra',
  ];
  return multiOrder[Math.min(existingCount, multiOrder.length - 1)];
}

function distributeAngles360(): void {
  if (photos.length === 1) {
    photos[0].role = 'front';
  } else if (photos.length === 2) {
    photos[0].role = 'front';
    photos[1].role = 'right';
  } else if (photos.length === 3) {
    photos[0].role = 'front';
    photos[1].role = 'right';
    photos[2].role = 'back';
  } else if (photos.length === 4) {
    photos[0].role = 'front';
    photos[1].role = 'right';
    photos[2].role = 'back';
    photos[3].role = 'left';
  } else {
    // 5+ photos: set all to 'extra' so multiViewBuilder spaces them evenly at 360°/N around the turntable!
    photos.forEach((p) => {
      p.role = 'extra';
    });
  }
  renderPhotoGallery();
  rebuildAll(false, true);
}

function renderPhotoGallery(): void {
  photoCountEl.textContent = photos.length === 1 ? '1 foto' : `${photos.length} fotos`;
  btnClearPhotos.hidden = photos.length <= 1;
  photoListEl.innerHTML = '';

  for (const photo of photos) {
    const card = document.createElement('div');
    card.className = `photo-card${photo.id === activePhotoId ? ' is-active' : ''}`;
    card.addEventListener('click', () => {
      if (activePhotoId !== photo.id) {
        activePhotoId = photo.id;
        syncActivePhotoBoxUI();
        renderPhotoGallery();
        rebuildAll(true, false);
      }
    });

    const img = document.createElement('img');
    img.src = photo.thumbUrl;
    img.alt = photo.name;
    img.className = 'photo-thumb';

    const meta = document.createElement('div');
    meta.className = 'photo-meta';

    const nameEl = document.createElement('span');
    nameEl.className = 'photo-name';
    nameEl.textContent = photo.name;

    const select = document.createElement('select');
    select.className = 'photo-role-select';
    select.setAttribute('aria-label', `Ângulo da foto ${photo.name}`);
    for (const opt of ROLE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.value === photo.role) o.selected = true;
      select.appendChild(o);
    }
    select.addEventListener('click', (e) => e.stopPropagation());
    select.addEventListener('change', () => {
      photo.role = select.value as PhotoRole;
      if (photo.role === 'auto34Left' || photo.role === 'auto34Right') {
        const vs: BoxViewSide = photo.role === 'auto34Left' ? 'left' : 'right';
        photo.cage = detectBoxCageFromCanvas(photo.rawCanvas, vs, state.bgTolerance);
      }
      if (photo.id === activePhotoId) syncActivePhotoBoxUI();
      rebuildAll(false, false);
    });

    meta.append(nameEl, select);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'photo-remove-btn';
    removeBtn.title = 'Remover foto';
    removeBtn.textContent = '✕';
    removeBtn.hidden = photos.length <= 1;
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (photos.length <= 1) return;
      photos = photos.filter((p) => p.id !== photo.id);
      if (activePhotoId === photo.id) {
        activePhotoId = photos[0].id;
      }
      syncActivePhotoBoxUI();
      renderPhotoGallery();
      rebuildAll(true, false);
      showToast('Foto removida do objeto.');
    });

    card.append(img, meta, removeBtn);
    photoListEl.appendChild(card);
  }
}

function syncActivePhotoBoxUI(): void {
  const active = getActivePhoto();
  if (!active) return;
  state.boxCage = active.cage;
  state.boxViewSide = active.role === 'auto34Left' ? 'left' : 'right';
  boxViewSideSelect.value = state.boxViewSide;
}

function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

function updateScaleReadout(): void {
  const depthText =
    state.mode === 'lathe' ? state.widthCm.toFixed(1) : state.depthCm.toFixed(1);
  const label = `${state.widthCm.toFixed(1)} × ${state.heightCm.toFixed(1)} × ${depthText} cm`;
  scaleReadoutEl.textContent = label;
  camDimsBadge.textContent = label;
}

function render2DPreview(processed: ProcessedImage2D): void {
  const active = getActivePhoto();
  const isPerspectivePhoto =
    state.mode === 'photoBox' &&
    (active.role === 'auto34Right' || active.role === 'auto34Left');

  const maxSide = state.mode === 'photoBox' ? 240 : 220;
  const srcCanvas = isPerspectivePhoto ? active.rawCanvas : processed.previewCanvas;
  const scale = Math.min(maxSide / srcCanvas.width, maxSide / srcCanvas.height);
  const pw = Math.max(16, Math.round(srcCanvas.width * scale));
  const ph = Math.max(16, Math.round(srcCanvas.height * scale));
  preview2DCanvas.width = pw;
  preview2DCanvas.height = ph;
  preview2DCanvas.classList.toggle('is-cage-active', isPerspectivePhoto);
  const ctx = preview2DCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, pw, ph);
  ctx.drawImage(srcCanvas, 0, 0, pw, ph);

  if (isPerspectivePhoto) {
    const viewSide: BoxViewSide = active.role === 'auto34Left' ? 'left' : 'right';
    drawBoxCageOverlay(ctx, pw, ph, active.cage, viewSide, draggingCageKey);
  }
  imgDimsEl.textContent = `${srcCanvas.width}×${srcCanvas.height}px`;
}

function applyBoxAutoProportions(): void {
  const active = getActivePhoto();
  const viewSide: BoxViewSide = active.role === 'auto34Left' ? 'left' : 'right';
  const props = estimateBoxProportions(
    active.cage,
    active.rawCanvas.width,
    active.rawCanvas.height,
    viewSide
  );
  const targetH = Math.max(5, state.heightCm || 20);
  state.widthCm = Math.max(1, Number((targetH * props.widthRatio).toFixed(1)));
  state.depthCm = Math.max(1, Number((targetH * props.depthRatio).toFixed(1)));
  dimWidthInput.value = String(state.widthCm);
  dimDepthInput.value = String(state.depthCm);
}

function rebuildAll(reprocessImage = true, autoFrame = false): void {
  const active = getActivePhoto();
  if (!active) return;

  if (reprocessImage || !processedImage) {
    processedImage = processImage2D(active.rawCanvas, {
      bgCutMode: state.bgCutMode,
      bgTolerance: state.bgTolerance,
      edgeErode: state.edgeErode,
      fillConvexHull: state.fillConvexHull,
      invertMask: state.invertMask,
    });
    state.imageAspect = processedImage.aspect;
    if (
      state.lockAspect &&
      state.mode !== 'lathe' &&
      state.mode !== 'photoBox' &&
      state.mode !== 'multiView' &&
      state.mode !== 'basikeCode'
    ) {
      state.heightCm = Math.max(1, Number((state.widthCm / state.imageAspect).toFixed(1)));
      dimHeightInput.value = String(state.heightCm);
    }
    if (state.autoSideColor) {
      sideColorInput.value = processedImage.dominantEdgeHex;
    }
  }

  render2DPreview(processedImage);
  const built = build3DObject(processedImage, state, photos, active);
  viewport.setModel(built.group, built.dispose, autoFrame);
  viewport.setScaleReference(buildScaleReference(state.scaleRef, state.widthCm));
  updateScaleReadout();
  const photoUsage =
    state.mode === 'basikeCode'
      ? ' • CAD 3D via Código (5 vistas Basike)'
      : photos.length > 1
        ? ` • Usando ${built.usedPhotos} de ${photos.length} fotos`
        : ' • 1 foto';
  meshStatsEl.textContent = `${built.triangleCount.toLocaleString('pt-BR')} triângulos${photoUsage} • ${
    state.ecoMode ? 'Modo Leve HD' : 'Ultra Qualidade'
  }`;
}

function scheduleRebuild(reprocessImage = false): void {
  if (rebuildTimer) window.clearTimeout(rebuildTimer);
  rebuildTimer = window.setTimeout(() => {
    rebuildTimer = null;
    rebuildAll(reprocessImage, false);
  }, 45);
}

function switchMode(mode: ConvertMode): void {
  state.mode = mode;
  document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const sections: Record<ConvertMode, string> = {
    basikeCode: 'mode-controls-basikeCode',
    multiView: 'mode-controls-multiView',
    photoBox: 'mode-controls-photoBox',
    extrude: 'mode-controls-extrude',
    relief: 'mode-controls-relief',
    lathe: 'mode-controls-lathe',
    display: 'mode-controls-display',
  };
  (Object.keys(sections) as ConvertMode[]).forEach((m) => {
    document.getElementById(sections[m])!.hidden = m !== mode;
  });

  dimDepthInput.disabled = mode === 'lathe';

  // Ensure realistic 3D volumetric depth when entering multiView from thin 3cm extrusion
  if (mode === 'multiView' && state.depthCm <= 4) {
    state.depthCm = state.widthCm;
    dimDepthInput.value = String(state.depthCm);
  }

  // If entering photoBox with a single 'front' photo, enable 3/4 perspective cage automatically
  if (mode === 'photoBox' && photos.length === 1 && photos[0].role === 'front') {
    photos[0].role = 'auto34Right';
    photos[0].cage = detectBoxCageFromCanvas(photos[0].rawCanvas, 'right', state.bgTolerance);
    renderPhotoGallery();
  }

  if (mode === 'photoBox' && !state.boxAutoProportioned) {
    applyBoxAutoProportions();
    state.boxAutoProportioned = true;
  }

  rebuildAll(false, true);
}

async function handleImageFiles(fileList: FileList | File[], replaceSample = true): Promise<void> {
  const validFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (validFiles.length === 0) return;

  try {
    if (replaceSample && isSampleOnly) {
      photos = [];
      isSampleOnly = false;
    }

    const totalAfter = photos.length + validFiles.length;

    // If user previously uploaded 1 photo as 'auto34Right' and now adds more photos for multi-view,
    // normalize Photo 1 to 'front' (0°) unless they explicitly chose photoBox mode!
    if (photos.length === 1 && validFiles.length >= 1 && state.mode !== 'photoBox') {
      if (photos[0].role === 'auto34Right') {
        photos[0].role = 'front';
      }
    }

    let firstAddedId = '';
    let skippedDuplicates = 0;

    for (const file of validFiles) {
      const canvas = await loadFileToCanvas(file);
      const fp = computePhotoFingerprint(canvas);
      if (photos.some((existing) => areFingerprintsDuplicate(existing.fingerprint, fp))) {
        skippedDuplicates++;
        continue;
      }
      const role = inferRoleForNewPhoto(photos.length, totalAfter);
      const item = makePhotoItem(file.name, canvas, role, fp);
      photos.push(item);
      if (!firstAddedId) firstAddedId = item.id;
    }

    if (photos.length === 0) {
      showToast('Essa foto já está adicionada ao objeto.');
      return;
    }

    activePhotoId = firstAddedId || photos[0].id;
    syncActivePhotoBoxUI();

    // When 2+ photos are present, auto-classify orthogonal views & true 3D proportions!
    if (photos.length >= 2 && state.mode !== 'photoBox') {
      autoClassifyAndProportionMultiView();
      if (
        state.mode === 'extrude' ||
        state.mode === 'relief' ||
        state.mode === 'basikeCode'
      ) {
        switchMode('multiView');
      } else {
        rebuildAll(false, true);
      }
      const dupNote =
        skippedDuplicates > 0 ? ` (${skippedDuplicates} duplicada ignorada)` : '';
      showToast(`Volume 3D criado combinando ${photos.length} vistas automaticamente!${dupNote}`);
      return;
    }

    renderPhotoGallery();
    const active = getActivePhoto();
    const aspect = active.rawCanvas.width / active.rawCanvas.height;
    state.imageAspect = aspect;

    if (state.mode === 'basikeCode') {
      switchMode('extrude');
      showToast(`Foto "${validFiles[0].name}" convertida em 3D!`);
      return;
    }

    if (state.mode === 'photoBox') {
      applyBoxAutoProportions();
      state.boxAutoProportioned = true;
    } else if (state.lockAspect && state.mode !== 'multiView') {
      state.heightCm = Math.max(1, Number((state.widthCm / aspect).toFixed(1)));
      dimHeightInput.value = String(state.heightCm);
    }

    rebuildAll(true, true);
    showToast(
      photos.length > 1
        ? `Objeto 3D atualizado combinando ${photos.length} fotos!`
        : `Foto "${validFiles[0].name}" convertida em 3D!`
    );
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao carregar imagens.');
  }
}

function loadSample(sample: SampleId): void {
  const sampleNames: Record<SampleId, string> = {
    basike: 'Blueprint Case Basike',
    star: 'Logo Estrela 2D',
    bottle: 'Garrafa (Perfil)',
    emblem: 'Medalha Relevo',
    poster: 'Display Produto',
  };
  const canvas = createSampleCanvas(sample);
  const item = makePhotoItem(sampleNames[sample], canvas, 'front');
  photos = [item];
  activePhotoId = item.id;
  isSampleOnly = true;
  syncActivePhotoBoxUI();
  renderPhotoGallery();

  if (sample === 'basike') {
    state.widthCm = 6.8;
    state.heightCm = 3.1;
    state.depthCm = 4.3;
    state.roughness = 0.48;
    state.metalness = 0.04;
    state.scaleRef = 'card';
    dimWidthInput.value = '6.8';
    dimHeightInput.value = '3.1';
    dimDepthInput.value = '4.3';
    matRoughnessInput.value = '0.48';
    matRoughnessVal.textContent = '0.48';
    matMetalnessInput.value = '0.04';
    matMetalnessVal.textContent = '0.04';
    scaleRefSelect.value = 'card';
    state.bgCutMode = 'none';
    bgCutModeSelect.value = 'none';
    rebuildAll(true, false);
    switchMode('basikeCode');
    showToast('Case Basike 3D (recriado via código) carregado!');
    return;
  }

  state.imageAspect = 1;
  state.widthCm = sample === 'bottle' ? 8 : 20;
  state.heightCm = sample === 'bottle' ? 24 : 20;
  state.depthCm = sample === 'poster' ? 2.5 : 3;
  dimWidthInput.value = String(state.widthCm);
  dimHeightInput.value = String(state.heightCm);
  dimDepthInput.value = String(state.depthCm);

  if (sample === 'bottle') {
    state.bgCutMode = 'border';
    bgCutModeSelect.value = 'border';
    rebuildAll(true, false);
    switchMode('lathe');
  } else if (sample === 'emblem') {
    state.bgCutMode = 'none';
    bgCutModeSelect.value = 'none';
    rebuildAll(true, false);
    switchMode('relief');
  } else if (sample === 'poster') {
    state.bgCutMode = 'none';
    bgCutModeSelect.value = 'none';
    rebuildAll(true, false);
    switchMode('display');
  } else {
    state.bgCutMode = 'border';
    bgCutModeSelect.value = 'border';
    rebuildAll(true, false);
    switchMode('extrude');
  }
  showToast('Exemplo carregado!');
}

// --- Event Bindings ---

document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as ConvertMode;
    switchMode(mode);
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => loadSample(btn.dataset.sample as SampleId));
});

// Dropzone & Multi-File Upload
dropzone.addEventListener('click', () => fileInput.click());
btnAddPhotos.addEventListener('click', () => fileInput.click());
btnClearPhotos.addEventListener('click', () => {
  if (photos.length <= 1) return;
  const active = getActivePhoto();
  photos = [active];
  activePhotoId = active.id;
  renderPhotoGallery();
  rebuildAll(true, false);
  showToast('Fotos extras removidas.');
});

dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener('change', () => {
  if (fileInput.files && fileInput.files.length > 0) {
    void handleImageFiles(fileInput.files);
  }
  fileInput.value = '';
});

['dragenter', 'dragover'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
  });
});
dropzone.addEventListener('drop', (e) => {
  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
    void handleImageFiles(e.dataTransfer.files);
  }
});

// 2D Mask controls
bgCutModeSelect.addEventListener('change', () => {
  state.bgCutMode = bgCutModeSelect.value as BgCutMode;
  scheduleRebuild(true);
});
bgToleranceInput.addEventListener('input', () => {
  state.bgTolerance = Number(bgToleranceInput.value);
  bgToleranceVal.textContent = String(state.bgTolerance);
  scheduleRebuild(true);
});
edgeErodeInput.addEventListener('input', () => {
  state.edgeErode = Number(edgeErodeInput.value);
  edgeErodeVal.textContent = `${state.edgeErode} px`;
  scheduleRebuild(true);
});
fillConvexInput.addEventListener('change', () => {
  state.fillConvexHull = fillConvexInput.checked;
  scheduleRebuild(true);
});
invertMaskInput.addEventListener('change', () => {
  state.invertMask = invertMaskInput.checked;
  scheduleRebuild(true);
});

// Procedural Basike 3D CAD controls
basikeLidInput.addEventListener('input', () => {
  state.basikeLidOpenDeg = Number(basikeLidInput.value);
  basikeLidVal.textContent = `${state.basikeLidOpenDeg}°`;
  scheduleRebuild(false);
});
basikeBodyColorInput.addEventListener('input', () => {
  state.basikeBodyColor = basikeBodyColorInput.value;
  scheduleRebuild(false);
});
basikeLogoColorInput.addEventListener('input', () => {
  state.basikeLogoColor = basikeLogoColorInput.value;
  scheduleRebuild(false);
});
basikeBrandTextInput.addEventListener('input', () => {
  state.basikeBrandText = basikeBrandTextInput.value || ' ';
  scheduleRebuild(false);
});

// Multi-View 3D Volume controls
mvResInput.addEventListener('input', () => {
  state.multiViewResolution = Number(mvResInput.value);
  mvResVal.textContent = String(state.multiViewResolution);
  scheduleRebuild(false);
});
mvSmoothInput.addEventListener('input', () => {
  state.multiViewSmooth = Number(mvSmoothInput.value);
  mvSmoothVal.textContent = String(state.multiViewSmooth);
  scheduleRebuild(false);
});
document.getElementById('btn-autoclassify-views')!.addEventListener('click', () => {
  autoClassifyAndProportionMultiView();
  rebuildAll(false, true);
  showToast(`Vistas e proporção 3D detectadas para ${photos.length} fotos!`);
});
document.getElementById('btn-distribute-angles')!.addEventListener('click', () => {
  distributeAngles360();
  showToast(`Ângulos 360° distribuídos entre as ${photos.length} fotos!`);
});

// Interactive 7-point 3D box cage dragging on #preview-2d
const getCanvasNormPos = (e: PointerEvent) => {
  const r = preview2DCanvas.getBoundingClientRect();
  return {
    x: Math.max(0.005, Math.min(0.995, (e.clientX - r.left) / Math.max(1, r.width))),
    y: Math.max(0.005, Math.min(0.995, (e.clientY - r.top) / Math.max(1, r.height))),
  };
};

preview2DCanvas.addEventListener('pointerdown', (e) => {
  const active = getActivePhoto();
  if (
    state.mode !== 'photoBox' ||
    (active.role !== 'auto34Right' && active.role !== 'auto34Left')
  ) {
    return;
  }
  const pos = getCanvasNormPos(e);
  const keys: (keyof BoxCagePoints)[] = ['ct', 'tl', 'tr', 'bl', 'cb', 'br', 'back'];
  let bestKey: keyof BoxCagePoints | null = null;
  let bestDist = 0.085;
  for (const k of keys) {
    const d = Math.hypot(active.cage[k].x - pos.x, active.cage[k].y - pos.y);
    if (d < bestDist) {
      bestDist = d;
      bestKey = k;
    }
  }
  if (bestKey) {
    draggingCageKey = bestKey;
    preview2DCanvas.setPointerCapture(e.pointerId);
    if (processedImage) render2DPreview(processedImage);
  }
});

preview2DCanvas.addEventListener('pointermove', (e) => {
  if (!draggingCageKey || state.mode !== 'photoBox') return;
  const active = getActivePhoto();
  active.cage[draggingCageKey] = getCanvasNormPos(e);
  if (processedImage) render2DPreview(processedImage);
  scheduleRebuild(false);
});

const stopCageDrag = () => {
  if (!draggingCageKey) return;
  draggingCageKey = null;
  if (processedImage) render2DPreview(processedImage);
  rebuildAll(false, false);
};
preview2DCanvas.addEventListener('pointerup', stopCageDrag);
preview2DCanvas.addEventListener('pointercancel', stopCageDrag);

boxViewSideSelect.addEventListener('change', () => {
  const active = getActivePhoto();
  const vs = boxViewSideSelect.value as BoxViewSide;
  state.boxViewSide = vs;
  active.role = vs === 'left' ? 'auto34Left' : 'auto34Right';
  active.cage = detectBoxCageFromCanvas(active.rawCanvas, vs, state.bgTolerance);
  renderPhotoGallery();
  applyBoxAutoProportions();
  rebuildAll(false, true);
});
document.getElementById('btn-autodetect-box')!.addEventListener('click', () => {
  const active = getActivePhoto();
  const vs: BoxViewSide = active.role === 'auto34Left' ? 'left' : 'right';
  active.cage = detectBoxCageFromCanvas(active.rawCanvas, vs, state.bgTolerance);
  applyBoxAutoProportions();
  rebuildAll(false, true);
  showToast('Cantos da caixa detectados automaticamente!');
});
document.getElementById('btn-autoscale-box')!.addEventListener('click', () => {
  applyBoxAutoProportions();
  rebuildAll(false, true);
  showToast('Proporção 3D ajustada à foto!');
});

// Real-world Physical Dimensions (cm)
lockAspectInput.addEventListener('change', () => {
  state.lockAspect = lockAspectInput.checked;
});
dimWidthInput.addEventListener('input', () => {
  const prevW = state.widthCm || 1;
  const val = Math.max(1, Math.min(500, Number(dimWidthInput.value) || 1));
  state.widthCm = val;
  if (state.lockAspect) {
    if (
      state.mode === 'multiView' ||
      state.mode === 'photoBox' ||
      state.mode === 'basikeCode'
    ) {
      const ratio = val / prevW;
      state.heightCm = Math.max(0.5, Number((state.heightCm * ratio).toFixed(1)));
      state.depthCm = Math.max(0.5, Number((state.depthCm * ratio).toFixed(1)));
      dimHeightInput.value = String(state.heightCm);
      dimDepthInput.value = String(state.depthCm);
    } else if (state.mode !== 'lathe') {
      state.heightCm = Math.max(1, Number((val / state.imageAspect).toFixed(1)));
      dimHeightInput.value = String(state.heightCm);
    }
  }
  scheduleRebuild(false);
});
dimHeightInput.addEventListener('input', () => {
  const prevH = state.heightCm || 1;
  const val = Math.max(1, Math.min(500, Number(dimHeightInput.value) || 1));
  state.heightCm = val;
  if (state.lockAspect) {
    if (
      state.mode === 'multiView' ||
      state.mode === 'photoBox' ||
      state.mode === 'basikeCode'
    ) {
      const ratio = val / prevH;
      state.widthCm = Math.max(0.5, Number((state.widthCm * ratio).toFixed(1)));
      state.depthCm = Math.max(0.5, Number((state.depthCm * ratio).toFixed(1)));
      dimWidthInput.value = String(state.widthCm);
      dimDepthInput.value = String(state.depthCm);
    } else if (state.mode !== 'lathe') {
      state.widthCm = Math.max(1, Number((val * state.imageAspect).toFixed(1)));
      dimWidthInput.value = String(state.widthCm);
    }
  }
  scheduleRebuild(false);
});
dimDepthInput.addEventListener('input', () => {
  state.depthCm = Math.max(0.2, Math.min(300, Number(dimDepthInput.value) || 0.2));
  scheduleRebuild(false);
});
scaleRefSelect.addEventListener('change', () => {
  state.scaleRef = scaleRefSelect.value as ScaleReference;
  viewport.setScaleReference(buildScaleReference(state.scaleRef, state.widthCm));
});

// Mode-specific geometry controls
extrudeBevelInput.addEventListener('input', () => {
  state.extrudeBevelCm = Number(extrudeBevelInput.value);
  extrudeBevelVal.textContent = `${state.extrudeBevelCm.toFixed(2)} cm`;
  scheduleRebuild(false);
});
extrudeSmoothInput.addEventListener('input', () => {
  state.extrudeSmooth = Number(extrudeSmoothInput.value);
  extrudeSmoothVal.textContent = String(state.extrudeSmooth);
  scheduleRebuild(false);
});
reliefResInput.addEventListener('input', () => {
  state.reliefResolution = Number(reliefResInput.value);
  reliefResVal.textContent = `${state.reliefResolution} px`;
  scheduleRebuild(false);
});
reliefBlurInput.addEventListener('input', () => {
  state.reliefBlur = Number(reliefBlurInput.value);
  reliefBlurVal.textContent = String(state.reliefBlur);
  scheduleRebuild(false);
});
reliefInvertInput.addEventListener('change', () => {
  state.reliefInvert = reliefInvertInput.checked;
  scheduleRebuild(false);
});
latheSegmentsInput.addEventListener('input', () => {
  state.latheSegments = Number(latheSegmentsInput.value);
  latheSegmentsVal.textContent = String(state.latheSegments);
  scheduleRebuild(false);
});
displayStyleSelect.addEventListener('change', () => {
  state.displayStyle = displayStyleSelect.value as DisplayStyle;
  scheduleRebuild(false);
});

// Material & Lighting controls
document.querySelectorAll<HTMLButtonElement>('[data-mat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.mat as MaterialPreset;
    state.materialPreset = preset;
    document.querySelectorAll<HTMLButtonElement>('[data-mat]').forEach((b) => {
      b.classList.toggle('is-active', b === btn);
    });
    if (preset === 'original') {
      state.roughness = 0.78;
      state.metalness = 0.0;
    } else if (preset === 'matte') {
      state.roughness = 0.88;
      state.metalness = 0.0;
    } else if (preset === 'glossy') {
      state.roughness = 0.12;
      state.metalness = 0.1;
    } else {
      state.roughness = 0.22;
      state.metalness = 0.88;
    }
    matRoughnessInput.value = String(state.roughness);
    matRoughnessVal.textContent = state.roughness.toFixed(2);
    matMetalnessInput.value = String(state.metalness);
    matMetalnessVal.textContent = state.metalness.toFixed(2);
    scheduleRebuild(false);
  });
});

autoSideColorInput.addEventListener('change', () => {
  state.autoSideColor = autoSideColorInput.checked;
  scheduleRebuild(false);
});
sideColorInput.addEventListener('input', () => {
  state.autoSideColor = false;
  autoSideColorInput.checked = false;
  state.sideColor = sideColorInput.value;
  scheduleRebuild(false);
});
matDetailInput.addEventListener('input', () => {
  state.surfaceDetail = Number(matDetailInput.value);
  matDetailVal.textContent = state.surfaceDetail.toFixed(2);
  scheduleRebuild(false);
});
matRoughnessInput.addEventListener('input', () => {
  state.roughness = Number(matRoughnessInput.value);
  matRoughnessVal.textContent = state.roughness.toFixed(2);
  scheduleRebuild(false);
});
matMetalnessInput.addEventListener('input', () => {
  state.metalness = Number(matMetalnessInput.value);
  matMetalnessVal.textContent = state.metalness.toFixed(2);
  scheduleRebuild(false);
});
lightPresetSelect.addEventListener('change', () => {
  state.lightPreset = lightPresetSelect.value as LightPreset;
  viewport.setLightPreset(state.lightPreset);
});

// Viewport toolbar controls
ecoModeInput.addEventListener('change', () => {
  state.ecoMode = ecoModeInput.checked;
  viewport.setEcoMode(state.ecoMode);
  scheduleRebuild(false);
});
btnResetCam.addEventListener('click', () => viewport.frameModel());

let autoRotateOn = false;
btnAutoRotate.addEventListener('click', () => {
  autoRotateOn = !autoRotateOn;
  btnAutoRotate.classList.toggle('is-active', autoRotateOn);
  btnAutoRotate.setAttribute('aria-pressed', String(autoRotateOn));
  viewport.setAutoRotate(autoRotateOn);
});

let wireframeOn = false;
btnWireframe.addEventListener('click', () => {
  wireframeOn = !wireframeOn;
  btnWireframe.classList.toggle('is-active', wireframeOn);
  btnWireframe.setAttribute('aria-pressed', String(wireframeOn));
  viewport.setWireframe(wireframeOn);
});

let gridOn = true;
btnGrid.addEventListener('click', () => {
  gridOn = !gridOn;
  btnGrid.classList.toggle('is-active', gridOn);
  btnGrid.setAttribute('aria-pressed', String(gridOn));
  viewport.setGridVisible(gridOn);
});

// --- Export Modal ---
document.getElementById('open-export-btn')!.addEventListener('click', () => {
  const depthText =
    state.mode === 'lathe' ? state.widthCm.toFixed(1) : state.depthCm.toFixed(1);
  exportScaleSummary.textContent = `Tamanho real gravado no arquivo 3D: ${state.widthCm.toFixed(
    1
  )} × ${state.heightCm.toFixed(1)} × ${depthText} cm (${(state.widthCm / 100).toFixed(2)} m × ${(
    state.heightCm / 100
  ).toFixed(2)} m).`;
  embedCodeEl.textContent = generateEmbedSnippet(state);
  exportDialog.showModal();
});

document.getElementById('dl-glb-btn')!.addEventListener('click', async () => {
  const model = viewport.getCurrentModel();
  if (!model) return;
  showToast('Gerando arquivo .GLB...');
  try {
    const blob = await exportToGLB(model);
    triggerDownload(blob, 'meu-objeto-3d.glb');
    showToast('Arquivo .GLB baixado com sucesso!');
  } catch {
    showToast('Erro ao exportar .GLB.');
  }
});

document.getElementById('dl-usdz-btn')!.addEventListener('click', async () => {
  const model = viewport.getCurrentModel();
  if (!model) return;
  showToast('Gerando arquivo .USDZ para iPhone/iPad...');
  try {
    const blob = await exportToUSDZ(model);
    triggerDownload(blob, 'meu-objeto-3d.usdz');
    showToast('Arquivo .USDZ baixado com sucesso!');
  } catch {
    showToast('Erro ao exportar .USDZ.');
  }
});

document.getElementById('dl-html-btn')!.addEventListener('click', async () => {
  const model = viewport.getCurrentModel();
  if (!model) return;
  showToast('Empacotando página HTML 3D + AR...');
  try {
    const glb = await exportToGLB(model);
    const htmlBlob = await generateStandaloneHTML(glb, state);
    triggerDownload(htmlBlob, 'objeto-3d-ar.html');
    showToast('Página HTML pronta baixada!');
  } catch {
    showToast('Erro ao gerar página HTML.');
  }
});

document.getElementById('dl-png-btn')!.addEventListener('click', async () => {
  try {
    const png = await viewport.captureTransparentPNG();
    triggerDownload(png, 'render-3d-transparente.png');
    showToast('Render PNG transparente salvo!');
  } catch {
    showToast('Erro ao capturar PNG.');
  }
});

document.getElementById('copy-embed-btn')!.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(embedCodeEl.textContent || '');
    showToast('Código HTML copiado para a área de transferência!');
  } catch {
    showToast('Não foi possível copiar automaticamente.');
  }
});

// --- AR & Camera Modal ---
const tabModelViewer = document.getElementById('tab-modelviewer')!;
const tabWebcam = document.getElementById('tab-webcam')!;
const panelModelViewer = document.getElementById('panel-modelviewer')!;
const panelWebcam = document.getElementById('panel-webcam')!;

function selectArTab(tab: 'modelviewer' | 'webcam'): void {
  const isMv = tab === 'modelviewer';
  tabModelViewer.classList.toggle('is-active', isMv);
  tabModelViewer.setAttribute('aria-selected', String(isMv));
  tabWebcam.classList.toggle('is-active', !isMv);
  tabWebcam.setAttribute('aria-selected', String(!isMv));
  panelModelViewer.hidden = !isMv;
  panelWebcam.hidden = isMv;

  if (!isMv) {
    const model = viewport.getCurrentModel();
    if (model) liveCamera.setPreviewModel(model);
  } else {
    liveCamera.stop();
  }
}

tabModelViewer.addEventListener('click', () => selectArTab('modelviewer'));
tabWebcam.addEventListener('click', () => selectArTab('webcam'));

let modelViewerLoaded = false;

document.getElementById('open-ar-btn')!.addEventListener('click', async () => {
  const model = viewport.getCurrentModel();
  if (!model) return;
  selectArTab('modelviewer');
  arDialog.showModal();

  if (!modelViewerLoaded) {
    await import('@google/model-viewer');
    modelViewerLoaded = true;
  }

  if (activeGlbUrl) URL.revokeObjectURL(activeGlbUrl);
  if (activeUsdzUrl) URL.revokeObjectURL(activeUsdzUrl);

  try {
    const glbBlob = await exportToGLB(model);
    activeGlbUrl = URL.createObjectURL(glbBlob);
    modelViewerEl.src = activeGlbUrl;

    const usdzBlob = await exportToUSDZ(model);
    activeUsdzUrl = URL.createObjectURL(usdzBlob);
    modelViewerEl.setAttribute('ios-src', activeUsdzUrl);
  } catch {
    showToast('Não foi possível preparar o preview AR.');
  }
});

document.getElementById('btn-start-cam')!.addEventListener('click', () => {
  const model = viewport.getCurrentModel();
  if (model) liveCamera.setPreviewModel(model);
  void liveCamera.start();
});
document.getElementById('btn-flip-cam')!.addEventListener('click', () => {
  void liveCamera.flipCamera();
});
camDistanceInput.addEventListener('input', () => {
  const cm = Number(camDistanceInput.value);
  camDistanceVal.textContent = `${cm} cm`;
  liveCamera.setDistanceCm(cm);
});

// Cleanup on dialog close & reset returnValue (Modern Web Guidance)
exportDialog.addEventListener('close', () => {
  exportDialog.returnValue = '';
});
arDialog.addEventListener('close', () => {
  liveCamera.stop();
  arDialog.returnValue = '';
});

// Fallback for browsers without <dialog closedby="any"> support (Modern Web Guidance)
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (e: PointerEvent, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]').forEach((dialog) => {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
    });
  });
}

// Initial build with the code-recreated Basike 3D charging case!
loadSample('basike');
