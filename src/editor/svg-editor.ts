import {
  cloneDocument,
  createId,
  depthColor,
  IDENTITY_MATRIX,
  multiplyMatrices,
  rotationMatrix,
  scalingMatrix,
  translateShape,
} from "../model/document";
import { shapeBounds } from "../geometry/contours";
import { isRepeatedTargetClick, shouldCloseContour } from "./close-gesture";
import { moveBezierAnchor, moveBezierHandle } from "./bezier-controls";
import type {
  BezierNode,
  ClosedContour,
  EditorTool,
  EngravingDocumentV1,
  EngravingShape,
  Matrix2D,
  Point,
} from "../model/types";

interface DragState {
  kind: "move" | "resize" | "rotate" | "draw" | "pan" | "node" | "edit-node";
  start: Point;
  before?: EngravingDocumentV1;
  handle?: string;
  nodeIndex?: number;
  bezierHandle?: "in" | "out";
  viewBox?: ViewBox;
}

interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SvgEditorStore {
  readonly value: EngravingDocumentV1;
  cancelGesture: (before: EngravingDocumentV1) => void;
  commitGesture: (before: EngravingDocumentV1) => void;
  preview: (document: EngravingDocumentV1) => void;
  subscribe: (listener: (document: EngravingDocumentV1) => void) => () => void;
  update: (mutator: (draft: EngravingDocumentV1) => void) => void;
}

