export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface FrontPreviewTransform {
  scale: readonly [number, number, number];
  position: readonly [number, number, number];
}

export function frontPreviewTransform(center: Point3): FrontPreviewTransform {
  return {
    scale: [1, -1, 1],
    position: [-center.x, center.y, -center.z],
  };
}

export function documentPointOnFront(
  point: readonly [number, number],
  center: Point3,
): readonly [number, number] {
  return [point[0] - center.x, center.y - point[1]];
}
