import type {
  BezierNode,
  CompactEngravingDocumentV4,
  CompactEngravingV4,
  ClosedContour,
  Engraving,
  EngravingDocumentV1,
  EngravingDocumentV4,
  EngravingShape,
  Matrix2D,
  Point,
  SceneSettings,
} from "./types";

export const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];
const GRID_EPSILON = 1e-6;
export const STORAGE_KEY = "geometry-engravings:project:v2";
export const LEGACY_STORAGE_KEY = "geometry-engravings:document:v1";
export const DOCUMENT_LIBRARY_STORAGE_KEY = "geometry-engravings-document-library";

type LegacyShape = EngravingShape & { id: string };
type LegacyEngraving = Omit<EngravingDocumentV1, "shapes"> & {
  version: 1;
  id: string;
  shapes: LegacyShape[];
};
type LegacyProjectV2 = {
  version: 2;
  activeEngravingId: string;
  engravings: LegacyEngraving[];
};
type LegacyDocumentV3 = {
  version: 3;
  metadata: { title: string };
  activeEngravingId: string;
  engravings: LegacyEngraving[];
};

export function createDocument(name = "Engraving 1"): EngravingDocumentV1 {
  return resolveEngraving(createEngraving(name), createSceneSettings());
}

export function createSceneSettings(): SceneSettings {
  return {
    renderMode: "geometry",
    textureScale: 1,
    normalStrength: 1,
    normalRadius: 1,
    aoIntensity: 1,
    engravingDepth: 0.25,
    slabThickness: 2,
    curveTolerance: 0.05,
    wireframe: false,
    lightPosition: {
      x: -8,
      y: -10,
      z: 18,
    },
  };
}

export function createEngraving(name = "Engraving 1"): Engraving {
  return {
    name,
    width: 16,
    height: 16,
    levels: 2,
    activeLevel: 1,
    showGrid: true,
    invert: false,
    wrapX: true,
    wrapY: true,
    repeatX: 3,
    repeatY: 3,
    pixelCornerRadius: 0,
    moistureLevel: 0,
    shapes: [],
  };
}

export function resolveEngraving(
  engraving: Engraving,
  scene: SceneSettings,
): EngravingDocumentV1 {
  return {
    ...engraving,
    preview: {
      ...scene,
      lightPosition: { ...scene.lightPosition },
      repeatX: engraving.repeatX,
      repeatY: engraving.repeatY,
      pixelCornerRadius: engraving.pixelCornerRadius,
    },
  };
}

export function activeResolvedEngraving(document: EngravingDocumentV4): EngravingDocumentV1 {
  return resolveEngraving(activeEngraving(document), document.scene);
}

export function createEngravingDocument(title = "Untitled"): EngravingDocumentV4 {
  return {
    version: 4,
    metadata: { title },
    scene: createSceneSettings(),
    activeEngravingIndex: 0,
    engravings: [createEngraving()],
  };
}

export function cloneEngravingDocument(document: EngravingDocumentV4): EngravingDocumentV4 {
  return structuredClone(document);
}

export function activeEngraving(document: EngravingDocumentV4): Engraving {
  return document.engravings[document.activeEngravingIndex] ?? document.engravings[0]!;
}

export function clampEngravingDocument(document: EngravingDocumentV4): EngravingDocumentV4 {
  const looseDocument = document as unknown as Record<string, unknown>;
  delete looseDocument.id;
  delete looseDocument.activeEngravingId;
  document.version = 4;
  document.metadata = {
    title: typeof document.metadata?.title === "string" && document.metadata.title.trim()
      ? document.metadata.title.trim().slice(0, 50)
      : "Untitled",
  };
  const rawEngravings = Array.isArray(document.engravings) ? document.engravings : [];
  const requestedIndex = clampInteger(document.activeEngravingIndex, 0, Math.max(0, rawEngravings.length - 1));
  const legacyEntry = (rawEngravings[requestedIndex] ?? rawEngravings[0]) as unknown as { preview?: unknown } | undefined;
  const legacyPreview = legacyEntry?.preview;
  const rawScene = (document.scene ?? legacyPreview ?? createSceneSettings()) as SceneSettings;
  const legacyPixelCornerRadius = readLegacyPixelCornerRadius(rawScene);
  document.scene = clampSceneSettings(rawScene);
  document.engravings = rawEngravings
    ? rawEngravings.map((engraving) => {
      const stored = engraving as Engraving & { preview?: Record<string, unknown> };
      const ownedRadius = Number.isFinite(stored.pixelCornerRadius)
        || Number.isFinite(stored.preview?.pixelCornerRadius)
        || Number.isFinite(stored.preview?.cornerRadius);
      return clampEngraving(ownedRadius || legacyPixelCornerRadius === undefined
        ? engraving
        : { ...engraving, pixelCornerRadius: legacyPixelCornerRadius });
    })
    : [];
  if (document.engravings.length === 0) document.engravings.push(createEngraving());
  document.activeEngravingIndex = clampInteger(
    document.activeEngravingIndex,
    0,
    document.engravings.length - 1,
  );
  return document;
}

