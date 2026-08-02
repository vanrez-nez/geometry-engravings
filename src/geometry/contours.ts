import polygonClipping, {
  type MultiPolygon,
  type Polygon,
  type Ring,
} from "polygon-clipping";
import { applyMatrix } from "../model/document";
import type {
  ClosedContour,
  EngravingDocumentV1,
  EngravingShape,
  Matrix2D,
  Point,
} from "../model/types";

const EMPTY: MultiPolygon = [];

export function resolveBaseThresholds(
  document: EngravingDocumentV1,
  tolerance = document.preview.curveTolerance,
): MultiPolygon[] {
  const clipBox: MultiPolygon = [rectanglePolygon(0, 0, document.width, document.height)];
  const shapePolygons = document.shapes.map((shape) => ({
    level: shape.level,
    polygon: wrapAndClipShape(shape, document, tolerance, clipBox),
  }));

  const thresholds: MultiPolygon[] = [];
  for (let level = 1; level < document.levels; level += 1) {
    thresholds.push(
      unionMany(
        shapePolygons
          .filter((entry) => entry.level >= level)
          .map((entry) => entry.polygon),
      ),
    );
  }
  return thresholds;
}

export function repeatThresholds(
  thresholds: MultiPolygon[],
  width: number,
  height: number,
  repeatX: number,
  repeatY: number,
): MultiPolygon[] {
  return thresholds.map((threshold) => {
    const copies: MultiPolygon[] = [];
    for (let y = 0; y < repeatY; y += 1) {
      for (let x = 0; x < repeatX; x += 1) {
        copies.push(translateMultiPolygon(threshold, x * width, y * height));
      }
    }
    return unionMany(copies);
  });
}

export function exactDepthBands(
  thresholds: MultiPolygon[],
): MultiPolygon[] {
  return thresholds.map((threshold, index) => {
    const deeper = thresholds[index + 1];
    return deeper?.length
      ? polygonClipping.difference(threshold, deeper)
      : threshold;
  });
}

export function rectanglePolygon(
  x: number,
  y: number,
  width: number,
  height: number,
): Polygon {
  return [[
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
    [x, y],
  ]];
}

export function shapeToPolygon(
  shape: EngravingShape,
  tolerance: number,
  offsetX = 0,
  offsetY = 0,
): Polygon {
  const transform: Matrix2D = [
    shape.transform[0],
    shape.transform[1],
    shape.transform[2],
    shape.transform[3],
    shape.transform[4] + offsetX,
    shape.transform[5] + offsetY,
  ];
  const rings: Ring[] = [shapeOuterRing(shape, tolerance, transform)];
  for (const hole of shape.holes) {
    rings.push(contourToRing(hole, tolerance, transform));
  }
  return rings.filter((ring) => ring.length >= 4);
}

export function shapeBounds(
  shape: EngravingShape,
  tolerance = 0.08,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const rings = shapeToPolygon(shape, tolerance);
  const points = rings.flat();
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return {
    minX: Math.min(...points.map((point) => point[0])),
    minY: Math.min(...points.map((point) => point[1])),
    maxX: Math.max(...points.map((point) => point[0])),
    maxY: Math.max(...points.map((point) => point[1])),
  };
}

export function multiPolygonToPath(multiPolygon: MultiPolygon): string {
  return multiPolygon
    .flatMap((polygon) => polygon.map((ring) => {
      const points = openRing(ring);
      if (points.length < 3) return "";
      return `M ${points.map((point) => `${format(point[0])} ${format(point[1])}`).join(" L ")} Z`;
    }))
    .filter(Boolean)
    .join(" ");
}

function wrapAndClipShape(
  shape: EngravingShape,
  document: EngravingDocumentV1,
  tolerance: number,
  clipBox: MultiPolygon,
): MultiPolygon {
  const xOffsets = document.wrapX ? [-document.width, 0, document.width] : [0];
  const yOffsets = document.wrapY ? [-document.height, 0, document.height] : [0];
  const pieces: MultiPolygon[] = [];
  for (const offsetY of yOffsets) {
    for (const offsetX of xOffsets) {
      const polygon = shapeToPolygon(shape, tolerance, offsetX, offsetY);
      if (!polygon.length) continue;
      const clipped = polygonClipping.intersection(polygon, clipBox);
      if (clipped.length) pieces.push(clipped);
    }
  }
  return unionMany(pieces);
}

