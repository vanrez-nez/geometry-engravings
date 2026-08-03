import type {
  BezierNode,
  ClosedContour,
  EngravingDocumentV1,
  EngravingDocumentV3,
  EngravingProjectV2,
  EngravingShape,
  Matrix2D,
  Point,
} from "./types";

export const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];
export const STORAGE_KEY = "geometry-engravings:project:v2";
export const LEGACY_STORAGE_KEY = "geometry-engravings:document:v1";
export const DOCUMENT_LIBRARY_STORAGE_KEY = "geometry-engravings-document-library";

export function createDocument(name = "Engraving 1"): EngravingDocumentV1 {
  return {
    version: 1,
    id: createId(),
    name,
    width: 16,
    height: 16,
    levels: 2,
    activeLevel: 1,
    showGrid: true,
    invert: false,
    wrapX: true,
    wrapY: true,
    shapes: [],
    preview: {
      repeatX: 3,
      repeatY: 3,
      engravingDepth: 0.25,
      slabThickness: 2,
      curveTolerance: 0.05,
      wireframe: false,
      lightPosition: {
        x: -8,
        y: -10,
        z: 18,
      },
    },
  };
}

export function createProject(): EngravingProjectV2 {
  const engraving = createDocument();
  return {
    version: 2,
    activeEngravingId: engraving.id,
    engravings: [engraving],
  };
}

export function createEngravingDocument(title = "Untitled"): EngravingDocumentV3 {
  const engraving = createDocument();
  return {
    version: 3,
    metadata: { title },
    activeEngravingId: engraving.id,
    engravings: [engraving],
  };
}

export function cloneEngravingDocument(document: EngravingDocumentV3): EngravingDocumentV3 {
  return structuredClone(document);
}

export function activeEngraving(document: EngravingDocumentV3): EngravingDocumentV1 {
  return document.engravings.find((engraving) => engraving.id === document.activeEngravingId)
    ?? document.engravings[0]!;
}

export function clampEngravingDocument(document: EngravingDocumentV3): EngravingDocumentV3 {
  document.version = 3;
  document.metadata = {
    title: typeof document.metadata?.title === "string" && document.metadata.title.trim()
      ? document.metadata.title.trim().slice(0, 50)
      : "Untitled",
  };
  const project = clampProject({
    version: 2,
    activeEngravingId: document.activeEngravingId,
    engravings: document.engravings,
  });
  document.activeEngravingId = project.activeEngravingId;
  document.engravings = project.engravings;
  return document;
}

export function cloneDocument(document: EngravingDocumentV1): EngravingDocumentV1 {
  return structuredClone(document);
}

export function cloneProject(project: EngravingProjectV2): EngravingProjectV2 {
  return structuredClone(project);
}

export function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `shape-${Date.now()}-${Math.random()}`;
}

export function clampDocument(document: EngravingDocumentV1): EngravingDocumentV1 {
  document.id = typeof document.id === "string" && document.id ? document.id : createId();
  document.name = typeof document.name === "string" && document.name.trim()
    ? document.name.trim().slice(0, 80)
    : "Untitled engraving";
  document.width = clampInteger(document.width, 1, 256);
  document.height = clampInteger(document.height, 1, 256);
  document.levels = clampInteger(document.levels, 2, 32);
  document.activeLevel = clampInteger(document.activeLevel ?? 1, 1, document.levels - 1);
  document.showGrid = document.showGrid !== false;
  document.invert = document.invert === true;
  document.preview.repeatX = clampInteger(document.preview.repeatX, 1, 8);
  document.preview.repeatY = clampInteger(document.preview.repeatY, 1, 8);
  document.preview.engravingDepth = clampNumber(
    document.preview.engravingDepth,
    0.001,
    100,
  );
  document.preview.slabThickness = Math.max(
    clampNumber(document.preview.slabThickness, 0.01, 200),
    document.preview.engravingDepth + 0.01,
  );
  document.preview.curveTolerance = clampNumber(
    document.preview.curveTolerance,
    0.005,
    1,
  );
  document.preview.wireframe = document.preview.wireframe === true;
  const lightPosition = document.preview.lightPosition ?? { x: -8, y: -10, z: 18 };
  document.preview.lightPosition = {
    x: clampNumber(lightPosition.x, -100, 100),
    y: clampNumber(lightPosition.y, -100, 100),
    z: clampNumber(lightPosition.z, -100, 100),
  };
  if (Math.hypot(
    document.preview.lightPosition.x,
    document.preview.lightPosition.y,
    document.preview.lightPosition.z,
  ) < 0.01) {
    document.preview.lightPosition.z = 0.01;
  }
  for (const shape of document.shapes) {
    shape.level = clampInteger(shape.level, 1, document.levels - 1);
  }
  return document;
}

