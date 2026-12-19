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
  private hemiLight: THREE.HemisphereLight;
  private gridHelper: THREE.GridHelper;
  private shadowFloor: THREE.Mesh;

  private currentModel: THREE.Group | null = null;
  private currentDispose: (() => void) | null = null;
  private scaleRefGroup: THREE.Group | null = null;

  private wireframe = false;
  private rafId = 0;
  private resizeObserver: ResizeObserver;

  constructor(host: HTMLElement) {
    this.host = host;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.005, 50);
    this.camera.position.set(0.28, 0.24, 0.42);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxDistance = 12;
    this.controls.minDistance = 0.04;
    this.controls.target.set(0, 0.1, 0);

    // Lightweight procedural studio reflections (zero network HDRI)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;

    // Lights
    this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.75);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    this.keyLight.position.set(1.2, 1.8, 1.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.1;
    this.keyLight.shadow.camera.far = 6;
    const d = 0.9;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;

    this.fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    this.fillLight.position.set(-1.3, 0.7, -1.0);
    this.scene.add(this.hemiLight, this.keyLight, this.fillLight);

    // Real-scale floor grid: 2 m total / 20 divisions = 10 cm per square
    this.gridHelper = new THREE.GridHelper(2.0, 20, 0x6366f1, 0x262c40);
    this.gridHelper.position.y = 0;
    this.scene.add(this.gridHelper);

    this.shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShadowMaterial({ opacity: 0.3 })
    );
    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.position.y = -0.0005;
    this.shadowFloor.receiveShadow = true;
    this.scene.add(this.shadowFloor);

    this.setEcoMode(true);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(host);

    this.animate();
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
    this.applyWireframe(group, this.wireframe);
    this.scene.add(group);

    if (autoFrame) {
      this.frameModel();
    }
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
    const dist = maxDim * 2.15;
    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.55, center.y + dist * 0.35, center.z + dist * 0.95);
    this.camera.near = Math.max(0.002, maxDim * 0.01);
    this.camera.far = Math.max(20, maxDim * 50);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  public setEcoMode(eco: boolean): void {
    const cap = eco ? 1.2 : 2.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.shadowMap.enabled = !eco;
    this.handleResize();
  }

  public setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 1.8;
  }

  public setWireframe(enabled: boolean): void {
    this.wireframe = enabled;
    if (this.currentModel) {
      this.applyWireframe(this.currentModel, enabled);
    }
  }

  public setGridVisible(visible: boolean): void {
    this.gridHelper.visible = visible;
  }

  public setLightPreset(preset: LightPreset): void {
    if (preset === 'studio') {
      this.hemiLight.intensity = 0.75;
      this.keyLight.color.set(0xffffff);
      this.keyLight.intensity = 1.5;
      this.fillLight.color.set(0x93c5fd);
      this.fillLight.intensity = 0.55;
      this.renderer.toneMappingExposure = 1.05;
    } else if (preset === 'daylight') {
      this.hemiLight.intensity = 1.05;
      this.keyLight.color.set(0xfff7ed);
      this.keyLight.intensity = 1.8;
      this.fillLight.color.set(0xbae6fd);
      this.fillLight.intensity = 0.7;
      this.renderer.toneMappingExposure = 1.12;
    } else if (preset === 'dramatic') {
      this.hemiLight.intensity = 0.25;
      this.keyLight.color.set(0xfde68a);
      this.keyLight.intensity = 2.4;
      this.fillLight.color.set(0x6366f1);
      this.fillLight.intensity = 0.9;
      this.renderer.toneMappingExposure = 0.98;
    } else {
      this.hemiLight.intensity = 1.0;
      this.keyLight.color.set(0xffffff);
      this.keyLight.intensity = 1.0;
      this.fillLight.color.set(0xffffff);
      this.fillLight.intensity = 0.6;
      this.renderer.toneMappingExposure = 1.0;
    }
  }

  /**
   * Captures a transparent PNG render of only the 3D object (hiding grid & scale helper).
   */
  public async captureTransparentPNG(): Promise<Blob> {
    const prevGrid = this.gridHelper.visible;
    const prevFloor = this.shadowFloor.visible;
    const prevRef = this.scaleRefGroup?.visible ?? false;

    this.gridHelper.visible = false;
    this.shadowFloor.visible = false;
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
    if (this.scaleRefGroup) this.scaleRefGroup.visible = prevRef;
    this.renderer.render(this.scene, this.camera);

    return blob;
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
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (document.hidden) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