function shapeOuterRing(
  shape: EngravingShape,
  tolerance: number,
  transform: Matrix2D,
): Ring {
  if (shape.type === "rectangle") {
    return closeRing([
      applyMatrix([shape.x, shape.y], transform),
      applyMatrix([shape.x + shape.width, shape.y], transform),
      applyMatrix([shape.x + shape.width, shape.y + shape.height], transform),
      applyMatrix([shape.x, shape.y + shape.height], transform),
    ]);
  }
  if (shape.type === "ellipse") {
    const radius = Math.max(shape.rx, shape.ry);
    const safeTolerance = Math.max(0.001, Math.min(tolerance, radius));
    const segmentAngle = 2 * Math.acos(Math.max(-1, 1 - safeTolerance / Math.max(radius, 0.001)));
    const segments = Math.min(256, Math.max(12, Math.ceil((Math.PI * 2) / Math.max(segmentAngle, 0.05))));
    const points: Point[] = [];
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      points.push(applyMatrix([
        shape.cx + Math.cos(angle) * shape.rx,
        shape.cy + Math.sin(angle) * shape.ry,
      ], transform));
    }
    return closeRing(points);
  }
  if (shape.type === "polygon") {
    return closeRing(shape.points.map((point) => applyMatrix(point, transform)));
  }
  return contourToRing(shape.contour, tolerance, transform);
}

function contourToRing(
  contour: ClosedContour,
  tolerance: number,
  transform: Matrix2D,
): Ring {
  if (contour.nodes.length < 2) return [];
  const points: Point[] = [];
  for (let index = 0; index < contour.nodes.length; index += 1) {
    const current = contour.nodes[index];
    const next = contour.nodes[(index + 1) % contour.nodes.length];
    if (!current || !next) continue;
    const segment = flattenCubic(
      current.point,
      current.out,
      next.in,
      next.point,
      tolerance,
    );
    if (index > 0) segment.shift();
    points.push(...segment);
  }
  return closeRing(points.map((point) => applyMatrix(point, transform)));
}

function flattenCubic(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  tolerance: number,
): Point[] {
  const result: Point[] = [p0];
  subdivideCubic(p0, p1, p2, p3, Math.max(0.001, tolerance), result, 0);
  return result;
}

function subdivideCubic(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  tolerance: number,
  result: Point[],
  depth: number,
): void {
  const flatness = Math.max(pointLineDistance(p1, p0, p3), pointLineDistance(p2, p0, p3));
  if (flatness <= tolerance || depth >= 12) {
    result.push(p3);
    return;
  }
  const p01 = midpoint(p0, p1);
  const p12 = midpoint(p1, p2);
  const p23 = midpoint(p2, p3);
  const p012 = midpoint(p01, p12);
  const p123 = midpoint(p12, p23);
  const p0123 = midpoint(p012, p123);
  subdivideCubic(p0, p01, p012, p0123, tolerance, result, depth + 1);
  subdivideCubic(p0123, p123, p23, p3, tolerance, result, depth + 1);
}

function unionMany(multiPolygons: MultiPolygon[]): MultiPolygon {
  const nonEmpty = multiPolygons.filter((polygon) => polygon.length > 0);
  if (nonEmpty.length === 0) return EMPTY;
  let result = nonEmpty[0] ?? EMPTY;
  for (let index = 1; index < nonEmpty.length; index += 24) {
    const batch = nonEmpty.slice(index, index + 24);
    result = polygonClipping.union(result, ...batch);
  }
  return result;
}

function translateMultiPolygon(
  multiPolygon: MultiPolygon,
  offsetX: number,
  offsetY: number,
): MultiPolygon {
  return multiPolygon.map((polygon) => polygon.map((ring) => ring.map((point) => [
    point[0] + offsetX,
    point[1] + offsetY,
  ])));
}

function closeRing(points: Point[]): Ring {
  const filtered: Ring = [];
  for (const point of points) {
    const previous = filtered.at(-1);
    if (!previous || Math.hypot(previous[0] - point[0], previous[1] - point[1]) > 1e-8) {
      filtered.push([point[0], point[1]]);
    }
  }
  if (filtered.length >= 3) {
    const first = filtered[0];
    const last = filtered.at(-1);
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
      filtered.push([first[0], first[1]]);
    }
  }
  return filtered;
}

function openRing(ring: Ring): Ring {
  if (ring.length < 2) return ring;
  const first = ring[0];
  const last = ring.at(-1);
  return first && last && first[0] === last[0] && first[1] === last[1]
    ? ring.slice(0, -1)
    : ring;
}

function pointLineDistance(point: Point, start: Point, end: Point): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point[0] - start[0], point[1] - start[1]);
  const area = Math.abs(dx * (start[1] - point[1]) - (start[0] - point[0]) * dy);
  return area / Math.sqrt(lengthSquared);
}

function midpoint(a: Point, b: Point): Point {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function format(value: number): string {
  return Number(value.toFixed(4)).toString();
}

