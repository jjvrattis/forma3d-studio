import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { LightPreset } from './types';

export class StudioViewport {
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;

  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private gridHelper: THREE.GridHelper;
  private shadowFloor: THREE.Mesh;
  private contactShadow: THREE.Mesh;
  private contactShadowTex: THREE.CanvasTexture;

  private currentModel: THREE.Group | null = null;
  private currentDispose: (() => void) | null = null;
  private scaleRefGroup: THREE.Group | null = null;

  private wireframe = false;
  private activeFramesLeft = 120;
  private rafId = 0;
  private resizeObserver: ResizeObserver;

  constructor(host: HTMLElement) {
    this.host = host;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Khronos PBR Neutral tone mapping preserves true darks (deep matte black) and true product colors without gray washout
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.005, 50);
    this.camera.position.set(0.28, 0.24, 0.42);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.maxDistance = 12;
    this.controls.minDistance = 0.04;
    this.controls.target.set(0, 0.1, 0);
    this.controls.addEventListener('change', () => this.wakeRender(45));
    this.controls.addEventListener('start', () => this.wakeRender(120));

    // Procedural studio reflections (Spline/Apple-style soft IBL)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.035);
    this.scene.environment = this.envRT.texture;

    // Balanced photo-faithful 3-Point Studio Lighting Rig (preserves deep darks without white glare haze)
    this.hemiLight = new THREE.HemisphereLight(0xf1f5f9, 0x0b0f19, 0.95);

    this.keyLight = new THREE.DirectionalLight(0xfffdf8, 1.05);
    this.keyLight.position.set(1.3, 2.1, 1.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.1;
    this.keyLight.shadow.camera.far = 6;
    const d = 0.85;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.008;

    this.fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.38);
    this.fillLight.position.set(-1.5, 0.9, 0.9);

    this.rimLight = new THREE.DirectionalLight(0xc7d2fe, 0.32);
    this.rimLight.position.set(-0.6, 1.4, -1.8);

    this.scene.add(this.hemiLight, this.keyLight, this.fillLight, this.rimLight);

    // Real-scale floor grid: 2 m total / 20 divisions = 10 cm per square
    this.gridHelper = new THREE.GridHelper(2.0, 20, 0x6366f1, 0x23293d);
    this.gridHelper.position.y = 0;
    this.scene.add(this.gridHelper);

