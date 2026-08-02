import type { BezierNode, Point } from "../model/types";

export function moveBezierAnchor(node: BezierNode, point: Point): void {
  const dx = point[0] - node.point[0];
  const dy = point[1] - node.point[1];
  node.point = point;
  node.in = [node.in[0] + dx, node.in[1] + dy];
  node.out = [node.out[0] + dx, node.out[1] + dy];
}

export function moveBezierHandle(
  node: BezierNode,
  handle: "in" | "out",
  point: Point,
  mirror: boolean,
): void {
  node[handle] = point;
  if (!mirror) return;
  const opposite = handle === "in" ? "out" : "in";
  node[opposite] = [
    node.point[0] * 2 - point[0],
    node.point[1] * 2 - point[1],
  ];
}

