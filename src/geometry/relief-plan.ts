import polygonClipping, { type MultiPolygon, type Ring } from "polygon-clipping";
import type { EngravingDocumentV1, Point } from "../model/types";
import {
  geometryEpsilon,
  multiPolygonArea,
  normalizeMultiPolygon,
  openRing,
  pointInMultiPolygon,
  rectanglePolygon,
  repeatThresholds,
  resolveBaseThresholds,
} from "./contours";

export interface ReliefRegion {
  level: number;
  polygons: MultiPolygon;
}

export interface ReliefWall {
  start: Point;
  end: Point;
  fromLevel: number;
  toLevel: number | null;
  normalSide: "left" | "right";
}

export interface ResolvedReliefPlan {
  width: number;
  height: number;
  epsilon: number;
  regions: ReliefRegion[];
  walls: ReliefWall[];
}

export function resolveReliefPlan(document: EngravingDocumentV1): ResolvedReliefPlan {
  const width = document.width * document.preview.repeatX;
  const height = document.height * document.preview.repeatY;
  const epsilon = geometryEpsilon(width, height);
  const thresholds = repeatThresholds(
    resolveBaseThresholds(document),
    document.width,
    document.height,
    document.preview.repeatX,
    document.preview.repeatY,
  ).map((threshold) => normalizeMultiPolygon(threshold, epsilon));
  const domain: MultiPolygon = normalizeMultiPolygon(
    [rectanglePolygon(0, 0, width, height)],
    epsilon,
  );

  const regions: ReliefRegion[] = [];
  for (let level = 0; level < document.levels; level += 1) {
    const region = level === 0
      ? (thresholds[0]?.length ? polygonClipping.difference(domain, thresholds[0]) : domain)
      : (thresholds[level]?.length
          ? polygonClipping.difference(thresholds[level - 1] ?? [], thresholds[level])
          : thresholds[level - 1] ?? []);
    const polygons = normalizeMultiPolygon(region, epsilon);
    if (polygons.length) regions.push({ level, polygons });
  }

  const domainArea = width * height;
  const resolvedArea = regions.reduce((sum, region) => sum + multiPolygonArea(region.polygons), 0);
  const areaTolerance = Math.max(epsilon * Math.max(width, height) * 16, domainArea * 1e-10);
  if (Math.abs(domainArea - resolvedArea) > areaTolerance) {
    throw new Error(`Relief regions cover ${resolvedArea}, expected ${domainArea}.`);
  }

  const splitPoints = uniquePoints([
    ...collectPoints(domain),
    ...thresholds.flatMap(collectPoints),
    ...regions.flatMap((region) => collectPoints(region.polygons)),
  ], epsilon);
  for (const region of regions) {
    region.polygons = region.polygons.map((polygon) => polygon.map((ring) => (
      splitRing(ring, splitPoints, epsilon)
    )));
  }
  const walls: ReliefWall[] = [];
  const wallKeys = new Set<string>();

  for (let thresholdIndex = 0; thresholdIndex < thresholds.length; thresholdIndex += 1) {
    const threshold = thresholds[thresholdIndex];
    if (!threshold?.length) continue;
    for (const polygon of threshold) {
      for (const ring of polygon) {
        for (const [start, end] of splitRingSegments(ring, splitPoints, epsilon)) {
          if (segmentOnDomainBoundary(start, end, width, height, epsilon)) continue;
          const key = `${thresholdIndex}:${undirectedSegmentKey(start, end, epsilon)}`;
          if (wallKeys.has(key)) continue;
          wallKeys.add(key);
          walls.push({
            start,
            end,
            fromLevel: thresholdIndex,
            toLevel: thresholdIndex + 1,
            normalSide: document.invert ? "right" : "left",
          });
        }
      }
    }
  }

  const domainRing = domain[0]?.[0];
  if (domainRing) {
    for (const [start, end] of splitRingSegments(domainRing, splitPoints, epsilon)) {
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const length = Math.hypot(dx, dy);
      const inset = Math.max(epsilon * 16, 1e-8);
      const sample: Point = [
        (start[0] + end[0]) / 2 + (-dy / length) * inset,
        (start[1] + end[1]) / 2 + (dx / length) * inset,
      ];
      let level = 0;
      for (let index = 0; index < thresholds.length; index += 1) {
        if (pointInMultiPolygon(sample, thresholds[index] ?? [])) level = index + 1;
      }
      walls.push({ start, end, fromLevel: level, toLevel: null, normalSide: "right" });
    }
  }

  return { width, height, epsilon, regions, walls };
}

