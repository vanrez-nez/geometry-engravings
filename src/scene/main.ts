import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  MaterialBakeService,
  MaterialGraphRuntime,
  type MaterialGraphDocument,
} from "material-designer-runtime";
import lichenStoneDocument from "@/materials/lichen-stone.json";
import { buildHeightField, type HeightFieldPayload } from "@/height-map/height-field";
import {
  applyHeightMapMaterial,
  createHeightMaterialTextures,
  disposeHeightMaterialTextures,
  type HeightMaterialOptions,
  type HeightMaterialTextures,
} from "./height-map-material";
import { PreviewCameraFitTracker } from "./preview-camera-fit";
import { createPreviewSlabGeometry } from "./preview-slab-geometry";
import { MoistureNoiseTextureResource } from "./moisture-noise";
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
  mode: "geometry" | "heightMap";
  mapResolution?: { width: number; height: number };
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
  private readonly renderer: WebGPURenderer;
  private readonly rendererReady: Promise<void>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.01, 2000);
  private readonly controls: OrbitControls;
  private readonly floor: THREE.GridHelper;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly keyLightHelper: THREE.DirectionalLightHelper;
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
  private readonly cameraFitTracker = new PreviewCameraFitTracker();
  private readonly moistureNoise = new MoistureNoiseTextureResource();
  private engravingDepth = 1;
  private moistureLevel = 0;
  private renderMode: "geometry" | "heightMap" = "geometry";
  private materialRuntime: MaterialGraphRuntime | null = null;
  private materialRuntimePromise: Promise<MaterialGraphRuntime> | null = null;
  private runtimeRebuiltDisposer: (() => void) | null = null;
  private heightTextures: HeightMaterialTextures | null = null;
  private heightFieldSignature = "";
  private heightFieldPayload: HeightFieldPayload | null = null;
  private heightFieldPromise: Promise<HeightFieldPayload> | null = null;
  private heightMaterialOptions: HeightMaterialOptions | null = null;
  private sideMaterial: THREE.Material | null = null;
  private resizeObserver: ResizeObserver;
  private animationFrame = 0;
  private disposed = false;
  private fittedRadius = 1;
  private previewStatus: PreviewStatus = {
    appliedRevision: 0,
    revision: 0,
    state: "resolving",
    mode: "geometry",
    triangles: 0,
    vertices: 0,
  };
  private readonly readyWaiters = new Set<ReadyWaiter>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stats: HTMLElement,
  ) {
    this.renderer = new WebGPURenderer({ canvas, antialias: true });
    this.rendererReady = this.renderer.init().then(() => undefined);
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
    this.keyLightHelper = new THREE.DirectionalLightHelper(this.keyLight, 1.25, 0xffc66d);
    this.scene.add(this.keyLightHelper);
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
    void this.rendererReady.then(() => this.animate()).catch((error: unknown) => {
      this.setPreviewError(error instanceof Error ? error.message : "WebGPU initialization failed.");
    });
  }

  setDocument(document: EngravingDocumentV1, engravingIndex = 0): void {
    if (this.disposed) return;
    this.documentId = String(engravingIndex);
    const moistureChanged = this.moistureLevel !== document.moistureLevel;
    this.moistureLevel = document.moistureLevel;
    this.engravingDepth = Math.max(0.0001, document.preview.engravingDepth);
    const modeChanged = this.renderMode !== document.preview.renderMode;
    this.renderMode = document.preview.renderMode;
    if (modeChanged) this.clearMesh();
    this.wireframeEnabled = document.preview.wireframe;
    if (this.wireframe) this.wireframe.visible = this.wireframeEnabled;
    this.keyLight.position.set(
      document.preview.lightPosition.x,
      document.preview.lightPosition.y,
      document.preview.lightPosition.z,
    );
    this.keyLightHelper.update();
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
      normalStrength: document.preview.normalStrength,
      normalRadius: document.preview.normalRadius,
      aoIntensity: document.preview.aoIntensity,
      pixelCornerRadius: document.preview.pixelCornerRadius,
      slabThickness: document.preview.slabThickness,
      curveTolerance: document.preview.curveTolerance,
      renderMode: document.preview.renderMode,
      textureScale: document.preview.textureScale,
    });
    if (geometrySignature === this.geometrySignature) {
      if (moistureChanged) this.refreshMoistureMaterial();
      return;
    }
    this.geometrySignature = geometrySignature;

    window.clearTimeout(this.updateTimer);
    const revision = ++this.revision;
    this.previewStatus = {
      appliedRevision: this.latestAppliedRevision,
      revision,
      state: "resolving",
      mode: document.preview.renderMode,
      triangles: this.previewStatus.triangles,
      vertices: this.previewStatus.vertices,
    };
    this.stats.textContent = document.preview.renderMode === "heightMap"
      ? "Building height and AO maps…"
      : "Resolving contours…";
    this.floor.position.z = -document.preview.slabThickness - 0.01;
    this.updateTimer = window.setTimeout(() => {
      if (document.preview.renderMode === "heightMap") void this.buildHeightPreview(revision, document);
      else this.worker.postMessage({ revision, document });
    }, 70);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.cancelAnimationFrame(this.animationFrame);
    window.clearTimeout(this.updateTimer);
    this.worker.terminate();
    this.resizeObserver.disconnect();
    this.clearMesh();
    disposeHeightMaterialTextures(this.heightTextures);
    this.heightTextures = null;
    this.runtimeRebuiltDisposer?.();
    this.materialRuntime?.dispose();
    this.sideMaterial?.dispose();
    this.moistureNoise.dispose();
    this.keyLightHelper.dispose();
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

  private async buildHeightPreview(revision: number, document: EngravingDocumentV1): Promise<void> {
    try {
      const [runtime, payload] = await Promise.all([
        this.ensureMaterialRuntime(),
        this.resolveHeightField(document),
      ]);
      if (this.disposed || revision !== this.revision || this.renderMode !== "heightMap") return;

      const textures = createHeightMaterialTextures(payload);
      const surfaceWidth = document.width * document.preview.repeatX;
      const surfaceHeight = document.height * document.preview.repeatY;
      const options: HeightMaterialOptions = {
        aoIntensity: document.preview.aoIntensity,
        engravingAspect: document.width / document.height,
        moistureLevel: this.moistureLevel,
        normalStrength: document.preview.normalStrength,
        repeatX: document.preview.repeatX,
        repeatY: document.preview.repeatY,
        textureScale: document.preview.textureScale,
      };
      const frontMaterial = applyHeightMapMaterial(
        runtime,
        textures,
        options,
        this.moistureNoise.get(),
      );
      const sideMaterial = runtime.getMeshMaterial();
      this.sideMaterial?.dispose();
      this.sideMaterial = sideMaterial;
      disposeHeightMaterialTextures(this.heightTextures);
      this.heightTextures = textures;
      this.heightMaterialOptions = options;

      const geometry = createPreviewSlabGeometry(
        surfaceWidth,
        surfaceHeight,
        document.preview.slabThickness,
      );
      const uvAttribute = geometry.getAttribute("uv");
      if (uvAttribute) geometry.setAttribute("uv1", uvAttribute.clone());
      const vertexAo = new Float32Array(geometry.getAttribute("position").count);
      vertexAo.fill(1);
      geometry.setAttribute("vertexAo", new THREE.BufferAttribute(vertexAo, 1));
      const fitCamera = this.cameraFitTracker.shouldFit(this.documentId);
      this.clearMesh();
      this.mesh = new THREE.Mesh(geometry, [frontMaterial, sideMaterial]);
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      this.mesh.userData.documentId = this.documentId;
      this.scene.add(this.mesh);
      this.fitMesh(geometry, fitCamera);

      this.latestAppliedRevision = revision;
      this.stats.classList.remove("error");
      this.stats.textContent = `${payload.width} × ${payload.heightPx} height · normal + AO + moisture`;
      this.previewStatus = {
        appliedRevision: revision,
        revision: this.revision,
        state: "ready",
        mode: "heightMap",
        mapResolution: { width: payload.width, height: payload.heightPx },
        triangles: geometry.getIndex()?.count
          ? geometry.getIndex()!.count / 3
          : geometry.getAttribute("position").count / 3,
        vertices: geometry.getAttribute("position").count,
      };
      this.resolveReadyWaiters(revision);
    } catch (error) {
      if (this.disposed || revision !== this.revision) return;
      this.setPreviewError(error instanceof Error ? error.message : "Height-map preview failed.", revision);
    }
  }

  private async ensureMaterialRuntime(): Promise<MaterialGraphRuntime> {
    await this.rendererReady;
    if (this.materialRuntime) return this.materialRuntime;
    if (this.materialRuntimePromise) return this.materialRuntimePromise;
    this.materialRuntimePromise = this.createMaterialRuntime();
    try {
      return await this.materialRuntimePromise;
    } finally {
      this.materialRuntimePromise = null;
    }
  }

  private async createMaterialRuntime(): Promise<MaterialGraphRuntime> {
    // A bake service owns renderer/device-specific render targets. Keep it scoped to this
    // preview so React remounts and Vite HMR can never attach one service to two GPU devices.
    const runtime = new MaterialGraphRuntime({
      bakeService: new MaterialBakeService(),
      source: "geometry-engravings-preview",
    })
      .setRenderer(this.renderer)
      .fromDocument(structuredClone(lichenStoneDocument) as MaterialGraphDocument);
    try {
      await runtime.refresh();
    } catch (error) {
      runtime.dispose();
      throw error;
    }
    if (this.disposed) {
      runtime.dispose();
      throw new Error("Preview was disposed during material initialization.");
    }
    this.materialRuntime = runtime;
    this.runtimeRebuiltDisposer = runtime.surface.onRebuilt(() => {
      if (this.renderMode !== "heightMap" || !this.heightTextures || !this.heightMaterialOptions || !this.mesh) return;
      const frontMaterial = applyHeightMapMaterial(
        runtime,
        this.heightTextures,
        this.heightMaterialOptions,
        this.moistureNoise.get(),
      );
      if (Array.isArray(this.mesh.material)) this.mesh.material[0] = frontMaterial;
      else this.mesh.material = frontMaterial;
    });
    return runtime;
  }

  private refreshMoistureMaterial(): void {
    if (this.renderMode !== "heightMap" || !this.heightMaterialOptions) return;
    this.heightMaterialOptions = {
      ...this.heightMaterialOptions,
      moistureLevel: this.moistureLevel,
    };
    if (!this.materialRuntime || !this.heightTextures || !this.mesh) return;
    const frontMaterial = applyHeightMapMaterial(
      this.materialRuntime,
      this.heightTextures,
      this.heightMaterialOptions,
      this.moistureNoise.get(),
    );
    if (Array.isArray(this.mesh.material)) this.mesh.material[0] = frontMaterial;
    else this.mesh.material = frontMaterial;
  }

  private resolveHeightField(document: EngravingDocumentV1): Promise<HeightFieldPayload> {
    const signature = JSON.stringify({
      width: document.width,
      height: document.height,
      levels: document.levels,
      invert: document.invert,
      wrapX: document.wrapX,
      wrapY: document.wrapY,
      shapes: document.shapes,
      curveTolerance: document.preview.curveTolerance,
      normalRadius: document.preview.normalRadius,
      pixelCornerRadius: document.preview.pixelCornerRadius,
    });
    if (signature === this.heightFieldSignature) {
      if (this.heightFieldPayload) return Promise.resolve(this.heightFieldPayload);
      if (this.heightFieldPromise) return this.heightFieldPromise;
    }
    this.heightFieldSignature = signature;
    this.heightFieldPayload = null;
    const promise = buildHeightField(document).then((payload) => {
      if (this.heightFieldSignature === signature) this.heightFieldPayload = payload;
      return payload;
    });
    this.heightFieldPromise = promise;
    void promise.then(
      () => { if (this.heightFieldPromise === promise) this.heightFieldPromise = null; },
      () => { if (this.heightFieldPromise === promise) this.heightFieldPromise = null; },
    );
    return promise;
  }

  private setPreviewError(message: string, revision = this.revision): void {
    this.clearMesh();
    this.stats.textContent = message;
    this.stats.classList.add("error");
    this.latestAppliedRevision = revision;
    this.previewStatus = {
      appliedRevision: revision,
      error: message,
      revision: this.revision,
      state: "error",
      mode: this.renderMode,
      triangles: 0,
      vertices: 0,
    };
    this.resolveReadyWaiters(revision, new Error(message));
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
        mode: "geometry",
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
      this.mesh.material = this.material;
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
    this.mesh.userData.documentId = this.documentId;
    this.fitMesh(geometry, this.cameraFitTracker.shouldFit(this.documentId));
    this.stats.textContent = `${response.payload.vertices.toLocaleString()} vertices · ${response.payload.triangles.toLocaleString()} triangles`;
    this.previewStatus = {
      appliedRevision: response.revision,
      revision: this.revision,
      state: "ready",
      mode: "geometry",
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

  private fitMesh(geometry: THREE.BufferGeometry, fitCamera: boolean): void {
    if (!this.mesh) return;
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
    if (fitCamera) this.fitCamera(radius);
  }

  private async captureWithCamera(camera: THREE.PerspectiveCamera, requestedSize: number): Promise<HTMLCanvasElement> {
    if (!this.mesh) throw new Error("Preview mesh is not available.");
    await this.rendererReady;
    const size = Math.max(64, Math.min(2048, Math.round(requestedSize)));
    const target = new THREE.RenderTarget(size, size, {
      depthBuffer: true,
      samples: 4,
    });
    target.texture.colorSpace = THREE.SRGBColorSpace;
    const previousTarget = this.renderer.getRenderTarget();
    let pixels: THREE.TypedArray;
    try {
      this.renderer.setRenderTarget(target);
      await this.renderer.renderAsync(this.scene, camera);
      pixels = await this.renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      target.dispose();
    }
    const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    const flipped = new Uint8ClampedArray(bytes.length);
    const rowSize = size * 4;
    for (let y = 0; y < size; y += 1) {
      const sourceOffset = (size - y - 1) * rowSize;
      flipped.set(bytes.subarray(sourceOffset, sourceOffset + rowSize), y * rowSize);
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
    this.cameraFitTracker.markFitted(this.documentId);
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
    if (!this.materialRuntime?.busy) this.renderer.render(this.scene, this.camera);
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
