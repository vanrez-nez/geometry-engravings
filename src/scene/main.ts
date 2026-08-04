import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { EngravingDocumentV1, MeshPayload } from "../model/types";

interface WorkerResponse {
  revision: number;
  payload?: MeshPayload;
  error?: string;
}

export interface PreviewStatus {
  appliedRevision: number;
  error?: string;
  revision: number;
  state: "resolving" | "ready" | "error";
  triangles: number;
  vertices: number;
}

interface ReadyWaiter {
  reject: (error: Error) => void;
  resolve: () => void;
  revision: number;
  timer: ReturnType<typeof window.setTimeout>;
}

export class EngravingPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.01, 2000);
  private readonly controls: OrbitControls;
  private readonly floor: THREE.GridHelper;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xb9925c,
    metalness: 0.04,
    roughness: 0.72,
    side: THREE.FrontSide,
    shadowSide: THREE.BackSide,
    flatShading: true,
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly wireframeMaterial = new THREE.LineBasicMaterial({
    color: 0xc99a50,
    depthTest: true,
    depthWrite: false,
  });
  private readonly worker = new Worker(
    new URL("../geometry/geometry.worker.ts", import.meta.url),
    { type: "module" },
  );
  private mesh: THREE.Mesh | null = null;
  private wireframe: THREE.LineSegments | null = null;
  private wireframeEnabled = false;
  private revision = 0;
  private latestAppliedRevision = 0;
  private updateTimer = 0;
  private geometrySignature = "";
  private documentId = "";
  private engravingDepth = 1;
  private resizeObserver: ResizeObserver;
  private animationFrame = 0;
  private fittedRadius = 1;
  private previewStatus: PreviewStatus = {
    appliedRevision: 0,
    revision: 0,
    state: "resolving",
    triangles: 0,
    vertices: 0,
  };
  private readonly readyWaiters = new Set<ReadyWaiter>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stats: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color(0x151719);

    this.camera.up.set(0, 1, 0);
    this.camera.position.set(0, 0, 17);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 0, 0);

    this.keyLight = new THREE.DirectionalLight(0xffe8c9, 3.6);
    this.keyLight.position.set(-8, -10, 18);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.normalBias = 0.05;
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

  setDocument(document: EngravingDocumentV1, engravingIndex = 0): void {
    this.documentId = String(engravingIndex);
    this.engravingDepth = Math.max(0.0001, document.preview.engravingDepth);
    this.wireframeEnabled = document.preview.wireframe;
    if (this.wireframe) this.wireframe.visible = this.wireframeEnabled;
    this.keyLight.position.set(
      document.preview.lightPosition.x,
      document.preview.lightPosition.y,
      document.preview.lightPosition.z,
    );
    this.keyLight.shadow.needsUpdate = true;

    const geometrySignature = JSON.stringify({
      width: document.width,
      height: document.height,
      levels: document.levels,
      invert: document.invert,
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
    this.previewStatus = {
      appliedRevision: this.latestAppliedRevision,
      revision,
      state: "resolving",
      triangles: this.previewStatus.triangles,
      vertices: this.previewStatus.vertices,
    };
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
    this.clearMesh();
    this.material.dispose();
    this.wireframeMaterial.dispose();
    this.renderer.dispose();
    for (const waiter of this.readyWaiters) {
      window.clearTimeout(waiter.timer);
      waiter.reject(new Error("Preview was disposed before geometry became ready."));
    }
    this.readyWaiters.clear();
  }

  resetCamera(): void {
    this.fitCamera(this.fittedRadius);
  }

  getStatus(): PreviewStatus {
    return { ...this.previewStatus };
  }

  whenReady(timeoutMs = 15_000): Promise<void> {
    const revision = this.revision;
    if (this.latestAppliedRevision >= revision) {
      if (this.previewStatus.state === "ready") return Promise.resolve();
      if (this.previewStatus.state === "error") {
        return Promise.reject(new Error(this.previewStatus.error ?? "Geometry generation failed."));
      }
    }
    return new Promise((resolve, reject) => {
      const waiter: ReadyWaiter = {
        reject,
        resolve,
        revision,
        timer: window.setTimeout(() => {
          this.readyWaiters.delete(waiter);
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for preview geometry.`));
        }, timeoutMs),
      };
      this.readyWaiters.add(waiter);
    });
  }

  async captureFitted(size: number, view: "perspective" | "front" = "perspective"): Promise<HTMLCanvasElement> {
    await this.whenReady();
    const camera = new THREE.PerspectiveCamera(this.camera.fov, 1, this.camera.near, this.camera.far);
    camera.up.copy(this.camera.up);
    camera.zoom = 1;
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = Math.max(this.fittedRadius * 4, (this.fittedRadius * 1.15) / Math.sin(halfFov));
    if (view === "front") camera.position.set(0, 0, distance);
    else camera.position.set(distance * 0.48, -distance * 0.58, distance * 0.92);
    camera.near = Math.max(0.01, distance / 200);
    camera.far = distance * 20;
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    return this.captureWithCamera(camera, size);
  }

  async captureViewport(size: number): Promise<HTMLCanvasElement> {
    await this.whenReady();
    const camera = this.camera.clone();
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    return this.captureWithCamera(camera, size);
  }

  private workerMessage(response: WorkerResponse): void {
    if (response.revision < this.revision || response.revision < this.latestAppliedRevision) return;
    this.latestAppliedRevision = response.revision;
    if (response.error || !response.payload) {
      const error = response.error ?? "Geometry generation failed.";
      this.clearMesh();
      this.stats.textContent = error;
      this.stats.classList.add("error");
      this.previewStatus = {
        appliedRevision: response.revision,
        error,
        revision: this.revision,
        state: "error",
        triangles: 0,
        vertices: 0,
      };
      this.resolveReadyWaiters(response.revision, new Error(error));
      return;
    }
    this.stats.classList.remove("error");
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(response.payload.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(response.payload.indices, 1));
    const position = geometry.getAttribute("position");
    const colors = new Float32Array(position.count * 3);
    for (let index = 0; index < position.count; index += 1) {
      const normalizedDepth = THREE.MathUtils.clamp(-position.getZ(index) / this.engravingDepth, 0, 1);
      const shade = 1 - normalizedDepth * 0.32;
      colors[index * 3] = shade;
      colors[index * 3 + 1] = shade;
      colors[index * 3 + 2] = shade;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.scale(1, -1, 1);
    reverseTriangleWinding(geometry);
    geometry.computeBoundingBox();
    const uncenteredBounds = geometry.boundingBox;
    if (uncenteredBounds) {
      const uncenteredCenter = uncenteredBounds.getCenter(new THREE.Vector3());
      geometry.translate(-uncenteredCenter.x, -uncenteredCenter.y, -uncenteredCenter.z);
    }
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
    const wireframeGeometry = new THREE.WireframeGeometry(geometry);
    if (!this.wireframe) {
      this.wireframe = new THREE.LineSegments(wireframeGeometry, this.wireframeMaterial);
      this.wireframe.renderOrder = 1;
      this.mesh.add(this.wireframe);
    } else {
      this.wireframe.geometry.dispose();
      this.wireframe.geometry = wireframeGeometry;
    }
    this.wireframe.visible = this.wireframeEnabled;
    if (this.mesh && this.mesh.userData.documentId !== this.documentId) {
      this.mesh.userData.hasFitCamera = false;
      this.mesh.userData.documentId = this.documentId;
    }
    const boundingBox = new THREE.Box3().setFromBufferAttribute(
      geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    const center = boundingBox.getCenter(new THREE.Vector3());
    const radius = Math.max(1, boundingBox.getBoundingSphere(new THREE.Sphere()).radius);
    this.fittedRadius = radius;
    this.mesh.scale.set(1, 1, 1);
    this.mesh.position.set(-center.x, -center.y, -center.z);
    this.controls.target.set(0, 0, 0);
    this.fitShadowCamera(radius);
    if (!this.mesh.userData.hasFitCamera) {
      this.fitCamera(radius);
      this.mesh.userData.hasFitCamera = true;
    }
    this.stats.textContent = `${response.payload.vertices.toLocaleString()} vertices · ${response.payload.triangles.toLocaleString()} triangles`;
    this.previewStatus = {
      appliedRevision: response.revision,
      revision: this.revision,
      state: "ready",
      triangles: response.payload.triangles,
      vertices: response.payload.vertices,
    };
    this.resolveReadyWaiters(response.revision);
  }

  private clearMesh(): void {
    if (this.wireframe) {
      this.wireframe.geometry.dispose();
      this.wireframe.removeFromParent();
      this.wireframe = null;
    }
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.removeFromParent();
      this.mesh = null;
    }
    this.fittedRadius = 1;
  }

  private captureWithCamera(camera: THREE.PerspectiveCamera, requestedSize: number): HTMLCanvasElement {
    if (!this.mesh) throw new Error("Preview mesh is not available.");
    const size = Math.max(64, Math.min(2048, Math.round(requestedSize)));
    const target = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: true,
      samples: 4,
    });
    target.texture.colorSpace = THREE.SRGBColorSpace;
    const previousTarget = this.renderer.getRenderTarget();
    const pixels = new Uint8Array(size * size * 4);
    try {
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, camera);
      this.renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      target.dispose();
    }
    const flipped = new Uint8ClampedArray(pixels.length);
    const rowSize = size * 4;
    for (let y = 0; y < size; y += 1) {
      const sourceOffset = (size - y - 1) * rowSize;
      flipped.set(pixels.subarray(sourceOffset, sourceOffset + rowSize), y * rowSize);
    }
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    canvas.getContext("2d")?.putImageData(new ImageData(flipped, size, size), 0, 0);
    return canvas;
  }

  private resolveReadyWaiters(revision: number, error?: Error): void {
    for (const waiter of this.readyWaiters) {
      if (waiter.revision > revision) continue;
      window.clearTimeout(waiter.timer);
      this.readyWaiters.delete(waiter);
      if (error) waiter.reject(error);
      else waiter.resolve();
    }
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

  private fitCamera(radius: number): void {
    const verticalHalfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * this.camera.aspect);
    const limitingHalfFov = Math.min(verticalHalfFov, horizontalHalfFov);
    const fittedDistance = (radius * 1.1) / Math.sin(limitingHalfFov);
    const distance = Math.max(radius * 4, fittedDistance);
    this.camera.position.set(0, 0, distance);
    this.camera.up.set(0, 1, 0);
    this.camera.zoom = 1;
    this.camera.near = Math.max(0.01, distance / 200);
    this.camera.far = distance * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.set(0, 0, 0);
    this.controls.update();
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

function reverseTriangleWinding(geometry: THREE.BufferGeometry): void {
  const index = geometry.getIndex();
  if (!index) return;
  for (let offset = 0; offset < index.count; offset += 3) {
    const second = index.getX(offset + 1);
    index.setX(offset + 1, index.getX(offset + 2));
    index.setX(offset + 2, second);
  }
  index.needsUpdate = true;
}
