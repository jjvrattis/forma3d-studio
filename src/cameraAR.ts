import * as THREE from 'three';

/**
 * Live Camera AR Preview Overlay:
 * Streams webcam or rear mobile camera via getUserMedia and renders the 3D object
 * at calibrated perspective distance (in cm) so the user can visually compare real-world size.
 */
export class LiveCameraAR {
  private video: HTMLVideoElement;
  private canvas: HTMLCanvasElement;
  private statusEl: HTMLElement;
  private errorEl: HTMLElement;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pivot: THREE.Group;

  private stream: MediaStream | null = null;
  private facingMode: 'environment' | 'user' = 'environment';
  private distanceCm = 60;
  private active = false;
  private rafId = 0;

  private isDragging = false;
  private lastX = 0;
  private lastY = 0;

  constructor(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    statusEl: HTMLElement,
    errorEl: HTMLElement
  ) {
    this.video = video;
    this.canvas = canvas;
    this.statusEl = statusEl;
    this.errorEl = errorEl;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'default',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

    this.scene = new THREE.Scene();
    // Typical webcam / smartphone vertical FOV is ~54 degrees
    this.camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.01, 20);
    this.camera.position.set(0, 0, this.distanceCm / 100);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.2);
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(1, 1.5, 2);
    this.scene.add(hemi, key);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    this.bindPointerEvents();
  }

  public setPreviewModel(sourceGroup: THREE.Group): void {
    while (this.pivot.children.length > 0) {
      this.pivot.remove(this.pivot.children[0]);
    }
    const clone = sourceGroup.clone(true);
    // Center bounding box vertically inside pivot so object floats cleanly at camera center
    const box = new THREE.Box3().setFromObject(clone);
    const center = new THREE.Vector3();
    box.getCenter(center);
    clone.position.sub(center);
    this.pivot.add(clone);
    this.pivot.rotation.set(0.15, -0.35, 0);
  }

  public setDistanceCm(cm: number): void {
    this.distanceCm = Math.max(20, Math.min(250, cm));
    this.camera.position.set(0, 0, this.distanceCm / 100);
  }

  public async start(): Promise<void> {
    this.errorEl.hidden = true;
    this.active = true;
    this.resize();
    this.loop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.showError(
        'Seu navegador não liberou acesso à câmera (exige HTTPS ou localhost). Você ainda pode girar o objeto 3D aqui para conferir a proporção.'
      );
      return;
    }

    this.stopStream();
    this.statusEl.textContent = 'Abrindo câmera...';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: this.facingMode }, width: { ideal: 1280 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.statusEl.textContent = `Câmera ativa • ${this.distanceCm} cm`;
    } catch {
      // Fallback to any available webcam
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        this.video.srcObject = this.stream;
        await this.video.play();
        this.statusEl.textContent = `Webcam ativa • ${this.distanceCm} cm`;
      } catch {
        this.showError(
          'Permissão de câmera negada ou nenhuma câmera detectada neste PC. Permita o acesso à câmera ou use a aba "AR Real (Celular)".'
        );
      }
    }
  }

  public async flipCamera(): Promise<void> {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    await this.start();
  }

  public stop(): void {
    this.active = false;
    cancelAnimationFrame(this.rafId);
    this.stopStream();
    this.statusEl.textContent = 'Câmera desligada';
  }

  private stopStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  private showError(msg: string): void {
    this.statusEl.textContent = 'Sem câmera';
    this.errorEl.textContent = msg;
    this.errorEl.hidden = false;
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.pivot.rotation.y += dx * 0.01;
      this.pivot.rotation.x = Math.max(-1.2, Math.min(1.2, this.pivot.rotation.x + dy * 0.01));
    });
    const end = () => {
      this.isDragging = false;
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  private loop = (): void => {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.loop);
    this.resize();
    this.renderer.render(this.scene, this.camera);
  };
}