export function cloneDocument(document: EngravingDocumentV1): EngravingDocumentV1 {
  return structuredClone(document);
}

export function createStableId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random()}`;
}

export function clampDocument(document: EngravingDocumentV1): EngravingDocumentV1 {
  const preview = document.preview ?? createDocument(document.name).preview;
  const engraving = clampEngraving({
    ...document,
    repeatX: preview.repeatX,
    repeatY: preview.repeatY,
  });
  return Object.assign(document, resolveEngraving(engraving, clampSceneSettings(preview)));
}

export function clampEngraving(engraving: Engraving): Engraving {
  const document = engraving as Engraving & { preview?: Partial<EngravingDocumentV1["preview"]> };
  const looseDocument = document as unknown as Record<string, unknown>;
  delete looseDocument.id;
  delete looseDocument.version;
  const defaults = createEngraving(document.name);
  document.name = typeof document.name === "string" && document.name.trim()
    ? document.name.trim().slice(0, 80)
    : "Untitled engraving";
  document.width = clampInteger(document.width, 1, 256);
  document.height = clampInteger(document.height, 1, 256);
  document.levels = clampInteger(document.levels, 2, 32);
  document.activeLevel = clampInteger(document.activeLevel ?? 1, 1, document.levels - 1);
  document.showGrid = document.showGrid !== false;
  document.invert = document.invert === true;
  document.shapes = Array.isArray(document.shapes) ? document.shapes : [];
  document.wrapX = document.wrapX !== false;
  document.wrapY = document.wrapY !== false;
  document.repeatX = clampInteger(document.preview?.repeatX ?? document.repeatX ?? defaults.repeatX, 1, 8);
  document.repeatY = clampInteger(document.preview?.repeatY ?? document.repeatY ?? defaults.repeatY, 1, 8);
  document.pixelCornerRadius = clampNumber(
    readLegacyPixelCornerRadius(document.preview) ?? document.pixelCornerRadius ?? defaults.pixelCornerRadius,
    0,
    0.5,
  );
  document.moistureLevel = clampNumber(document.moistureLevel ?? defaults.moistureLevel, 0, 1);
  delete looseDocument.preview;
  for (const shape of document.shapes) {
    delete (shape as unknown as Record<string, unknown>).id;
    snapShapeToGrid(shape);
    shape.level = clampInteger(shape.level, 1, document.levels - 1);
  }
  return document;
}

export function clampSceneSettings(input: SceneSettings): SceneSettings {
  const defaults = createSceneSettings();
  const legacy = (input ?? {}) as Partial<SceneSettings> & Record<string, unknown>;
  const scene = {
    ...defaults,
    ...legacy,
    lightPosition: { ...defaults.lightPosition, ...(legacy.lightPosition ?? {}) },
  } as SceneSettings;
  scene.renderMode = scene.renderMode === "heightMap" ? "heightMap" : "geometry";
  scene.textureScale = clampNumber(scene.textureScale, 0.25, 16);
  scene.normalStrength = clampNumber(scene.normalStrength, 0, 8);
  scene.normalRadius = clampInteger(scene.normalRadius, 1, 16);
  scene.aoIntensity = clampNumber(scene.aoIntensity, 0, 4);
  scene.engravingDepth = clampNumber(scene.engravingDepth, 0.001, 100);
  scene.slabThickness = Math.max(
    clampNumber(scene.slabThickness, 0.01, 200),
    scene.engravingDepth + 0.01,
  );
  scene.curveTolerance = clampNumber(scene.curveTolerance, 0.005, 1);
  scene.wireframe = scene.wireframe === true;
  const lightPosition = scene.lightPosition ?? defaults.lightPosition;
  scene.lightPosition = {
    x: clampNumber(lightPosition.x, -100, 100),
    y: clampNumber(lightPosition.y, -100, 100),
    z: clampNumber(lightPosition.z, -100, 100),
  };
  if (Math.hypot(
    scene.lightPosition.x,
    scene.lightPosition.y,
    scene.lightPosition.z,
  ) < 0.01) {
    scene.lightPosition.z = 0.01;
  }
  const allowed = new Set([
    "renderMode", "textureScale", "normalStrength", "normalRadius", "aoIntensity",
    "engravingDepth", "slabThickness", "curveTolerance",
    "wireframe", "lightPosition",
  ]);
  for (const key of Object.keys(scene)) {
    if (!allowed.has(key)) delete (scene as unknown as Record<string, unknown>)[key];
  }
  return scene;
}

function readLegacyPixelCornerRadius(value: unknown): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  const legacy = value as Record<string, unknown>;
  if (typeof legacy.pixelCornerRadius === "number" && Number.isFinite(legacy.pixelCornerRadius)) {
    return legacy.pixelCornerRadius;
  }
  if (typeof legacy.cornerRadius === "number" && Number.isFinite(legacy.cornerRadius)) {
    return legacy.cornerRadius;
  }
  return undefined;
}

function stripLegacyEngraving(engraving: LegacyEngraving): Engraving {
  const { id: _id, version: _version, shapes, ...rest } = engraving;
  return clampEngraving({
    ...rest,
    shapes: shapes.map((shape) => {
      const { id: _shapeId, ...next } = shape;
      return next;
    }),
  } as unknown as Engraving);
}

export function remapLevels(
  document: Engraving,
  nextLevels: number,
): void {
  const oldMax = Math.max(1, document.levels - 1);
  const newLevels = clampInteger(nextLevels, 2, 32);
  const newMax = newLevels - 1;
  for (const shape of document.shapes) {
    shape.level = Math.max(1, Math.round((shape.level / oldMax) * newMax));
  }
  document.activeLevel = Math.max(
    1,
    Math.round(((document.activeLevel ?? 1) / oldMax) * newMax),
  );
  document.levels = newLevels;
}

export function normalizedDepth(level: number, levels: number, invert = false): number {
  const normalized = clampNumber(level / Math.max(1, levels - 1), 0, 1);
  return invert ? 1 - normalized : normalized;
}

export function depthGray(level: number, levels: number, invert = false): number {
  return Math.round(255 * (1 - normalizedDepth(level, levels, invert)));
}

export function depthColor(level: number, levels: number, invert = false): string {
  const gray = depthGray(level, levels, invert).toString(16).padStart(2, "0");
  return `#${gray}${gray}${gray}`;
}