export function clampProject(project: EngravingProjectV2): EngravingProjectV2 {
  project.version = 2;
  project.engravings = Array.isArray(project.engravings)
    ? project.engravings.map((engraving) => clampDocument(engraving))
    : [];
  if (project.engravings.length === 0) project.engravings.push(createDocument());

  const seenIds = new Set<string>();
  for (const engraving of project.engravings) {
    if (seenIds.has(engraving.id)) engraving.id = createId();
    seenIds.add(engraving.id);
  }
  if (!project.engravings.some((engraving) => engraving.id === project.activeEngravingId)) {
    project.activeEngravingId = project.engravings[0]!.id;
  }
  return project;
}

export function remapLevels(
  document: EngravingDocumentV1,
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

export function makeContour(points: Point[]): ClosedContour {
  return {
    nodes: points.map((point): BezierNode => ({
      point,
      in: point,
      out: point,
    })),
  };
}

export function isDocument(value: unknown): value is EngravingDocumentV1 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EngravingDocumentV1>;
  return (
    candidate.version === 1 &&
    Number.isFinite(candidate.width) &&
    Number.isFinite(candidate.height) &&
    Number.isFinite(candidate.levels) &&
    typeof candidate.wrapX === "boolean" &&
    typeof candidate.wrapY === "boolean" &&
    Array.isArray(candidate.shapes) &&
    candidate.shapes.every(isShape) &&
    !!candidate.preview &&
    typeof candidate.preview === "object" &&
    Number.isFinite(candidate.preview.repeatX) &&
    Number.isFinite(candidate.preview.repeatY) &&
    Number.isFinite(candidate.preview.engravingDepth) &&
    Number.isFinite(candidate.preview.slabThickness) &&
    Number.isFinite(candidate.preview.curveTolerance)
  );
}

export function parseDocument(json: string): EngravingDocumentV1 {
  const value: unknown = JSON.parse(json);
  if (!isDocument(value)) {
    throw new Error("This file is not a geometry-engravings v1 project.");
  }
  return clampDocument(cloneDocument(value));
}

export function isProject(value: unknown): value is EngravingProjectV2 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EngravingProjectV2>;
  return candidate.version === 2
    && typeof candidate.activeEngravingId === "string"
    && Array.isArray(candidate.engravings)
    && candidate.engravings.every(isDocument);
}

export function parseProject(json: string): EngravingProjectV2 {
  const value: unknown = JSON.parse(json);
  if (isProject(value)) return clampProject(cloneProject(value));
  if (isDocument(value)) {
    const engraving = clampDocument(cloneDocument(value));
    return {
      version: 2,
      activeEngravingId: engraving.id,
      engravings: [engraving],
    };
  }
  throw new Error("This file is not a geometry-engravings project.");
}

export function parseEngravingDocument(json: string): EngravingDocumentV3 {
  return migrateEngravingDocument(JSON.parse(json) as unknown);
}

export function migrateEngravingDocument(value: unknown, fallbackTitle = "Untitled"): EngravingDocumentV3 {
  if (isEngravingDocumentV3(value)) {
    return clampEngravingDocument(cloneEngravingDocument(value));
  }
  if (isProject(value)) {
    const project = clampProject(cloneProject(value));
    return clampEngravingDocument({
      version: 3,
      metadata: { title: fallbackTitle },
      activeEngravingId: project.activeEngravingId,
      engravings: project.engravings,
    });
  }
  if (isDocument(value)) {
    const engraving = clampDocument(cloneDocument(value));
    return clampEngravingDocument({
      version: 3,
      metadata: { title: fallbackTitle },
      activeEngravingId: engraving.id,
      engravings: [engraving],
    });
  }
  throw new Error("This file is not a Geometry Engravings document.");
}

export function isEngravingDocumentV3(value: unknown): value is EngravingDocumentV3 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EngravingDocumentV3>;
  return candidate.version === 3
    && !!candidate.metadata
    && typeof candidate.metadata.title === "string"
    && typeof candidate.activeEngravingId === "string"
    && Array.isArray(candidate.engravings)
    && candidate.engravings.every(isDocument);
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
  const common = typeof shape.id === "string"
    && Number.isFinite(shape.level)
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
