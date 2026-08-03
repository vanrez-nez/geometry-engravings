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
  id: string;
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

export interface PreviewSettings {
  repeatX: number;
  repeatY: number;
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

export interface EngravingDocumentV1 {
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  levels: number;
  activeLevel: number;
  showGrid: boolean;
  invert: boolean;
  wrapX: boolean;
  wrapY: boolean;
  shapes: EngravingShape[];
  preview: PreviewSettings;
}

export interface EngravingProjectV2 {
  version: 2;
  activeEngravingId: string;
  engravings: EngravingDocumentV1[];
}

export type EngravingV1 = EngravingDocumentV1;

export interface EngravingDocumentV3 {
  version: 3;
  metadata: {
    title: string;
  };
  activeEngravingId: string;
  engravings: EngravingV1[];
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