export function applyMatrix(point: Point, matrix: Matrix2D): Point {
  const [a, b, c, d, e, f] = matrix;
  return [
    point[0] * a + point[1] * c + e,
    point[0] * b + point[1] * d + f,
  ];
}

export function multiplyMatrices(a: Matrix2D, b: Matrix2D): Matrix2D {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function translationMatrix(x: number, y: number): Matrix2D {
  return [1, 0, 0, 1, x, y];
}

export function rotationMatrix(radians: number, cx: number, cy: number): Matrix2D {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return multiplyMatrices(
    translationMatrix(cx, cy),
    multiplyMatrices(
      [cosine, sine, -sine, cosine, 0, 0],
      translationMatrix(-cx, -cy),
    ),
  );
}

export function scalingMatrix(
  scaleX: number,
  scaleY: number,
  anchorX: number,
  anchorY: number,
): Matrix2D {
  return multiplyMatrices(
    translationMatrix(anchorX, anchorY),
    multiplyMatrices(
      [scaleX, 0, 0, scaleY, 0, 0],
      translationMatrix(-anchorX, -anchorY),
    ),
  );
}

export function translateShape(shape: EngravingShape, dx: number, dy: number): void {
  shape.transform = multiplyMatrices(translationMatrix(dx, dy), shape.transform);
}

export function shapeUsesSnappedUnits(shape: EngravingShape): boolean {
  return shapeGridPoints(shape).every((point) => {
    const [x, y] = applyMatrix(point, shape.transform);
    return Math.abs(x - Math.round(x)) <= GRID_EPSILON
      && Math.abs(y - Math.round(y)) <= GRID_EPSILON;
  });
}

export function snapShapeToGrid(shape: EngravingShape): void {
  if (shape.type === "rectangle" && (shape.width <= 0 || shape.height <= 0)) return;
  if (shape.type === "ellipse" && (shape.rx <= 0 || shape.ry <= 0)) return;
  const originalMatrix = shape.transform;
  if (shape.type === "polygon") {
    shape.points = shape.points.map((point) => snapWorldPoint(point, originalMatrix));
    shape.holes = shape.holes.map((contour) => snapContourToWorld(contour, originalMatrix));
    shape.transform = IDENTITY_MATRIX;
    return;
  }
  if (shape.type === "path") {
    shape.contour = snapContourToWorld(shape.contour, originalMatrix);
    shape.holes = shape.holes.map((contour) => snapContourToWorld(contour, originalMatrix));
    shape.transform = IDENTITY_MATRIX;
    return;
  }

  const oldBounds = shape.type === "rectangle"
    ? { left: shape.x, top: shape.y, right: shape.x + shape.width, bottom: shape.y + shape.height }
    : { left: shape.cx - shape.rx, top: shape.cy - shape.ry, right: shape.cx + shape.rx, bottom: shape.cy + shape.ry };
  const oldOrigin: Point = [oldBounds.left, oldBounds.top];
  const oldRight: Point = [oldBounds.right, oldBounds.top];
  const oldBottom: Point = [oldBounds.left, oldBounds.bottom];
  const worldOrigin = snapWorldPoint(oldOrigin, originalMatrix);
  const worldRight = distinctSnappedEdge(worldOrigin, applyMatrix(oldRight, originalMatrix), "x");
  let worldBottom = distinctSnappedEdge(worldOrigin, applyMatrix(oldBottom, originalMatrix), "y");
  if (Math.abs(edgeCross(worldOrigin, worldRight, worldBottom)) <= GRID_EPSILON) {
    worldBottom = [worldOrigin[0], worldOrigin[1] + 1];
  }
  const snappedHoles = shape.holes.map((contour) => snapContourToWorld(contour, originalMatrix));

  let left = Math.round(oldBounds.left);
  let right = Math.round(oldBounds.right);
  let top = Math.round(oldBounds.top);
  let bottom = Math.round(oldBounds.bottom);
  if (right <= left) right = left + 1;
  if (bottom <= top) bottom = top + 1;
  const width = right - left;
  const height = bottom - top;
  const a = (worldRight[0] - worldOrigin[0]) / width;
  const b = (worldRight[1] - worldOrigin[1]) / width;
  const c = (worldBottom[0] - worldOrigin[0]) / height;
  const d = (worldBottom[1] - worldOrigin[1]) / height;
  const matrix: Matrix2D = [
    a,
    b,
    c,
    d,
    worldOrigin[0] - left * a - top * c,
    worldOrigin[1] - left * b - top * d,
  ];

  if (shape.type === "rectangle") {
    shape.x = left;
    shape.y = top;
    shape.width = width;
    shape.height = height;
  } else {
    shape.cx = (left + right) / 2;
    shape.cy = (top + bottom) / 2;
    shape.rx = width / 2;
    shape.ry = height / 2;
  }
  shape.transform = matrix;
  const inverse = inverseMatrix(matrix);
  shape.holes = snappedHoles.map((contour) => transformContour(contour, inverse));
}

function shapeGridPoints(shape: EngravingShape): Point[] {
  const holes = shape.holes.flatMap(contourPoints);
  if (shape.type === "rectangle") {
    return [
      [shape.x, shape.y],
      [shape.x + shape.width, shape.y],
      [shape.x + shape.width, shape.y + shape.height],
      [shape.x, shape.y + shape.height],
      ...holes,
    ];
  }
  if (shape.type === "ellipse") {
    const left = shape.cx - shape.rx;
    const right = shape.cx + shape.rx;
    const top = shape.cy - shape.ry;
    const bottom = shape.cy + shape.ry;
    return [[left, top], [right, top], [right, bottom], [left, bottom], ...holes];
  }
  if (shape.type === "polygon") return [...shape.points, ...holes];
  return [...contourPoints(shape.contour), ...holes];
}

function contourPoints(contour: ClosedContour): Point[] {
  return contour.nodes.flatMap((node) => [node.point, node.in, node.out]);
}

function snapWorldPoint(point: Point, matrix: Matrix2D): Point {
  const [x, y] = applyMatrix(point, matrix);
  return [Math.round(x), Math.round(y)];
}

function snapContourToWorld(contour: ClosedContour, matrix: Matrix2D): ClosedContour {
  return {
    nodes: contour.nodes.map((node) => ({
      point: snapWorldPoint(node.point, matrix),
      in: snapWorldPoint(node.in, matrix),
      out: snapWorldPoint(node.out, matrix),
    })),
  };
}

function transformContour(contour: ClosedContour, matrix: Matrix2D): ClosedContour {
  return {
    nodes: contour.nodes.map((node) => ({
      point: applyMatrix(node.point, matrix),
      in: applyMatrix(node.in, matrix),
      out: applyMatrix(node.out, matrix),
    })),
  };
}

function distinctSnappedEdge(origin: Point, endpoint: Point, fallbackAxis: "x" | "y"): Point {
  const snapped: Point = [Math.round(endpoint[0]), Math.round(endpoint[1])];
  if (snapped[0] !== origin[0] || snapped[1] !== origin[1]) return snapped;
  const dx = endpoint[0] - origin[0];
  const dy = endpoint[1] - origin[1];
  if (Math.abs(dx) > Math.abs(dy)) return [origin[0] + (dx < 0 ? -1 : 1), origin[1]];
  if (Math.abs(dy) > GRID_EPSILON) return [origin[0], origin[1] + (dy < 0 ? -1 : 1)];
  return fallbackAxis === "x" ? [origin[0] + 1, origin[1]] : [origin[0], origin[1] + 1];
}

function edgeCross(origin: Point, right: Point, bottom: Point): number {
  return (right[0] - origin[0]) * (bottom[1] - origin[1])
    - (right[1] - origin[1]) * (bottom[0] - origin[0]);
}

function inverseMatrix(matrix: Matrix2D): Matrix2D {
  const [a, b, c, d, e, f] = matrix;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) <= GRID_EPSILON) return IDENTITY_MATRIX;
  return [
    d / determinant,
    -b / determinant,
    -c / determinant,
    a / determinant,
    (c * f - d * e) / determinant,
    (b * e - a * f) / determinant,
  ];
}

