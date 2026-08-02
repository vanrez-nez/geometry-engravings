import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { EngravingDocumentV1, MeshPayload } from "../model/types";

interface WorkerResponse {
  revision: number;
  payload?: MeshPayload;
  error?: string;
}

export class EngravingPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.01, 2000);
  private readonly controls: OrbitControls;
  private readonly floor: THREE.GridHelper;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xb9925c,
    metalness: 0.04,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  private readonly worker = new Worker(
    new URL("../geometry/geometry.worker.ts", import.meta.url),
    { type: "module" },
  );
  private mesh: THREE.Mesh | null = null;
  private revision = 0;
  private latestAppliedRevision = 0;
  private updateTimer = 0;
  private geometrySignature = "";
  private documentId = "";
  private resizeObserver: ResizeObserver;
  private animationFrame = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stats: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0x151719);

    this.camera.up.set(0, 0, 1);
    this.camera.position.set(17, -20, 17);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 0, 0);

    this.keyLight = new THREE.DirectionalLight(0xffe8c9, 3.6);
    this.keyLight.position.set(-8, -10, 18);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0001;
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.radius = 2;
    this.scene.add(this.keyLight);
    const fill = new THREE.DirectionalLight(0xbad7ff, 1.3);
    fill.position.set(12, 8, 9);
    this.scene.add(fill);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x252d35, 1.1));

    this.floor = new THREE.GridHelper(100, 100, 0x394047, 0x252a2e);
    this.floor.rotation.x = Math.PI / 2;
    this.floor.position.z = -0.51;
    this.scene.add(this.floor);

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.workerMessage(event.data);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.animate();
  }

  setDocument(document: EngravingDocumentV1): void {
    this.documentId = document.id;
    if (this.material.wireframe !== document.preview.wireframe) {
      this.material.wireframe = document.preview.wireframe;
      this.material.needsUpdate = true;
    }
    this.keyLight.position.set(
      document.preview.lightPosition.x,
      document.preview.lightPosition.y,
      document.preview.lightPosition.z,
    );
    this.keyLight.shadow.needsUpdate = true;

    const geometrySignature = JSON.stringify({
      id: document.id,
      width: document.width,
      height: document.height,
      levels: document.levels,
      wrapX: document.wrapX,
      wrapY: document.wrapY,
      shapes: document.shapes,
      repeatX: document.preview.repeatX,
      repeatY: document.preview.repeatY,
      engravingDepth: document.preview.engravingDepth,
      slabThickness: document.preview.slabThickness,
      curveTolerance: document.preview.curveTolerance,
    });
    if (geometrySignature === this.geometrySignature) return;
    this.geometrySignature = geometrySignature;

    window.clearTimeout(this.updateTimer);
    const revision = ++this.revision;
    this.stats.textContent = "Resolving contours…";
    this.floor.position.z = -document.preview.slabThickness - 0.01;
    this.updateTimer = window.setTimeout(() => {
      this.worker.postMessage({ revision, document });
    }, 70);
  }

  dispose(): void {
    window.cancelAnimationFrame(this.animationFrame);
    window.clearTimeout(this.updateTimer);
    this.worker.terminate();
    this.resizeObserver.disconnect();
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
  }

  private workerMessage(response: WorkerResponse): void {
    if (response.revision < this.revision || response.revision < this.latestAppliedRevision) return;
    this.latestAppliedRevision = response.revision;
    if (response.error || !response.payload) {
      this.stats.textContent = response.error ?? "Geometry generation failed.";
      this.stats.classList.add("error");
      return;
    }
    this.stats.classList.remove("error");
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(response.payload.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(response.payload.indices, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    if (!this.mesh) {
      this.mesh = new THREE.Mesh(geometry, this.material);
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      this.scene.add(this.mesh);
    } else {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
    }
    if (this.mesh && this.mesh.userData.documentId !== this.documentId) {
      this.mesh.userData.hasFitCamera = false;
      this.mesh.userData.documentId = this.documentId;
    }
    const boundingBox = new THREE.Box3().setFromBufferAttribute(
      geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    const center = boundingBox.getCenter(new THREE.Vector3());
    const radius = Math.max(1, boundingBox.getBoundingSphere(new THREE.Sphere()).radius);
    this.mesh.position.set(-center.x, -center.y, -center.z);
    this.controls.target.set(0, 0, 0);
    this.fitShadowCamera(radius);
    if (!this.mesh.userData.hasFitCamera) {
      const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.1;
      this.camera.position.set(distance * 0.68, -distance * 0.78, distance * 0.58);
      this.camera.near = Math.max(0.01, distance / 200);
      this.camera.far = distance * 20;
      this.camera.updateProjectionMatrix();
      this.mesh.userData.hasFitCamera = true;
    }
    this.stats.textContent = `${response.payload.vertices.toLocaleString()} vertices · ${response.payload.triangles.toLocaleString()} triangles`;
  }

  private fitShadowCamera(radius: number): void {
    const shadowCamera = this.keyLight.shadow.camera;
    const extent = radius * 1.12;
    shadowCamera.left = -extent;
    shadowCamera.right = extent;
    shadowCamera.top = extent;
    shadowCamera.bottom = -extent;
    shadowCamera.near = Math.max(0.01, radius * 0.02);
    shadowCamera.far = radius * 8;
    shadowCamera.updateProjectionMatrix();

    this.keyLight.shadow.normalBias = Math.max(0.002, radius * 0.0015);
    this.keyLight.shadow.needsUpdate = true;
  }

  private resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private animate = (): void => {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.animationFrame = requestAnimationFrame(this.animate);
  };
}
