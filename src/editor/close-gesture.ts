import type { BezierNode, Point } from "../model/types";

const DOUBLE_CLICK_MS = 400;
const CLOSE_DISTANCE = 0.35;

export function isRepeatedTargetClick(
  previousClick: { id: string; time: number } | null,
  id: string,
  now: number,
): boolean {
  return previousClick?.id === id && now - previousClick.time <= DOUBLE_CLICK_MS;
}

export function shouldCloseContour(
  nodes: BezierNode[],
  point: Point,
  previousClick: { point: Point; time: number } | null,
  now: number,
): boolean {
  if (nodes.length >= 3 && distance(point, nodes[0]!.point) <= CLOSE_DISTANCE) {
    return true;
  }
  return nodes.length >= 3
    && previousClick !== null
    && now - previousClick.time <= DOUBLE_CLICK_MS
    && distance(point, previousClick.point) <= CLOSE_DISTANCE;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