export function makeContour(points: Point[]): ClosedContour {
  return {
    nodes: points.map((point): BezierNode => ({
      point,
      in: point,
      out: point,
    })),
  };
}

export function isDocument(value: unknown): value is LegacyEngraving {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LegacyEngraving>;
  return candidate.version === 1
    && typeof candidate.id === "string"
    && typeof candidate.name === "string"
    && Number.isFinite(candidate.width)
    && Number.isFinite(candidate.height)
    && Number.isFinite(candidate.levels)
    && Array.isArray(candidate.shapes)
    && candidate.shapes.every(isShape)
    && !!candidate.preview
    && typeof candidate.preview === "object"
    && Number.isFinite(candidate.preview.repeatX)
    && Number.isFinite(candidate.preview.repeatY)
    && Number.isFinite(candidate.preview.engravingDepth)
    && Number.isFinite(candidate.preview.slabThickness)
    && Number.isFinite(candidate.preview.curveTolerance);
}

export function parseDocument(json: string): EngravingDocumentV1 {
  return activeResolvedEngraving(parseEngravingDocument(json));
}

export function isProject(value: unknown): value is LegacyProjectV2 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LegacyProjectV2>;
  return candidate.version === 2
    && typeof candidate.activeEngravingId === "string"
    && Array.isArray(candidate.engravings)
    && candidate.engravings.every(isDocument);
}