export class SvgEditor {
  private document: EngravingDocumentV1;
  private tool: EditorTool = "select";
  private activeLevel = 1;
  private selectedId: string | null = null;
  private drag: DragState | null = null;
  private drawingNodes: BezierNode[] = [];
  private drawStart: Point | null = null;
  private drawCurrent: Point | null = null;
  private drawHandleCurrent: Point | null = null;
  private previousNodeClick: { point: Point; time: number } | null = null;
  private previousShapeClick: { id: string; time: number } | null = null;
  private editingPathId: string | null = null;
  private copiedShape: EngravingShape | null = null;
  private pasteCount = 0;
  private viewBox: ViewBox;
  private lastSize: string;
  private lastDocumentId: string;
  private readonly eventController = new AbortController();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly store: SvgEditorStore,
    private readonly status: HTMLElement,
    private readonly onSelectionChange: (shape: EngravingShape | null) => void,
    private readonly onToolChange: (tool: EditorTool) => void,
  ) {
    this.document = store.value;
    this.lastSize = `${this.document.width}:${this.document.height}`;
    this.lastDocumentId = this.document.id;
    this.viewBox = this.defaultViewBox();
    this.attachEvents();
    this.unsubscribe = store.subscribe((document) => {
      if (document.id !== this.lastDocumentId) {
        this.lastDocumentId = document.id;
        this.selectedId = null;
        this.editingPathId = null;
        this.drawingNodes = [];
        this.previousNodeClick = null;
        this.previousShapeClick = null;
        this.drag = null;
        this.drawStart = null;
        this.drawCurrent = null;
        this.drawHandleCurrent = null;
        this.document = document;
        this.viewBox = this.defaultViewBox();
      }
      const nextSize = `${document.width}:${document.height}`;
      if (nextSize !== this.lastSize) {
        this.lastSize = nextSize;
        this.document = document;
        this.viewBox = this.defaultViewBox();
      }
      this.document = document;
      if (this.selectedId && !document.shapes.some((shape) => shape.id === this.selectedId)) {
        this.selectedId = null;
      }
      if (this.editingPathId && !document.shapes.some((shape) => shape.id === this.editingPathId && (shape.type === "polygon" || shape.type === "path"))) {
        this.editingPathId = null;
      }
      this.render();
      this.onSelectionChange(this.selectedShape());
    });
  }

  dispose(): void {
    this.eventController.abort();
    this.unsubscribe();
  }

  setTool(tool: EditorTool): void {
    this.tool = tool;
    this.editingPathId = null;
    this.cancelDrawing();
    this.svg.dataset.tool = tool;
    this.status.textContent = tool === "select"
      ? "Select and drag shapes. Double-click polygons or Bézier shapes to edit their paths."
      : tool === "hole"
        ? "Draw a closed hole inside the selected shape. Double-click or press Enter to finish."
        : tool === "polygon" || tool === "path"
          ? "Click points; drag Bézier anchors for curves. Click the first point, double-click, or press Enter to close."
          : `Drag to create a ${tool}.`;
  }

  setActiveLevel(level: number): void {
    this.activeLevel = Math.max(1, Math.min(this.document.levels - 1, level));
  }

  setSelectedLevel(level: number): void {
    if (!this.selectedId) return;
    this.store.update((document) => {
      const shape = document.shapes.find((candidate) => candidate.id === this.selectedId);
      if (shape) shape.level = level;
    });
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const id = this.selectedId;
    this.store.update((document) => {
      document.shapes = document.shapes.filter((shape) => shape.id !== id);
    });
    this.selectedId = null;
  }

  duplicateSelected(): void {
    const selected = this.selectedShape();
    if (!selected) return;
    this.store.update((document) => {
      const clone = structuredClone(selected);
      clone.id = createId();
      translateShape(clone, 1, 1);
      document.shapes.push(clone);
      this.selectedId = clone.id;
    });
  }

  copySelected(): void {
    const selected = this.selectedShape();
    if (!selected) return;
    this.copiedShape = structuredClone(selected);
    this.pasteCount = 0;
    this.status.textContent = `Copied ${shapeLabel(selected)}.`;
  }

  pasteCopied(): void {
    if (!this.copiedShape) return;
    this.pasteCount += 1;
    const clone = structuredClone(this.copiedShape);
    clone.id = createId();
    translateShape(clone, this.pasteCount, this.pasteCount);
    this.selectedId = clone.id;
    this.editingPathId = null;
    this.store.update((document) => document.shapes.push(clone));
    this.returnToSelect();
    this.status.textContent = `Pasted ${shapeLabel(clone)}.`;
  }

  finishCurrentPath(): void {
    this.finishDrawing();
  }

  cancelCurrentAction(): void {
    if (this.editingPathId) {
      this.editingPathId = null;
      this.status.textContent = "Select and drag shapes. Double-click polygons or Bézier shapes to edit their paths.";
      this.render();
    } else {
      this.cancelDrawing();
    }
  }

  resetView(): void {
    this.viewBox = this.defaultViewBox();
    this.render();
  }

  setSelectedShape(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id && this.document.shapes.some((shape) => shape.id === id) ? id : null;
    this.editingPathId = null;
    this.render();
  }

  private attachEvents(): void {
    const signal = this.eventController.signal;
    this.svg.addEventListener("pointerdown", (event) => this.pointerDown(event), { signal });
    this.svg.addEventListener("pointermove", (event) => this.pointerMove(event), { signal });
    this.svg.addEventListener("pointerup", (event) => this.pointerUp(event), { signal });
    this.svg.addEventListener("pointercancel", () => this.cancelGesture(), { signal });
    this.svg.addEventListener("dblclick", (event) => {
      if (this.tool === "polygon" || this.tool === "path" || this.tool === "hole") {
        event.preventDefault();
        if (this.drawingNodes.length > 3) this.drawingNodes.pop();
        this.finishDrawing();
      } else if (this.tool === "select") {
        const shapeElement = (event.target as SVGElement).closest<SVGElement>("[data-shape-id]");
        if (shapeElement?.dataset.shapeId) this.enterPathEdit(shapeElement.dataset.shapeId);
      }
    }, { signal });
    this.svg.addEventListener("wheel", (event) => this.zoom(event), { passive: false, signal });
  }

  private pointerDown(event: PointerEvent): void {
    const point = this.toDocumentPoint(event, !event.altKey);
    const rawPoint = this.toDocumentPoint(event, false);
    if (event.button === 1 || event.button === 2 || event.shiftKey && this.tool === "select") {
      event.preventDefault();
      this.drag = { kind: "pan", start: rawPoint, viewBox: { ...this.viewBox } };
      this.svg.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;

    const target = event.target as SVGElement;
    const bezierHandle = target.dataset.bezierHandle;
    if (this.tool === "select" && bezierHandle && this.editingPathId) {
      const [nodeIndex, handle] = bezierHandle.split(":");
      if ((handle === "in" || handle === "out") && nodeIndex !== undefined) {
        this.drag = {
          kind: "edit-node",
          start: point,
          before: cloneDocument(this.document),
          nodeIndex: Number(nodeIndex),
          bezierHandle: handle,
        };
        this.svg.setPointerCapture(event.pointerId);
        return;
      }
    }
    const editNode = target.dataset.editNode;
    if (this.tool === "select" && editNode !== undefined && this.editingPathId) {
      this.drag = {
        kind: "edit-node",
        start: point,
        before: cloneDocument(this.document),
        nodeIndex: Number(editNode),
      };
      this.svg.setPointerCapture(event.pointerId);
      return;
    }
    const handle = target.dataset.handle;
    if (this.tool === "select" && handle && this.selectedId) {
      this.drag = {
        kind: handle === "rotate" ? "rotate" : "resize",
        start: point,
        before: cloneDocument(this.document),
        handle,
      };
      this.svg.setPointerCapture(event.pointerId);
      return;
    }

    if (this.tool === "select") {
      const shapeElement = target.closest<SVGElement>("[data-shape-id]");
      const id = shapeElement?.dataset.shapeId ?? null;
      const now = performance.now();
      if (id && isRepeatedTargetClick(this.previousShapeClick, id, now)) {
        this.previousShapeClick = null;
        this.enterPathEdit(id);
        return;
      }
      this.previousShapeClick = id ? { id, time: now } : null;
      if (id !== this.editingPathId) this.editingPathId = null;
      this.selectedId = id;
      this.render();
      this.onSelectionChange(this.selectedShape());
      if (id) {
        this.drag = {
          kind: "move",
          start: point,
          before: cloneDocument(this.document),
        };
        this.svg.setPointerCapture(event.pointerId);
      }
      return;
    }

    if (this.tool === "rectangle" || this.tool === "ellipse") {
      this.drag = { kind: "draw", start: point };
      this.drawStart = point;
      this.drawCurrent = point;
      this.svg.setPointerCapture(event.pointerId);
      this.render();
      return;
    }

    if (this.tool === "hole" && !this.selectedId) {
      this.status.textContent = "Select a filled shape before adding a hole.";
      return;
    }
    this.drag = { kind: "node", start: point };
    this.drawCurrent = point;
    this.drawHandleCurrent = rawPoint;
    this.svg.setPointerCapture(event.pointerId);
  }

  private pointerMove(event: PointerEvent): void {
    if (!this.drag) return;
    const point = this.toDocumentPoint(event, !event.altKey);
    const rawPoint = this.toDocumentPoint(event, false);
    if (this.drag.kind === "pan" && this.drag.viewBox) {
      this.viewBox.x = this.drag.viewBox.x - (rawPoint[0] - this.drag.start[0]);
      this.viewBox.y = this.drag.viewBox.y - (rawPoint[1] - this.drag.start[1]);
      this.render();
      return;
    }
    if (this.drag.kind === "draw" || this.drag.kind === "node") {
      this.drawCurrent = point;
      this.drawHandleCurrent = rawPoint;
      this.render();
      return;
    }
    if (!this.drag.before || !this.selectedId) return;
    const draft = cloneDocument(this.drag.before);
    const shape = draft.shapes.find((candidate) => candidate.id === this.selectedId);
    if (!shape) return;
    if (this.drag.kind === "edit-node") {
      if (this.drag.nodeIndex === undefined) return;
      const localPoint = transformPoint(
        this.drag.bezierHandle ? rawPoint : point,
        invertMatrix(shape.transform),
      );
      if (shape.type === "polygon") {
        shape.points[this.drag.nodeIndex] = localPoint;
      } else if (shape.type === "path") {
        const node = shape.contour.nodes[this.drag.nodeIndex];
        if (!node) return;
        if (this.drag.bezierHandle) {
          moveBezierHandle(node, this.drag.bezierHandle, localPoint, !event.altKey);
        } else {
          moveBezierAnchor(node, localPoint);
        }
      }
    } else if (this.drag.kind === "move") {
      translateShape(shape, point[0] - this.drag.start[0], point[1] - this.drag.start[1]);
    } else {
      const original = this.drag.before.shapes.find((candidate) => candidate.id === this.selectedId);
      if (!original) return;
      const bounds = shapeBounds(original);
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;
      if (this.drag.kind === "rotate") {
        const startAngle = Math.atan2(this.drag.start[1] - centerY, this.drag.start[0] - centerX);
        const angle = Math.atan2(point[1] - centerY, point[0] - centerX) - startAngle;
        shape.transform = multiplyMatrices(rotationMatrix(angle, centerX, centerY), original.transform);
      } else {
        const handle = this.drag.handle ?? "se";
        const anchorX = handle.includes("w") ? bounds.maxX : bounds.minX;
        const anchorY = handle.includes("n") ? bounds.maxY : bounds.minY;
        const startWidth = Math.max(0.001, Math.abs(this.drag.start[0] - anchorX));
        const startHeight = Math.max(0.001, Math.abs(this.drag.start[1] - anchorY));
        const scaleX = Math.max(0.02, Math.abs(point[0] - anchorX) / startWidth);
        const scaleY = Math.max(0.02, Math.abs(point[1] - anchorY) / startHeight);
        shape.transform = multiplyMatrices(
          scalingMatrix(scaleX, scaleY, anchorX, anchorY),
          original.transform,
        );
      }
    }
    this.store.preview(draft);
  }

  private pointerUp(event: PointerEvent): void {
    if (!this.drag) return;
    const point = this.toDocumentPoint(event, !event.altKey);
    if (this.drag.kind === "draw" && this.drawStart) {
      this.createPrimitive(this.drawStart, point);
    } else if (this.drag.kind === "node") {
      const isBezier = this.tool === "path" || this.tool === "hole";
      const handlePoint = isBezier ? this.toDocumentPoint(event, false) : point;
      const dx = handlePoint[0] - this.drag.start[0];
      const dy = handlePoint[1] - this.drag.start[1];
      const now = performance.now();
      if (shouldCloseContour(this.drawingNodes, this.drag.start, this.previousNodeClick, now)) {
        this.finishDrawing();
        this.svg.releasePointerCapture(event.pointerId);
        this.drag = null;
        return;
      }
      this.drawingNodes.push({
        point: this.drag.start,
        in: isBezier ? [this.drag.start[0] - dx, this.drag.start[1] - dy] : this.drag.start,
        out: isBezier ? [this.drag.start[0] + dx, this.drag.start[1] + dy] : this.drag.start,
      });
      this.previousNodeClick = { point: this.drag.start, time: now };
      this.drawCurrent = null;
      this.drawHandleCurrent = null;
      this.render();
    } else if (this.drag.before && (this.drag.kind === "move" || this.drag.kind === "resize" || this.drag.kind === "rotate" || this.drag.kind === "edit-node")) {
      this.store.commitGesture(this.drag.before);
    }
    this.svg.releasePointerCapture(event.pointerId);
    this.drag = null;
    this.drawStart = null;
    this.drawCurrent = null;
    this.drawHandleCurrent = null;
    this.render();
  }

  private createPrimitive(start: Point, end: Point): void {
    const x = Math.min(start[0], end[0]);
    const y = Math.min(start[1], end[1]);
    const width = Math.abs(end[0] - start[0]);
    const height = Math.abs(end[1] - start[1]);
    if (width < 0.05 || height < 0.05) return;
    const common = {
      id: createId(),
      level: this.activeLevel,
      transform: IDENTITY_MATRIX,
      holes: [] as ClosedContour[],
    };
    const shape: EngravingShape = this.tool === "ellipse"
      ? { ...common, type: "ellipse", cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
      : { ...common, type: "rectangle", x, y, width, height };
    this.store.update((document) => document.shapes.push(shape));
    this.selectedId = shape.id;
  }

  private finishDrawing(): void {
    if (this.drawingNodes.length < 3) {
      this.cancelDrawing();
      return;
    }
    if (this.tool === "hole" && this.selectedId) {
      const selectedId = this.selectedId;
      const selected = this.document.shapes.find((shape) => shape.id === selectedId);
      if (!selected) return;
      const inverse = invertMatrix(selected.transform);
      const contour: ClosedContour = {
        nodes: this.drawingNodes.map((node) => ({
          point: transformPoint(node.point, inverse),
          in: transformPoint(node.in, inverse),
          out: transformPoint(node.out, inverse),
        })),
      };
      this.store.update((document) => {
        document.shapes.find((shape) => shape.id === selectedId)?.holes.push(contour);
      });
    } else {
      const common = {
        id: createId(),
        level: this.activeLevel,
        transform: IDENTITY_MATRIX,
        holes: [] as ClosedContour[],
      };
      const shape: EngravingShape = this.tool === "polygon"
        ? { ...common, type: "polygon", points: this.drawingNodes.map((node) => node.point) }
        : { ...common, type: "path", contour: { nodes: structuredClone(this.drawingNodes) } };
      this.store.update((document) => document.shapes.push(shape));
      this.selectedId = shape.id;
    }
    this.cancelDrawing();
    this.returnToSelect();
  }

  private returnToSelect(): void {
    this.tool = "select";
    this.editingPathId = null;
    this.svg.dataset.tool = "select";
    this.status.textContent = "Select and drag shapes. Double-click polygons or Bézier shapes to edit their paths.";
    this.onToolChange("select");
    this.onSelectionChange(this.selectedShape());
    this.render();
  }

  private cancelDrawing(): void {
    this.drawingNodes = [];
    this.previousNodeClick = null;
    this.drawCurrent = null;
    this.drawStart = null;
    this.drag = null;
    this.render();
  }

  private cancelGesture(): void {
    if (this.drag?.before) this.store.cancelGesture(this.drag.before);
    this.cancelDrawing();
  }

  private zoom(event: WheelEvent): void {
    event.preventDefault();
    const factor = Math.exp(event.deltaY * 0.001);
    const nextWidth = Math.max(2, Math.min(this.document.width * 8, this.viewBox.width * factor));
    const nextHeight = nextWidth * (this.viewBox.height / this.viewBox.width);
    const centerX = this.viewBox.x + this.viewBox.width / 2;
    const centerY = this.viewBox.y + this.viewBox.height / 2;
    this.viewBox = {
      x: centerX - nextWidth / 2,
      y: centerY - nextHeight / 2,
      width: nextWidth,
      height: nextHeight,
    };
    this.render();
  }

  private render(): void {
    this.svg.setAttribute("viewBox", `${this.viewBox.x} ${this.viewBox.y} ${this.viewBox.width} ${this.viewBox.height}`);
    const strokeWidth = this.viewBox.width / Math.max(this.svg.clientWidth, 400);
    const shapeMarkup = this.document.shapes.map((shape) => {
      const selected = shape.id === this.selectedId ? " selected" : "";
      return `<path class="engraving-shape${selected}" data-shape-id="${shape.id}" d="${shapePath(shape)}" transform="${matrixAttribute(shape.transform)}" fill="${depthColor(shape.level, this.document.levels, this.document.invert)}" fill-rule="evenodd"/>`;
    }).join("");
    const draftMarkup = this.draftMarkup();
    const selectionMarkup = this.selectionMarkup(strokeWidth);
    const gridMarkup = this.document.showGrid ? this.gridMarkup(strokeWidth) : "";
    this.svg.innerHTML = `
      <rect class="editor-paper-shadow" x="0" y="0" width="${this.document.width}" height="${this.document.height}"/>
      <rect class="editor-paper" x="0" y="0" width="${this.document.width}" height="${this.document.height}" style="fill:${depthColor(0, this.document.levels, this.document.invert)}"/>
      <g class="shape-layer">${shapeMarkup}</g>
      ${gridMarkup}
      ${draftMarkup}
      ${selectionMarkup}
      <rect class="tile-border" x="0" y="0" width="${this.document.width}" height="${this.document.height}" vector-effect="non-scaling-stroke"/>
    `;
  }

  private gridMarkup(strokeWidth: number): string {
    const verticalLines = Array.from(
      { length: Math.max(0, this.document.width - 1) },
      (_, index) => `<line x1="${index + 1}" y1="0" x2="${index + 1}" y2="${this.document.height}"/>`,
    ).join("");
    const horizontalLines = Array.from(
      { length: Math.max(0, this.document.height - 1) },
      (_, index) => `<line x1="0" y1="${index + 1}" x2="${this.document.width}" y2="${index + 1}"/>`,
    ).join("");

    return `<g class="editor-grid" fill="none" stroke="rgba(99,116,136,.5)" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke">${verticalLines}${horizontalLines}</g>`;
  }

  private draftMarkup(): string {
    if (this.drawStart && this.drawCurrent && (this.tool === "rectangle" || this.tool === "ellipse")) {
      const x = Math.min(this.drawStart[0], this.drawCurrent[0]);
      const y = Math.min(this.drawStart[1], this.drawCurrent[1]);
      const width = Math.abs(this.drawCurrent[0] - this.drawStart[0]);
      const height = Math.abs(this.drawCurrent[1] - this.drawStart[1]);
      return this.tool === "ellipse"
        ? `<ellipse class="draft-shape" cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}"/>`
        : `<rect class="draft-shape" x="${x}" y="${y}" width="${width}" height="${height}"/>`;
    }
    if (this.drawingNodes.length || this.drawCurrent) {
      const nodes = [...this.drawingNodes];
      if (this.drawCurrent) {
        if ((this.tool === "path" || this.tool === "hole") && this.drag?.kind === "node" && this.drawHandleCurrent) {
          const dx = this.drawHandleCurrent[0] - this.drag.start[0];
          const dy = this.drawHandleCurrent[1] - this.drag.start[1];
          nodes.push({
            point: this.drag.start,
            in: [this.drag.start[0] - dx, this.drag.start[1] - dy],
            out: [this.drag.start[0] + dx, this.drag.start[1] + dy],
          });
        } else {
          nodes.push({ point: this.drawCurrent, in: this.drawCurrent, out: this.drawCurrent });
        }
      }
      const anchors = this.drawingNodes.map((node, index) => `<circle class="${index === 0 ? "first-anchor" : ""}" cx="${node.point[0]}" cy="${node.point[1]}" r="${index === 0 ? ".18" : ".13"}"/>`).join("");
      if (this.tool === "path" || this.tool === "hole") {
        const controls = nodes.map((node) => `<line x1="${node.in[0]}" y1="${node.in[1]}" x2="${node.out[0]}" y2="${node.out[1]}"/>`).join("");
        return `<g class="draft-path bezier-draft"><path d="${openContourPath(nodes)}"/>${controls}${anchors}</g>`;
      }
      const points = nodes.map((node) => node.point.map(format).join(",")).join(" ");
      return `<g class="draft-path"><polyline points="${points}"/>${anchors}</g>`;
    }
    return "";
  }

  private selectionMarkup(strokeWidth: number): string {
    const selected = this.selectedShape();
    if (!selected) return "";
    if ((selected.type === "polygon" || selected.type === "path") && selected.id === this.editingPathId) {
      return this.pathEditMarkup(selected, strokeWidth);
    }
    const bounds = shapeBounds(selected);
    const size = Math.max(0.12, strokeWidth * 5);
    const rotateY = bounds.minY - size * 4;
    const handles = [
      ["nw", bounds.minX, bounds.minY],
      ["ne", bounds.maxX, bounds.minY],
      ["sw", bounds.minX, bounds.maxY],
      ["se", bounds.maxX, bounds.maxY],
    ].map(([name, x, y]) => `<rect data-handle="${name}" x="${Number(x) - size}" y="${Number(y) - size}" width="${size * 2}" height="${size * 2}"/>`).join("");
    return `<g class="selection-overlay">
      <rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.maxX - bounds.minX}" height="${bounds.maxY - bounds.minY}" vector-effect="non-scaling-stroke"/>
      <line x1="${(bounds.minX + bounds.maxX) / 2}" y1="${bounds.minY}" x2="${(bounds.minX + bounds.maxX) / 2}" y2="${rotateY}" vector-effect="non-scaling-stroke"/>
      ${handles}
      <circle data-handle="rotate" cx="${(bounds.minX + bounds.maxX) / 2}" cy="${rotateY}" r="${size * 1.25}"/>
    </g>`;
  }

  private pathEditMarkup(
    selected: Extract<EngravingShape, { type: "polygon" | "path" }>,
    strokeWidth: number,
  ): string {
    if (selected.type === "polygon") {
      const points = selected.points.map((point) => transformPoint(point, selected.transform));
      const path = points.map((point) => `${format(point[0])},${format(point[1])}`).join(" ");
      const size = Math.max(0.14, strokeWidth * 5.5);
      const nodes = points.map((point, index) => `<circle data-edit-node="${index}" cx="${point[0]}" cy="${point[1]}" r="${size}"/>`).join("");
      return `<g class="path-edit-overlay">
        <polygon points="${path}" vector-effect="non-scaling-stroke"/>
        ${nodes}
      </g>`;
    }
    const size = Math.max(0.14, strokeWidth * 5.5);
    const outline = shapePath(selected);
    const controls = selected.contour.nodes.map((node, index) => {
      const anchor = transformPoint(node.point, selected.transform);
      const inHandle = transformPoint(node.in, selected.transform);
      const outHandle = transformPoint(node.out, selected.transform);
      const displayIn = pointDistance(anchor, inHandle) < 1e-6
        ? [anchor[0] - size * 2.4, anchor[1]] as Point
        : inHandle;
      const displayOut = pointDistance(anchor, outHandle) < 1e-6
        ? [anchor[0] + size * 2.4, anchor[1]] as Point
        : outHandle;
      return `<g class="bezier-node-controls">
        <line x1="${displayIn[0]}" y1="${displayIn[1]}" x2="${displayOut[0]}" y2="${displayOut[1]}" vector-effect="non-scaling-stroke"/>
        <circle class="bezier-handle" data-bezier-handle="${index}:in" cx="${displayIn[0]}" cy="${displayIn[1]}" r="${size * .72}"/>
        <circle class="bezier-handle" data-bezier-handle="${index}:out" cx="${displayOut[0]}" cy="${displayOut[1]}" r="${size * .72}"/>
        <circle class="bezier-anchor" data-edit-node="${index}" cx="${anchor[0]}" cy="${anchor[1]}" r="${size}"/>
      </g>`;
    }).join("");
    return `<g class="path-edit-overlay bezier-edit-overlay">
      <path d="${outline}" transform="${matrixAttribute(selected.transform)}" vector-effect="non-scaling-stroke"/>
      ${controls}
    </g>`;
  }

  private selectedShape(): EngravingShape | null {
    return this.document.shapes.find((shape) => shape.id === this.selectedId) ?? null;
  }

  private enterPathEdit(id: string): void {
    const shape = this.document.shapes.find((candidate) => candidate.id === id);
    if (shape?.type !== "polygon" && shape?.type !== "path") return;
    this.selectedId = id;
    this.editingPathId = id;
    this.drag = null;
    this.status.textContent = shape.type === "path"
      ? "Editing Bézier path. Drag anchors or tangent handles; hold Alt to break handle symmetry."
      : "Editing polygon vertices. Drag anchors to reshape; press Escape to finish.";
    this.render();
    this.onSelectionChange(shape);
  }

  private toDocumentPoint(event: MouseEvent, snap: boolean): Point {
    const point = this.svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const matrix = this.svg.getScreenCTM()?.inverse();
    const transformed = matrix ? point.matrixTransform(matrix) : point;
    return snap
      ? [Math.round(transformed.x), Math.round(transformed.y)]
      : [transformed.x, transformed.y];
  }

  private defaultViewBox(): ViewBox {
    const margin = Math.max(this.document.width, this.document.height) * 0.08;
    return {
      x: -margin,
      y: -margin,
      width: this.document.width + margin * 2,
      height: this.document.height + margin * 2,
    };
  }
}

function shapePath(shape: EngravingShape): string {
  let outer: string;
  if (shape.type === "rectangle") {
    outer = `M ${shape.x} ${shape.y} H ${shape.x + shape.width} V ${shape.y + shape.height} H ${shape.x} Z`;
  } else if (shape.type === "ellipse") {
    const k = 0.552284749831;
    outer = [
      `M ${shape.cx + shape.rx} ${shape.cy}`,
      `C ${shape.cx + shape.rx} ${shape.cy + shape.ry * k} ${shape.cx + shape.rx * k} ${shape.cy + shape.ry} ${shape.cx} ${shape.cy + shape.ry}`,
      `C ${shape.cx - shape.rx * k} ${shape.cy + shape.ry} ${shape.cx - shape.rx} ${shape.cy + shape.ry * k} ${shape.cx - shape.rx} ${shape.cy}`,
      `C ${shape.cx - shape.rx} ${shape.cy - shape.ry * k} ${shape.cx - shape.rx * k} ${shape.cy - shape.ry} ${shape.cx} ${shape.cy - shape.ry}`,
      `C ${shape.cx + shape.rx * k} ${shape.cy - shape.ry} ${shape.cx + shape.rx} ${shape.cy - shape.ry * k} ${shape.cx + shape.rx} ${shape.cy} Z`,
    ].join(" ");
  } else if (shape.type === "polygon") {
    outer = `M ${shape.points.map((point) => `${point[0]} ${point[1]}`).join(" L ")} Z`;
  } else {
    outer = contourPath(shape.contour);
  }
  return [outer, ...shape.holes.map(contourPath)].join(" ");
}

function contourPath(contour: ClosedContour): string {
  const first = contour.nodes[0];
  if (!first) return "";
  const commands = [`M ${first.point[0]} ${first.point[1]}`];
  for (let index = 0; index < contour.nodes.length; index += 1) {
    const current = contour.nodes[index];
    const next = contour.nodes[(index + 1) % contour.nodes.length];
    if (!current || !next) continue;
    commands.push(`C ${current.out[0]} ${current.out[1]} ${next.in[0]} ${next.in[1]} ${next.point[0]} ${next.point[1]}`);
  }
  commands.push("Z");
  return commands.join(" ");
}

function openContourPath(nodes: BezierNode[]): string {
  const first = nodes[0];
  if (!first) return "";
  const commands = [`M ${first.point[0]} ${first.point[1]}`];
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const current = nodes[index];
    const next = nodes[index + 1];
    if (!current || !next) continue;
    commands.push(`C ${current.out[0]} ${current.out[1]} ${next.in[0]} ${next.in[1]} ${next.point[0]} ${next.point[1]}`);
  }
  return commands.join(" ");
}

function matrixAttribute(matrix: Matrix2D): string {
  return `matrix(${matrix.join(" ")})`;
}

function invertMatrix(matrix: Matrix2D): Matrix2D {
  const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
  if (Math.abs(determinant) < 1e-10) return IDENTITY_MATRIX;
  return [
    matrix[3] / determinant,
    -matrix[1] / determinant,
    -matrix[2] / determinant,
    matrix[0] / determinant,
    (matrix[2] * matrix[5] - matrix[3] * matrix[4]) / determinant,
    (matrix[1] * matrix[4] - matrix[0] * matrix[5]) / determinant,
  ];
}

function transformPoint(point: Point, matrix: Matrix2D): Point {
  return [
    matrix[0] * point[0] + matrix[2] * point[1] + matrix[4],
    matrix[1] * point[0] + matrix[3] * point[1] + matrix[5],
  ];
}

function pointDistance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function format(value: number): string {
  return Number(value.toFixed(3)).toString();
}

function shapeLabel(shape: EngravingShape): string {
  return shape.type === "path" ? "Bézier shape" : shape.type;
}
