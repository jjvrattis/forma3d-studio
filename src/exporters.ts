import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import type { StudioState } from './types';

/**
 * Exports a Three.js object to binary .GLB (1 unit = 1 meter for accurate AR scale).
 */
export async function exportToGLB(object: THREE.Object3D): Promise<Blob> {
  const exporter = new GLTFExporter();
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      object,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const json = JSON.stringify(result);
          resolve(new TextEncoder().encode(json).buffer);
        }
      },
      (err) => reject(err),
      { binary: true }
    );
  });
  return new Blob([buffer], { type: 'model/gltf-binary' });
}

/**
 * Exports a Three.js object to .USDZ for native iOS / iPadOS AR Quick Look in real size.
 */
export async function exportToUSDZ(object: THREE.Object3D): Promise<Blob> {
  const exporter = new USDZExporter();
  const array = await exporter.parseAsync(object);
  const bytes = new Uint8Array(array.byteLength);
  bytes.set(array);
  return new Blob([bytes.buffer], { type: 'model/vnd.usdz+zip' });
}

/**
 * Generates clean HTML embed snippet for any website using Google <model-viewer>
 * with locked real-world physical AR scale (ar-scale="fixed").
 */
export function generateEmbedSnippet(state: StudioState): string {
  const w = state.widthCm.toFixed(1);
  const h = state.heightCm.toFixed(1);
  const d = state.depthCm.toFixed(1);
  return `<!-- Forma3D Studio — Embed 3D + AR em Tamanho Real (${w} × ${h} × ${d} cm) -->
<script type="module" src="https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js"></script>

<model-viewer
  src="./meu-objeto-3d.glb"
  ios-src="./meu-objeto-3d.usdz"
  alt="Objeto 3D (${w} × ${h} × ${d} cm)"
  camera-controls
  auto-rotate
  ar
  ar-modes="webxr scene-viewer quick-look"
  ar-scale="fixed"
  shadow-intensity="1"
  style="width: 100%; height: 480px; background: #11141d; border-radius: 12px;"
>
  <button slot="ar-button" style="position:absolute;bottom:16px;left:50%;transform:translateX(-50%);padding:10px 18px;border:0;border-radius:999px;background:#6366f1;color:#fff;font-weight:700;cursor:pointer;">
    Ver em Tamanho Real (AR)
  </button>
</model-viewer>`;
}

/**
 * Creates a single self-contained HTML file with the .GLB embedded as a data URL
 * so the user can open it directly or host it on any website with zero extra files.
 */
export async function generateStandaloneHTML(glbBlob: Blob, state: StudioState): Promise<Blob> {
  const base64 = await blobToBase64(glbBlob);
  const dims = `${state.widthCm.toFixed(1)} × ${state.heightCm.toFixed(1)} × ${state.depthCm.toFixed(1)} cm`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark" />
  <title>Objeto 3D (${dims}) — Forma3D Studio</title>
  <script type="module" src="https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js"></script>
  <style>
    html, body { margin: 0; height: 100%; background: #0f1117; color: #f1f5f9; font-family: system-ui, sans-serif; }
    model-viewer { width: 100vw; height: 100dvh; display: block; }
    .badge { position: fixed; top: 14px; left: 14px; padding: 6px 12px; border-radius: 999px; background: rgba(15,17,23,0.82); border: 1px solid #334155; font-size: 12px; font-family: ui-monospace, monospace; }
    .ar-btn { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); padding: 12px 20px; border: 0; border-radius: 999px; background: #818cf8; color: #0b0e17; font-weight: 700; font-size: 14px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="badge">Tamanho real: ${dims}</div>
  <model-viewer
    src="data:model/gltf-binary;base64,${base64}"
    alt="Objeto 3D (${dims})"
    camera-controls
    auto-rotate
    ar
    ar-modes="webxr scene-viewer quick-look"
    ar-scale="fixed"
    shadow-intensity="1"
    environment-image="neutral"
  >
    <button slot="ar-button" class="ar-btn">📐 Ver em Tamanho Real (Câmera AR)</button>
  </model-viewer>
</body>
</html>`;

  return new Blob([html], { type: 'text/html;charset=utf-8' });
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Falha ao codificar arquivo GLB.'));
    reader.readAsDataURL(blob);
  });
}