export function parseEngravingDocument(json: string): EngravingDocumentV4 {
  return migrateEngravingDocument(JSON.parse(json) as unknown);
}

export function migrateEngravingDocument(value: unknown, fallbackTitle = "Untitled"): EngravingDocumentV4 {
  if (isCompactEngravingDocumentV4(value)) return decodeCompactDocument(value, fallbackTitle);
  if (isEngravingDocumentV4(value)) return clampEngravingDocument(cloneEngravingDocument(value));
  if (isLegacyDocumentV3(value)) {
    const activeIndex = value.engravings.findIndex((engraving) => engraving.id === value.activeEngravingId);
    return clampEngravingDocument({
      version: 4,
      metadata: { title: value.metadata.title },
      scene: clampSceneSettings(value.engravings[activeIndex < 0 ? 0 : activeIndex]?.preview ?? createSceneSettings()),
      activeEngravingIndex: activeIndex < 0 ? 0 : activeIndex,
      engravings: value.engravings.map(stripLegacyEngraving),
    });
  }
  if (isProject(value)) {
    const activeIndex = value.engravings.findIndex((engraving) => engraving.id === value.activeEngravingId);
    return clampEngravingDocument({
      version: 4,
      metadata: { title: fallbackTitle },
      scene: clampSceneSettings(value.engravings[activeIndex < 0 ? 0 : activeIndex]?.preview ?? createSceneSettings()),
      activeEngravingIndex: activeIndex < 0 ? 0 : activeIndex,
      engravings: value.engravings.map(stripLegacyEngraving),
    });
  }
  if (isDocument(value)) {
    return clampEngravingDocument({
      version: 4,
      metadata: { title: fallbackTitle },
      scene: clampSceneSettings(value.preview),
      activeEngravingIndex: 0,
      engravings: [stripLegacyEngraving(value)],
    });
  }
  if (isRuntimeEngraving(value)) {
    return clampEngravingDocument({
      version: 4,
      metadata: { title: fallbackTitle },
      scene: clampSceneSettings(value.preview),
      activeEngravingIndex: 0,
      engravings: [clampEngraving(structuredClone(value) as unknown as Engraving)],
    });
  }
  throw new Error("This file is not a Geometry Engravings document.");
}

export function isEngravingDocumentV4(value: unknown): value is EngravingDocumentV4 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EngravingDocumentV4>;
  return candidate.version === 4
    && !!candidate.metadata
    && typeof candidate.metadata.title === "string"
    && Number.isInteger(candidate.activeEngravingIndex)
    && Array.isArray(candidate.engravings)
    && candidate.engravings.every((engraving) => isStoredEngraving(engraving) || isRuntimeEngraving(engraving));
}

function isLegacyDocumentV3(value: unknown): value is LegacyDocumentV3 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LegacyDocumentV3>;
  return candidate.version === 3
    && !!candidate.metadata
    && typeof candidate.metadata.title === "string"
    && typeof candidate.activeEngravingId === "string"
    && Array.isArray(candidate.engravings)
    && candidate.engravings.every(isDocument);
}

