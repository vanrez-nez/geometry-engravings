import { applyMatrix, IDENTITY_MATRIX } from "../model/document";
import type { EngravingDocumentV1, EngravingShape, Point } from "../model/types";

export interface PencilCell {
  x: number;
  y: number;
}

export interface PencilRectangle {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface PencilStrokeResult {
  changed: boolean;
  selectedIds: string[];
}

export type PencilMode = "paint" | "erase";

type RectangleShape = Extract<EngravingShape, { type: "rectangle" }>;

interface EditableRectangle {
  bounds: PencilRectangle;
  index: number;
  shape: RectangleShape;
}

const EPSILON = 1e-6;

export function applyPencilStroke(
  engraving: EngravingDocumentV1,
  cells: Iterable<PencilCell>,
  mode: PencilMode,
  idForRectangle: (rectangle: PencilRectangle, index: number) => string,
): PencilStrokeResult {
  const stroke = new Set<string>();
  for (const cell of cells) {
    if (!Number.isInteger(cell.x) || !Number.isInteger(cell.y)) continue;
    if (cell.x < 0 || cell.y < 0 || cell.x >= engraving.width || cell.y >= engraving.height) continue;
    stroke.add(cellKey(cell.x, cell.y));
  }
  if (stroke.size === 0) return { changed: false, selectedIds: [] };

  const editable = engraving.shapes.flatMap((shape, index): EditableRectangle[] => {
    if (shape.type !== "rectangle" || shape.level !== engraving.activeLevel || shape.holes.length > 0) return [];
    const bounds = editableRectangleBounds(shape, engraving.width, engraving.height);
    return bounds ? [{ bounds, index, shape }] : [];
  });
  const before = new Set<string>();
  const owners = new Map<string, Set<string>>();
  for (const rectangle of editable) {
    forEachRectangleCell(rectangle.bounds, (key) => {
      before.add(key);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(rectangle.shape.id);
      owners.set(key, ids);
    });
  }

  const after = new Set(before);
  if (mode === "paint") for (const key of stroke) after.add(key);
  else for (const key of stroke) after.delete(key);
  if (sameCells(before, after)) return { changed: false, selectedIds: [] };

  const componentSource = mode === "paint" ? after : before;
  const seeds = [...stroke].filter((key) => componentSource.has(key));
  const affectedSourceCells = connectedCells(componentSource, seeds, engraving.width, engraving.height);
  if (affectedSourceCells.size === 0) return { changed: false, selectedIds: [] };

  const affectedIds = new Set<string>();
  for (const key of affectedSourceCells) {
    for (const id of owners.get(key) ?? []) affectedIds.add(id);
  }
  const replacementCells = new Set<string>();
  for (const key of affectedSourceCells) if (after.has(key)) replacementCells.add(key);
  if (mode === "paint") {
    for (const key of connectedCells(after, seeds, engraving.width, engraving.height)) replacementCells.add(key);
  }

  const removed = editable.filter((rectangle) => affectedIds.has(rectangle.shape.id));
  const insertionIndex = removed.length > 0
    ? Math.min(...removed.map((rectangle) => rectangle.index))
    : engraving.shapes.length;
  const reusableIds = new Map<string, string[]>();
  for (const rectangle of removed) {
    const key = rectangleKey(rectangle.bounds);
    const ids = reusableIds.get(key) ?? [];
    ids.push(rectangle.shape.id);
    reusableIds.set(key, ids);
  }

  const traced = traceMaximalRectangles(replacementCells);
  const replacements = traced.map((rectangle, index): RectangleShape => {
    const reusable = reusableIds.get(rectangleKey(rectangle));
    return {
      id: reusable?.shift() ?? idForRectangle(rectangle, index),
      type: "rectangle",
      level: engraving.activeLevel,
      transform: IDENTITY_MATRIX,
      holes: [],
      ...rectangle,
    };
  });
  const untouched = engraving.shapes.filter((shape) => !affectedIds.has(shape.id));
  untouched.splice(Math.min(insertionIndex, untouched.length), 0, ...replacements);
  engraving.shapes = untouched;
  return { changed: true, selectedIds: replacements.map((shape) => shape.id) };
}

export function pencilLineCells(start: PencilCell, end: PencilCell): PencilCell[] {
  let x = start.x;
  let y = start.y;
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  const sx = start.x < end.x ? 1 : -1;
  const sy = start.y < end.y ? 1 : -1;
  let error = dx - dy;
  const cells: PencilCell[] = [{ x, y }];
  while (x !== end.x || y !== end.y) {
    const previousX = x;
    const previousY = y;
    const doubled = error * 2;
    if (doubled > -dy) {
      error -= dy;
      x += sx;
    }
    if (doubled < dx) {
      error += dx;
      y += sy;
    }
    if (x !== previousX && y !== previousY) cells.push({ x, y: previousY });
    cells.push({ x, y });
  }
  return uniqueCells(cells);
}

export function traceMaximalRectangles(cells: ReadonlySet<string>): PencilRectangle[] {
  const remaining = new Set(cells);
  const orderedCells = [...remaining].map(parseCellKey).sort(compareCells);
  const rectangles: PencilRectangle[] = [];
  let seedIndex = 0;
  while (remaining.size > 0) {
    while (seedIndex < orderedCells.length) {
      const candidate = orderedCells[seedIndex];
      if (candidate && remaining.has(cellKey(candidate.x, candidate.y))) break;
      seedIndex += 1;
    }
    const seed = orderedCells[seedIndex];
    if (!seed) break;
    let availableWidth = 0;
    while (remaining.has(cellKey(seed.x + availableWidth, seed.y))) availableWidth += 1;
    let bestWidth = 1;
    let bestHeight = 1;
    let row = seed.y;
    let width = availableWidth;
    while (width > 0) {
      let rowWidth = 0;
      while (rowWidth < width && remaining.has(cellKey(seed.x + rowWidth, row))) rowWidth += 1;
      width = Math.min(width, rowWidth);
      if (width === 0) break;
      const height = row - seed.y + 1;
      const area = width * height;
      const bestArea = bestWidth * bestHeight;
      if (area > bestArea || (area === bestArea && (width > bestWidth || (width === bestWidth && height > bestHeight)))) {
        bestWidth = width;
        bestHeight = height;
      }
      row += 1;
    }
    const rectangle = { x: seed.x, y: seed.y, width: bestWidth, height: bestHeight };
    rectangles.push(rectangle);
    forEachRectangleCell(rectangle, (key) => remaining.delete(key));
  }
  return rectangles;
}

function editableRectangleBounds(shape: RectangleShape, tileWidth: number, tileHeight: number): PencilRectangle | null {
  const localCorners: Point[] = [
    [shape.x, shape.y],
    [shape.x + shape.width, shape.y],
    [shape.x + shape.width, shape.y + shape.height],
    [shape.x, shape.y + shape.height],
  ];
  const corners = localCorners.map((point) => applyMatrix(point, shape.transform));
  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  if (![left, right, top, bottom].every(isIntegerUnit)) return null;
  const expected = new Set([
    cellKey(left, top),
    cellKey(right, top),
    cellKey(right, bottom),
    cellKey(left, bottom),
  ]);
  if (!corners.every(([x, y]) => expected.has(cellKey(x, y)))) return null;
  if (left < 0 || top < 0 || right > tileWidth || bottom > tileHeight || right <= left || bottom <= top) return null;
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

function connectedCells(source: ReadonlySet<string>, seeds: string[], width: number, height: number): Set<string> {
  const visited = new Set<string>();
  const queue = seeds.filter((key) => source.has(key));
  for (let index = 0; index < queue.length; index += 1) {
    const key = queue[index];
    if (!key || visited.has(key)) continue;
    visited.add(key);
    const { x, y } = parseCellKey(key);
    for (const neighbor of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      if (neighbor[0] < 0 || neighbor[1] < 0 || neighbor[0] >= width || neighbor[1] >= height) continue;
      const neighborKey = cellKey(neighbor[0], neighbor[1]);
      if (source.has(neighborKey) && !visited.has(neighborKey)) queue.push(neighborKey);
    }
  }
  return visited;
}

function forEachRectangleCell(rectangle: PencilRectangle, visit: (key: string) => void): void {
  for (let y = rectangle.y; y < rectangle.y + rectangle.height; y += 1) {
    for (let x = rectangle.x; x < rectangle.x + rectangle.width; x += 1) visit(cellKey(x, y));
  }
}

function sameCells(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key));
}

function uniqueCells(cells: PencilCell[]): PencilCell[] {
  const seen = new Set<string>();
  return cells.filter((cell) => {
    const key = cellKey(cell.x, cell.y);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function compareCells(a: PencilCell, b: PencilCell): number {
  return a.y - b.y || a.x - b.x;
}

function rectangleKey(rectangle: PencilRectangle): string {
  return `${rectangle.x},${rectangle.y},${rectangle.width},${rectangle.height}`;
}

function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

function parseCellKey(key: string): PencilCell {
  const [x, y] = key.split(",").map(Number);
  return { x: x ?? 0, y: y ?? 0 };
}

function isIntegerUnit(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value - Math.round(value)) <= EPSILON;
}
