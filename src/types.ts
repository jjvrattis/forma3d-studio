export type ConvertMode =
  | 'basikeCode'
  | 'multiView'
  | 'photoBox'
  | 'extrude'
  | 'relief'
  | 'lathe'
  | 'display';
export type BgCutMode = 'border' | 'none' | 'global';
export type ScaleReference = 'none' | 'card' | 'phone' | 'can';
export type DisplayStyle = 'frame' | 'box' | 'stand' | 'prism';
export type MaterialPreset = 'original' | 'matte' | 'glossy' | 'metal';
export type LightPreset = 'studio' | 'daylight' | 'dramatic' | 'neutral';
export type SampleId = 'basike' | 'star' | 'bottle' | 'emblem' | 'poster';
export type BoxViewSide = 'right' | 'left';

export type PhotoRole =
  | 'auto34Right'
  | 'auto34Left'
  | 'front'
  | 'right'
  | 'back'
  | 'left'
  | 'top'
  | 'bottom'
  | 'extra';

export interface NormPoint {
  x: number; // 0..1 relative to raw image width
  y: number; // 0..1 relative to raw image height
}

export interface BoxCagePoints {
  back: NormPoint;
  tl: NormPoint;
  tr: NormPoint;
  ct: NormPoint;
  bl: NormPoint;
  cb: NormPoint;
  br: NormPoint;
}

export interface PhotoItem {
  id: string;
  name: string;
  role: PhotoRole;
  rawCanvas: HTMLCanvasElement;
  thumbUrl: string;
  fingerprint: Uint8Array;
  cage: BoxCagePoints;
}

export interface StudioState {
  mode: ConvertMode;
  ecoMode: boolean;
  // 2D image processing
  bgCutMode: BgCutMode;
  bgTolerance: number;
  edgeErode: number;
  fillConvexHull: boolean;
  invertMask: boolean;
  // Physical dimensions in cm (exported as meters: cm / 100)
  widthCm: number;
  heightCm: number;
  depthCm: number;
  lockAspect: boolean;
  imageAspect: number;
  scaleRef: ScaleReference;
  // Procedural CAD Basike 3D Case mode
  basikeLidOpenDeg: number;
  basikeBodyColor: string;
  basikeLogoColor: string;
  basikeBrandText: string;
  // Multi-View 3D Volume mode
  multiViewResolution: number;
  multiViewSmooth: number;
  // Mode-specific geometry
  extrudeBevelCm: number;
  extrudeSmooth: number;
  reliefResolution: number;
  reliefBlur: number;
  reliefInvert: boolean;
  latheSegments: number;
  displayStyle: DisplayStyle;
  // Photo 3D Box perspective mode
  boxViewSide: BoxViewSide;
  boxCage: BoxCagePoints;
  boxAutoProportioned: boolean;
  // Material & Lighting
  materialPreset: MaterialPreset;
  surfaceDetail: number;
  autoSideColor: boolean;
  sideColor: string;
  roughness: number;
  metalness: number;
  lightPreset: LightPreset;
}

export interface ProcessedImage2D {
  width: number;
  height: number;
  aspect: number;
  /** Dominant edge/surface color sampled from foreground for natural side coloring */
  dominantEdgeHex: string;
  /** Crisp transparent RGBA canvas for the 2D checkerboard preview */
  previewCanvas: HTMLCanvasElement;
  /** Edge-color-bled RGBA canvas for WebGL textures (eliminates white halos/seams) */
  textureCanvas: HTMLCanvasElement;
  /** Downsampled mask grid (0 or 1) for fast silhouette/contour tracing */
  maskWidth: number;
  maskHeight: number;
  mask: Uint8Array;
  /** Full RGBA ImageData of the cropped preview canvas for heightmap sampling */
  sourceData: ImageData;
}