export function encodeCompactDocument(
  source: EngravingDocumentV4,
  options: { includeTitle?: boolean } = {},
): CompactEngravingDocumentV4 {
  const document = clampEngravingDocument(cloneEngravingDocument(source));
  const compact: CompactEngravingDocumentV4 = {
    v: 4,
    e: document.engravings.map(encodeCompactEngraving),
  };
  const scene = encodeCompactScene(document.scene);
  if (Object.keys(scene).length > 0) compact.p = scene;
  if (options.includeTitle !== false) compact.t = document.metadata.title;
  if (document.activeEngravingIndex !== 0) compact.a = document.activeEngravingIndex;
  return compact;
}

export function decodeCompactDocument(
  compact: CompactEngravingDocumentV4,
  fallbackTitle = "Untitled",
): EngravingDocumentV4 {
  const activeIndex = compact.a ?? 0;
  const legacyScene = compact.e[activeIndex]?.p ?? compact.e[0]?.p;
  const legacyGlobalPixelCornerRadius = readCompactPixelCornerRadius(
    (compact.p as NonNullable<CompactEngravingV4["p"]> | undefined)?.q,
  );
  return clampEngravingDocument({
    version: 4,
    metadata: { title: compact.t ?? fallbackTitle },
    scene: decodeCompactScene(compact.p ?? legacyScene),
    activeEngravingIndex: activeIndex,
    engravings: compact.e.map((engraving, index) => (
      decodeCompactEngraving(engraving, index, legacyGlobalPixelCornerRadius)
    )),
  });
}

export function isCompactEngravingDocumentV4(value: unknown): value is CompactEngravingDocumentV4 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CompactEngravingDocumentV4>;
  return candidate.v === 4 && Array.isArray(candidate.e);
}

function encodeCompactEngraving(engraving: Engraving, index: number): CompactEngravingV4 {
  const defaults = createEngraving(`Engraving ${index + 1}`);
  const compact: CompactEngravingV4 = { s: [engraving.width, engraving.height] };
  if (engraving.name !== defaults.name) compact.n = engraving.name;
  if (engraving.levels !== defaults.levels) compact.l = engraving.levels;
  if (engraving.activeLevel !== defaults.activeLevel) compact.a = engraving.activeLevel;
  const flags = Number(!engraving.showGrid)
    | (Number(engraving.invert) << 1)
    | (Number(!engraving.wrapX) << 2)
    | (Number(!engraving.wrapY) << 3);
  if (flags !== 0) compact.f = flags;
  if (engraving.repeatX !== defaults.repeatX || engraving.repeatY !== defaults.repeatY) {
    compact.r = [engraving.repeatX, engraving.repeatY];
  }
  if (engraving.pixelCornerRadius !== defaults.pixelCornerRadius) compact.q = engraving.pixelCornerRadius;
  if (engraving.moistureLevel !== defaults.moistureLevel) compact.m = engraving.moistureLevel;
  if (engraving.shapes.length > 0) compact.g = encodeCompactShapes(engraving.shapes);
  return compact;
}

function decodeCompactEngraving(
  compact: CompactEngravingV4,
  index: number,
  legacyGlobalPixelCornerRadius?: number,
): Engraving {
  if (!Array.isArray(compact.s) || compact.s.length !== 2) throw new Error("Compact engraving size must contain width and height.");
  const engraving = createEngraving(`Engraving ${index + 1}`);
  engraving.name = compact.n ?? engraving.name;
  engraving.width = compact.s[0];
  engraving.height = compact.s[1];
  engraving.levels = compact.l ?? engraving.levels;
  engraving.activeLevel = compact.a ?? engraving.activeLevel;
  const flags = compact.f ?? 0;
  engraving.showGrid = (flags & 1) === 0;
  engraving.invert = (flags & 2) !== 0;
  engraving.wrapX = (flags & 4) === 0;
  engraving.wrapY = (flags & 8) === 0;
  const repeat = compact.r ?? compact.p?.r;
  if (repeat) [engraving.repeatX, engraving.repeatY] = repeat;
  engraving.pixelCornerRadius = readCompactPixelCornerRadius(compact.q ?? compact.p?.q)
    ?? legacyGlobalPixelCornerRadius
    ?? engraving.pixelCornerRadius;
  engraving.moistureLevel = compact.m ?? engraving.moistureLevel;
  engraving.shapes = decodeCompactShapes(compact.g ?? []);
  return clampEngraving(engraving);
}