    this.shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShadowMaterial({ opacity: 0.28 })
    );
    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.position.y = -0.0004;
    this.shadowFloor.receiveShadow = true;
    this.scene.add(this.shadowFloor);

    // Soft radial contact shadow right beneath the object (zero shadow-map overhead, always grounds the object!)
    this.contactShadowTex = createRadialShadowTexture();
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 0.3),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.52,
      })
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.0003;
    this.scene.add(this.contactShadow);

    this.setEcoMode(true);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(host);

    this.animate();
  }

  public wakeRender(frames = 90): void {
    if (frames > this.activeFramesLeft) {
      this.activeFramesLeft = frames;
    }
  }

  public setModel(group: THREE.Group, disposeFn: () => void, autoFrame = false): void {
    if (this.currentModel) {
      this.scene.remove(this.currentModel);
    }
    if (this.currentDispose) {
      this.currentDispose();
    }
    this.currentModel = group;
    this.currentDispose = disposeFn;

    // Maximize anisotropic sharpness on every texture
    const maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (std.map) {
            std.map.anisotropy = maxAniso;
            std.map.needsUpdate = true;
          }
          if (std.bumpMap) {
            std.bumpMap.anisotropy = maxAniso;
            std.bumpMap.needsUpdate = true;
          }
        }
      }
    });

    this.applyWireframe(group, this.wireframe);
    this.scene.add(group);
    this.updateContactShadowFootprint(group);

    if (autoFrame) {
      this.frameModel();
    }
    this.wakeRender(90);
  }

  public getCurrentModel(): THREE.Group | null {
    return this.currentModel;
  }

  public setScaleReference(refGroup: THREE.Group | null): void {
    if (this.scaleRefGroup) {
      this.scene.remove(this.scaleRefGroup);
      this.scaleRefGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
      this.scaleRefGroup = null;
    }
    if (refGroup) {
      this.scaleRefGroup = refGroup;
      this.scene.add(refGroup);
    }
    this.wakeRender(60);
  }

  public frameModel(): void {
    if (!this.currentModel) return;
    const box = new THREE.Box3().setFromObject(this.currentModel);
    if (box.isEmpty()) return;

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.05);
    const dist = maxDim * 2.1;
    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.55, center.y + dist * 0.34, center.z + dist * 0.96);
    this.camera.near = Math.max(0.002, maxDim * 0.01);
    this.camera.far = Math.max(20, maxDim * 50);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.wakeRender(90);
  }

  public setEcoMode(eco: boolean): void {
    // Because idle sleep drops GPU to 0% when stationary, we can safely keep crisp DPR & soft shadows!
    const cap = eco ? 1.5 : 2.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.shadowMap.enabled = true;
    const mapRes = eco ? 1024 : 2048;
    if (this.keyLight.shadow.mapSize.x !== mapRes) {
      this.keyLight.shadow.mapSize.set(mapRes, mapRes);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
    this.handleResize();
    this.wakeRender(60);
  }

  public setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 1.8;
    this.wakeRender(120);
  }

  public setWireframe(enabled: boolean): void {
    this.wireframe = enabled;
    if (this.currentModel) {
      this.applyWireframe(this.currentModel, enabled);
    }
    this.wakeRender(60);
  }

  public setGridVisible(visible: boolean): void {
    this.gridHelper.visible = visible;
    this.wakeRender(30);
  }

  public setLightPreset(preset: LightPreset): void {
    if (preset === 'studio') {
      this.hemiLight.intensity = 0.95;
      this.keyLight.color.set(0xfffdf8);
      this.keyLight.intensity = 1.05;
      this.fillLight.color.set(0xcbd5e1);
      this.fillLight.intensity = 0.38;
      this.rimLight.color.set(0xc7d2fe);
      this.rimLight.intensity = 0.32;
      this.renderer.toneMappingExposure = 1.0;
    } else if (preset === 'daylight') {
      this.hemiLight.intensity = 1.0;
      this.keyLight.color.set(0xfff7ed);
      this.keyLight.intensity = 2.0;
      this.fillLight.color.set(0xbae6fd);
      this.fillLight.intensity = 0.8;
      this.rimLight.color.set(0xffffff);
      this.rimLight.intensity = 0.7;
      this.renderer.toneMappingExposure = 1.14;
    } else if (preset === 'dramatic') {
      this.hemiLight.intensity = 0.22;
      this.keyLight.color.set(0xfde68a);
      this.keyLight.intensity = 2.5;
      this.fillLight.color.set(0x4f46e5);
      this.fillLight.intensity = 0.75;
      this.rimLight.color.set(0x38bdf8);
      this.rimLight.intensity = 1.65;
      this.renderer.toneMappingExposure = 1.02;
    } else {
      this.hemiLight.intensity = 1.05;
      this.keyLight.color.set(0xffffff);
      this.keyLight.intensity = 1.15;
      this.fillLight.color.set(0xffffff);
      this.fillLight.intensity = 0.65;
      this.rimLight.color.set(0xffffff);
      this.rimLight.intensity = 0.5;
      this.renderer.toneMappingExposure = 1.04;
    }
    this.wakeRender(60);
  }

  public async captureTransparentPNG(): Promise<Blob> {
    const prevGrid = this.gridHelper.visible;
    const prevFloor = this.shadowFloor.visible;
    const prevContact = this.contactShadow.visible;
    const prevRef = this.scaleRefGroup?.visible ?? false;

    this.gridHelper.visible = false;
    this.shadowFloor.visible = false;
    this.contactShadow.visible = false;
    if (this.scaleRefGroup) this.scaleRefGroup.visible = false;

    this.renderer.setClearColor(0x000000, 0);
    this.renderer.render(this.scene, this.camera);

    const blob = await new Promise<Blob>((resolve, reject) => {
      this.renderer.domElement.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Falha ao gerar PNG transparente.'));
      }, 'image/png');
    });

    this.gridHelper.visible = prevGrid;
    this.shadowFloor.visible = prevFloor;
    this.contactShadow.visible = prevContact;
    if (this.scaleRefGroup) this.scaleRefGroup.visible = prevRef;
    this.renderer.render(this.scene, this.camera);

    return blob;
  }

  private updateContactShadowFootprint(group: THREE.Group): void {
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const sx = Math.max(0.06, size.x * 1.45);
    const sz = Math.max(0.06, size.z * 1.45);
    this.contactShadow.scale.set(sx / 0.3, sz / 0.3, 1);
    this.contactShadow.position.set(center.x, 0.0003, center.z);

    // Adjust directional shadow frustum tightly around model for crisp shadow edges
    const span = Math.max(size.x, size.y, size.z, 0.15) * 1.4;
    this.keyLight.shadow.camera.left = -span;
    this.keyLight.shadow.camera.right = span;
    this.keyLight.shadow.camera.top = span;
    this.keyLight.shadow.camera.bottom = -span;
    this.keyLight.shadow.camera.updateProjectionMatrix();
  }

  private applyWireframe(group: THREE.Group, enabled: boolean): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if ('wireframe' in m) {
            (m as THREE.MeshStandardMaterial).wireframe = enabled;
          }
        }
      }
    });
  }

  private handleResize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.wakeRender(45);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (document.hidden) return;
    if (!this.controls.autoRotate && this.activeFramesLeft <= 0) return;

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (!this.controls.autoRotate) {
      this.activeFramesLeft--;
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.contactShadowTex.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}

function createRadialShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(5, 8, 18, 0.72)');
  g.addColorStop(0.45, 'rgba(5, 8, 18, 0.34)');
  g.addColorStop(1, 'rgba(5, 8, 18, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
