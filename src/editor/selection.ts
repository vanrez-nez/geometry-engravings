import { shapeToPolygon } from "../geometry/contours";
import type { EngravingShape, Point } from "../model/types";

export interface SelectionRectangle {
  height: number;
  width: number;
  x: number;
  y: number;
}

export function selectionRectangle(start: Point, end: Point): SelectionRectangle {
  return {
    x: Math.min(start[0], end[0]),
    y: Math.min(start[1], end[1]),
    width: Math.abs(end[0] - start[0]),
    height: Math.abs(end[1] - start[1]),
  };
}

export function shapesContainedByRectangle(
  shapes: EngravingShape[],
  rectangle: SelectionRectangle,
  curveTolerance: number,
): number[] {
  if (rectangle.width <= 1e-9 || rectangle.height <= 1e-9) return [];
  const epsilon = Math.max(1, rectangle.width, rectangle.height) * 1e-9;
  const maxX = rectangle.x + rectangle.width;
  const maxY = rectangle.y + rectangle.height;
  return shapes
    .map((shape, index) => ({ shape, index }))
    .filter(({ shape }) => {
      const polygon = shapeToPolygon(shape, curveTolerance);
      if (polygon.length === 0) return false;
      return polygon.every((ring) => ring.every(([x, y]) => (
        x >= rectangle.x - epsilon
        && x <= maxX + epsilon
        && y >= rectangle.y - epsilon
        && y <= maxY + epsilon
      )));
    })
    .map(({ index }) => index);
}