function encodeCompactScene(scene: SceneSettings): NonNullable<CompactEngravingDocumentV4["p"]> {
  const defaults = createSceneSettings();
  const compact: NonNullable<CompactEngravingDocumentV4["p"]> = {};
  if (scene.renderMode === "heightMap") compact.m = 1;
  if (scene.textureScale !== defaults.textureScale) compact.t = scene.textureScale;
  if (scene.normalStrength !== defaults.normalStrength) compact.n = scene.normalStrength;
  if (scene.normalRadius !== defaults.normalRadius) compact.b = scene.normalRadius;
  if (scene.aoIntensity !== defaults.aoIntensity) compact.o = scene.aoIntensity;
  if (scene.engravingDepth !== defaults.engravingDepth) compact.d = scene.engravingDepth;
  if (scene.slabThickness !== defaults.slabThickness) compact.s = scene.slabThickness;
  if (scene.curveTolerance !== defaults.curveTolerance) compact.c = scene.curveTolerance;
  if (scene.wireframe) compact.w = 1;
  const light = scene.lightPosition;
  if (light.x !== defaults.lightPosition.x
    || light.y !== defaults.lightPosition.y
    || light.z !== defaults.lightPosition.z) compact.l = [light.x, light.y, light.z];
  return compact;
}

function decodeCompactScene(
  compact: CompactEngravingDocumentV4["p"] | NonNullable<CompactEngravingV4["p"]> | undefined,
): SceneSettings {
  const scene = createSceneSettings();
  if (!compact) return scene;
  scene.renderMode = compact.m === 1 ? "heightMap" : "geometry";
  scene.textureScale = compact.t ?? scene.textureScale;
  scene.normalStrength = compact.n ?? scene.normalStrength;
  scene.normalRadius = compact.b ?? scene.normalRadius;
  scene.aoIntensity = compact.o ?? scene.aoIntensity;
  scene.engravingDepth = compact.d ?? scene.engravingDepth;
  scene.slabThickness = compact.s ?? scene.slabThickness;
  scene.curveTolerance = compact.c ?? scene.curveTolerance;
  scene.wireframe = compact.w === 1;
  if (compact.l) scene.lightPosition = { x: compact.l[0], y: compact.l[1], z: compact.l[2] };
  return clampSceneSettings(scene);
}

function readCompactPixelCornerRadius(value: number | readonly number[] | undefined): number | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? finite(value[0]) : finite(value);
}

export function encodeCompactShapes(shapes: readonly EngravingShape[]): unknown[][] {
  return shapes.map(encodeCompactShape);
}

export function decodeCompactShapes(values: readonly (readonly unknown[])[]): EngravingShape[] {
  return values.map(decodeCompactShape);
}

function encodeCompactShape(shape: EngravingShape): unknown[] {
  const transform = matrixIsIdentity(shape.transform) ? undefined : [...shape.transform];
  const holes = shape.holes.length > 0 ? shape.holes.map(flattenContour) : undefined;
  const appendOptional = (tuple: unknown[]) => {
    if (holes) tuple.push(transform ?? null, holes);
    else if (transform) tuple.push(transform);
    return tuple;
  };
  if (shape.type === "rectangle") return appendOptional([0, shape.level, shape.x, shape.y, shape.width, shape.height]);
  if (shape.type === "ellipse") return appendOptional([1, shape.level, shape.cx, shape.cy, shape.rx, shape.ry]);
  if (shape.type === "polygon") return appendOptional([2, shape.level, shape.points.flat()]);
  return appendOptional([3, shape.level, flattenContour(shape.contour)]);
}

function decodeCompactShape(value: readonly unknown[]): EngravingShape {
  if (!Array.isArray(value) || !Number.isInteger(value[0]) || !Number.isFinite(value[1])) {
    throw new Error("Invalid compact shape tuple.");
  }
  const type = value[0];
  const level = Number(value[1]);
  const geometryEnd = type === 0 || type === 1 ? 6 : 3;
  const transform = decodeMatrix(value[geometryEnd]);
  const holes = decodeCompactHoles(value[geometryEnd + 1]);
  if (type === 0) {
    return { type: "rectangle", level, transform, holes, x: finite(value[2]), y: finite(value[3]), width: finite(value[4]), height: finite(value[5]) };
  }
  if (type === 1) {
    return { type: "ellipse", level, transform, holes, cx: finite(value[2]), cy: finite(value[3]), rx: finite(value[4]), ry: finite(value[5]) };
  }
  if (type === 2) {
    return { type: "polygon", level, transform, holes, points: decodeFlatPoints(value[2]) };
  }
  if (type === 3) {
    return { type: "path", level, transform, holes, contour: decodeFlatContour(value[2]) };
  }
  throw new Error(`Unknown compact shape type ${String(type)}.`);
}

function flattenContour(contour: ClosedContour): number[] {
  return contour.nodes.flatMap((node) => [
    node.point[0], node.point[1], node.in[0], node.in[1], node.out[0], node.out[1],
  ]);
}

function decodeFlatContour(value: unknown): ClosedContour {
  if (!Array.isArray(value) || value.length < 18 || value.length % 6 !== 0 || !value.every(Number.isFinite)) {
    throw new Error("Invalid compact contour.");
  }
  const numbers = value as number[];
  const nodes: BezierNode[] = [];
  for (let index = 0; index < numbers.length; index += 6) {
    nodes.push({
      point: [numbers[index]!, numbers[index + 1]!],
      in: [numbers[index + 2]!, numbers[index + 3]!],
      out: [numbers[index + 4]!, numbers[index + 5]!],
    });
  }
  return { nodes };
}

