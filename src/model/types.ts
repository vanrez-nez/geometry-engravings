export type Point = readonly [number, number];
export type Matrix2D = readonly [number, number, number, number, number, number];

export interface BezierNode {
  point: Point;
  in: Point;
  out: Point;
}

export interface ClosedContour {
  nodes: BezierNode[];
}

interface ShapeBase {
  level: number;
  transform: Matrix2D;
  holes: ClosedContour[];
}

export interface RectangleShape extends ShapeBase {
  type: "rectangle";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EllipseShape extends ShapeBase {
  type: "ellipse";
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface PolygonShape extends ShapeBase {
  type: "polygon";
  points: Point[];
}

export interface PathShape extends ShapeBase {
  type: "path";
  contour: ClosedContour;
}

export type EngravingShape =
  | RectangleShape
  | EllipseShape
  | PolygonShape
  | PathShape;

export interface SceneSettings {
  renderMode: "geometry" | "heightMap";
  textureScale: number;
  normalStrength: number;
  normalRadius: number;
  aoIntensity: number;
  engravingDepth: number;
  slabThickness: number;
  curveTolerance: number;
  wireframe: boolean;
  lightPosition: {
    x: number;
    y: number;
    z: number;
  };
}

export interface Engraving {
  name: string;
  width: number;
  height: number;
  levels: number;
  activeLevel: number;
  showGrid: boolean;
  invert: boolean;
  wrapX: boolean;
  wrapY: boolean;
  repeatX: number;
  repeatY: number;
  pixelCornerRadius: number;
  moistureLevel: number;
  shapes: EngravingShape[];
}

export interface EngravingDocumentV4 {
  version: 4;
  metadata: {
    title: string;
  };
  scene: SceneSettings;
  activeEngravingIndex: number;
  engravings: Engraving[];
}

// Compatibility aliases keep geometry modules focused on engraving behavior while the
// persisted/document boundary moves to v4.
export type PreviewSettings = SceneSettings & {
  repeatX: number;
  repeatY: number;
  pixelCornerRadius: number;
};
export type EngravingDocumentV1 = Engraving & { preview: PreviewSettings };
export type EngravingV1 = Engraving;

export type CompactContourV4 = number[];
export type CompactShapeV4 = readonly unknown[];

export interface CompactEngravingV4 {
  n?: string;
  s: [number, number];
  l?: number;
  a?: number;
  f?: number;
  r?: [number, number];
  q?: number;
  m?: number;
  /** Legacy per-engraving scene payload, accepted during migration only. */
  p?: {
    m?: 1;
    t?: number;
    n?: number;
    b?: number;
    o?: number;
    q?: number | [number, number, number, number];
    r?: [number, number];
    d?: number;
    s?: number;
    c?: number;
    w?: 1;
    l?: [number, number, number];
  };
  g?: CompactShapeV4[];
}

export interface CompactEngravingDocumentV4 {
  v: 4;
  t?: string;
  a?: number;
  p?: Omit<NonNullable<CompactEngravingV4["p"]>, "r" | "q">;
  e: CompactEngravingV4[];
}

export type EditorTool =
  | "select"
  | "pencil"
  | "rectangle"
  | "ellipse"
  | "polygon"
  | "path"
  | "hole";

export interface MeshPayload {
  positions: Float32Array;
  indices: Uint32Array;
  triangles: number;
  vertices: number;
}