function collectPoints(multiPolygon: MultiPolygon): Point[] {
  return multiPolygon.flatMap((polygon) => polygon.flatMap((ring) => openRing(ring))) as Point[];
}

function uniquePoints(points: Point[], epsilon: number): Point[] {
  const byKey = new Map<string, Point>();
  for (const point of points) byKey.set(pointKey(point, epsilon), point);
  return [...byKey.values()];
}

function splitRingSegments(ring: Ring, candidates: Point[], epsilon: number): Array<[Point, Point]> {
  const open = openRing(ring);
  const result: Array<[Point, Point]> = [];
  for (let index = 0; index < open.length; index += 1) {
    const start = open[index];
    const end = open[(index + 1) % open.length];
    if (!start || !end) continue;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= epsilon * epsilon) continue;
    const points = candidates
      .map((point) => ({ point, t: ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared }))
      .filter(({ point, t }) => t >= -epsilon && t <= 1 + epsilon && pointOnSegment(point, start, end, epsilon))
      .sort((a, b) => a.t - b.t);
    const ordered = uniquePoints(points.map(({ point }) => point), epsilon);
    ordered.sort((a, b) => {
      const ta = ((a[0] - start[0]) * dx + (a[1] - start[1]) * dy) / lengthSquared;
      const tb = ((b[0] - start[0]) * dx + (b[1] - start[1]) * dy) / lengthSquared;
      return ta - tb;
    });
    for (let pointIndex = 0; pointIndex < ordered.length - 1; pointIndex += 1) {
      const a = ordered[pointIndex];
      const b = ordered[pointIndex + 1];
      if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) > epsilon) result.push([a, b]);
    }
  }
  return result;
}

function splitRing(ring: Ring, candidates: Point[], epsilon: number): Ring {
  const segments = splitRingSegments(ring, candidates, epsilon);
  if (!segments.length) return ring;
  const points: Ring = segments.map(([start]) => [start[0], start[1]]);
  const first = points[0];
  if (first) points.push([first[0], first[1]]);
  return points;
}

function pointOnSegment(point: Point, start: Point, end: Point, epsilon: number): boolean {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const cross = (point[0] - start[0]) * dy - (point[1] - start[1]) * dx;
  const scale = Math.max(1, Math.hypot(dx, dy));
  if (Math.abs(cross) > epsilon * scale) return false;
  return point[0] >= Math.min(start[0], end[0]) - epsilon
    && point[0] <= Math.max(start[0], end[0]) + epsilon
    && point[1] >= Math.min(start[1], end[1]) - epsilon
    && point[1] <= Math.max(start[1], end[1]) + epsilon;
}

function segmentOnDomainBoundary(
  start: Point,
  end: Point,
  width: number,
  height: number,
  epsilon: number,
): boolean {
  return (Math.abs(start[0]) <= epsilon && Math.abs(end[0]) <= epsilon)
    || (Math.abs(start[0] - width) <= epsilon && Math.abs(end[0] - width) <= epsilon)
    || (Math.abs(start[1]) <= epsilon && Math.abs(end[1]) <= epsilon)
    || (Math.abs(start[1] - height) <= epsilon && Math.abs(end[1] - height) <= epsilon);
}

function undirectedSegmentKey(start: Point, end: Point, epsilon: number): string {
  const a = pointKey(start, epsilon);
  const b = pointKey(end, epsilon);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function pointKey(point: Point, epsilon: number): string {
  return `${Math.round(point[0] / epsilon)},${Math.round(point[1] / epsilon)}`;
}