function decodeFlatPoints(value: unknown): Point[] {
  if (!Array.isArray(value) || value.length < 6 || value.length % 2 !== 0 || !value.every(Number.isFinite)) {
    throw new Error("Invalid compact point list.");
  }
  const numbers = value as number[];
  const points: Point[] = [];
  for (let index = 0; index < numbers.length; index += 2) points.push([numbers[index]!, numbers[index + 1]!]);
  return points;
}

function decodeCompactHoles(value: unknown): ClosedContour[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Invalid compact holes.");
  return value.map(decodeFlatContour);
}

function decodeMatrix(value: unknown): Matrix2D {
  if (value === undefined || value === null) return IDENTITY_MATRIX;
  if (!Array.isArray(value) || value.length !== 6 || !value.every(Number.isFinite)) {
    throw new Error("Invalid compact transform.");
  }
  return value as unknown as Matrix2D;
}

function matrixIsIdentity(matrix: Matrix2D): boolean {
  return matrix.every((value, index) => value === IDENTITY_MATRIX[index]);
}

function finite(value: unknown): number {
  if (!Number.isFinite(value)) throw new Error("Compact geometry contains a non-finite number.");
  return Number(value);
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  return Math.round(clampNumber(value, minimum, maximum));
}

function clampNumber(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, value));
}

export function isShape(value: unknown): value is EngravingShape {
  if (!value || typeof value !== "object") return false;
  const shape = value as Partial<EngravingShape>;
  const common = Number.isFinite(shape.level)
    && Array.isArray(shape.transform)
    && shape.transform.length === 6
    && shape.transform.every(Number.isFinite)
    && Array.isArray(shape.holes)
    && shape.holes.every(isContour);
  if (!common) return false;
  if (shape.type === "rectangle") {
    return Number.isFinite(shape.x) && Number.isFinite(shape.y)
      && Number.isFinite(shape.width) && Number.isFinite(shape.height);
  }
  if (shape.type === "ellipse") {
    return Number.isFinite(shape.cx) && Number.isFinite(shape.cy)
      && Number.isFinite(shape.rx) && Number.isFinite(shape.ry);
  }
  if (shape.type === "polygon") return Array.isArray(shape.points) && shape.points.length >= 3 && shape.points.every(isPoint);
  if (shape.type === "path") return isContour(shape.contour);
  return false;
}

function isRuntimeEngraving(value: unknown): value is EngravingDocumentV1 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EngravingDocumentV1>;
  return typeof candidate.name === "string"
    && Number.isFinite(candidate.width)
    && Number.isFinite(candidate.height)
    && Number.isFinite(candidate.levels)
    && Number.isFinite(candidate.activeLevel)
    && typeof candidate.showGrid === "boolean"
    && typeof candidate.invert === "boolean"
    && typeof candidate.wrapX === "boolean"
    && typeof candidate.wrapY === "boolean"
    && Array.isArray(candidate.shapes)
    && candidate.shapes.every(isShape)
    && !!candidate.preview
    && typeof candidate.preview === "object"
    && Number.isFinite(candidate.preview.repeatX)
    && Number.isFinite(candidate.preview.repeatY)
    && Number.isFinite(candidate.preview.engravingDepth)
    && Number.isFinite(candidate.preview.slabThickness)
    && Number.isFinite(candidate.preview.curveTolerance);
}

function isStoredEngraving(value: unknown): value is Engraving {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Engraving>;
  return typeof candidate.name === "string"
    && Number.isFinite(candidate.width)
    && Number.isFinite(candidate.height)
    && Number.isFinite(candidate.levels)
    && Number.isFinite(candidate.activeLevel)
    && typeof candidate.showGrid === "boolean"
    && typeof candidate.invert === "boolean"
    && typeof candidate.wrapX === "boolean"
    && typeof candidate.wrapY === "boolean"
    && Number.isFinite(candidate.repeatX)
    && Number.isFinite(candidate.repeatY)
    && (candidate.moistureLevel === undefined || Number.isFinite(candidate.moistureLevel))
    && Array.isArray(candidate.shapes)
    && candidate.shapes.every(isShape);
}

function isContour(value: unknown): value is ClosedContour {
  if (!value || typeof value !== "object") return false;
  const contour = value as Partial<ClosedContour>;
  return Array.isArray(contour.nodes)
    && contour.nodes.length >= 3
    && contour.nodes.every((node) => isPoint(node.point) && isPoint(node.in) && isPoint(node.out));
}

function isPoint(value: unknown): value is Point {
  return Array.isArray(value)
    && value.length === 2
    && Number.isFinite(value[0])
    && Number.isFinite(value[1]);
}
