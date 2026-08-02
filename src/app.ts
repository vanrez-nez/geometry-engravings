import "./style.css";
import { SvgEditor } from "./editor/svg-editor";
import { HotkeyManager } from "./editor/hotkey-manager";
import { exportResolvedSvg, downloadText } from "./export/svg";
import { depthColor, remapLevels } from "./model/document";
import { DocumentStore } from "./model/store";
import type {
  ClosedContour,
  EditorTool,
  EngravingDocumentV1,
  EngravingProjectV2,
  EngravingShape,
  Matrix2D,
} from "./model/types";
import { EngravingPreview } from "./scene/main";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing #app root element");

app.innerHTML = `
  <main class="workspace">
    <section class="editor-panel" aria-label="Engraving editor">
      <header class="app-header">
        <div>
          <p class="eyebrow">Vector relief studio</p>
          <h1>Geometry Engravings</h1>
        </div>
        <div class="file-actions">
          <button type="button" data-action="new">New</button>
          <button type="button" data-action="import">Import</button>
          <button type="button" data-action="export-project">Project</button>
          <button type="button" class="primary" data-action="export-svg">Export SVG</button>
          <input class="visually-hidden" id="project-import" type="file" accept="application/json,.json"/>
        </div>
      </header>

      <div class="document-controls control-strip">
        <label class="name-control">Name <input id="engraving-name" type="text" maxlength="80"/></label>
        <label>Width <input id="document-width" type="number" min="1" max="256" step="1"/></label>
        <label>Height <input id="document-height" type="number" min="1" max="256" step="1"/></label>
        <label>Levels <input id="document-levels" type="number" min="2" max="32" step="1"/></label>
        <label class="check-control"><input id="show-grid" type="checkbox"/> Grid</label>
        <label class="check-control"><input id="wrap-x" type="checkbox"/> Wrap X</label>
        <label class="check-control"><input id="wrap-y" type="checkbox"/> Wrap Y</label>
        <span class="strip-spacer"></span>
        <button type="button" title="Undo (⌘Z)" data-action="undo">↶</button>
        <button type="button" title="Redo (⇧⌘Z)" data-action="redo">↷</button>
        <button type="button" title="Reset editor view" data-action="reset-view">Fit</button>
      </div>

      <div class="editor-body">
        <nav class="tool-rail" aria-label="Drawing tools">
          <button class="active" type="button" data-tool="select" title="Select (V)">↖</button>
          <button type="button" data-tool="rectangle" title="Rectangle (R)">□</button>
          <button type="button" data-tool="ellipse" title="Ellipse (O)">○</button>
          <button type="button" data-tool="polygon" title="Polygon (P)">⬠</button>
          <button type="button" data-tool="path" title="Bézier shape (B)">⌁</button>
          <span class="rail-divider"></span>
          <button type="button" data-tool="hole" title="Add hole to selected shape">◉</button>
        </nav>
        <div class="svg-stage">
          <svg id="engraving-editor" role="application" aria-label="SVG engraving canvas" data-tool="select"></svg>
          <div class="editor-hint" id="editor-status"></div>
        </div>
      </div>

      <footer class="depth-footer">
        <span>Engraving level</span>
        <div id="depth-palette" class="depth-palette"></div>
        <label id="selected-level-control" class="selected-level hidden">
          Selected <select id="selected-level"></select>
        </label>
      </footer>
    </section>

    <section class="preview-panel" aria-label="Three dimensional preview">
      <canvas id="preview-canvas"></canvas>
      <div class="preview-heading">
        <p class="eyebrow">Contour mesh preview</p>
        <h2>Relief plane</h2>
      </div>
      <aside class="preview-controls">
        <label>Repeat X <input id="repeat-x" type="number" min="1" max="8" step="1"/></label>
        <label>Repeat Y <input id="repeat-y" type="number" min="1" max="8" step="1"/></label>
        <label>Cut depth <input id="engraving-depth" type="number" min="0.001" max="100" step="0.05"/></label>
        <label>Slab <input id="slab-thickness" type="number" min="0.01" max="200" step="0.05"/></label>
        <label>Tolerance <input id="curve-tolerance" type="number" min="0.005" max="1" step="0.005"/></label>
        <label class="preview-check"><span>Wireframe</span><input id="wireframe" type="checkbox"/></label>
        <div class="control-divider"></div>
        <p class="control-label">Light position</p>
        <label>Light X <input id="light-x" type="number" min="-100" max="100" step="1"/></label>
        <label>Light Y <input id="light-y" type="number" min="-100" max="100" step="1"/></label>
        <label>Light Z <input id="light-z" type="number" min="-100" max="100" step="1"/></label>
      </aside>
      <div id="mesh-stats" class="mesh-stats">Resolving contours…</div>
      <aside class="engraving-browser" aria-label="Engravings">
        <header>
          <div>
            <p class="eyebrow">Document</p>
            <h3>Engravings</h3>
          </div>
          <div class="engraving-actions">
            <button type="button" data-action="add-engraving" title="Add engraving" aria-label="Add engraving">+</button>
            <button type="button" data-action="delete-engraving" title="Delete active engraving" aria-label="Delete active engraving">−</button>
          </div>
        </header>
        <div id="engraving-list" class="engraving-list"></div>
      </aside>
    </section>
  </main>
`;

const store = new DocumentStore();
const svg = required<SVGSVGElement>("#engraving-editor");
const editorStatus = required<HTMLElement>("#editor-status");
const selectedLevelControl = required<HTMLElement>("#selected-level-control");
const selectedLevel = required<HTMLSelectElement>("#selected-level");
const editor = new SvgEditor(svg, store, editorStatus, (shape) => {
  selectedLevelControl.classList.toggle("hidden", !shape);
  if (shape) selectedLevel.value = String(shape.level);
}, syncToolButton);
editor.setTool("select");
const preview = new EngravingPreview(
  required<HTMLCanvasElement>("#preview-canvas"),
  required<HTMLElement>("#mesh-stats"),
);

let activeLevel = 1;
let paletteLevels = 0;

for (const button of app.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
  button.addEventListener("click", () => {
    activateTool(button.dataset.tool as EditorTool);
  });
}

const hotkeys = new HotkeyManager();
hotkeys.bind("mod+c", () => editor.copySelected());
hotkeys.bind("mod+v", () => editor.pasteCopied());
hotkeys.bind(["backspace", "delete"], () => editor.deleteSelected());
hotkeys.bind("mod+z", () => store.undo());
hotkeys.bind(["mod+shift+z", "mod+y"], () => store.redo());
hotkeys.bind("mod+d", () => editor.duplicateSelected());
hotkeys.bind("enter", () => editor.finishCurrentPath());
hotkeys.bind("escape", () => editor.cancelCurrentAction());

const toolShortcuts: Record<string, EditorTool> = {
  v: "select",
  r: "rectangle",
  o: "ellipse",
  p: "polygon",
  b: "path",
  h: "hole",
};
for (const [shortcut, tool] of Object.entries(toolShortcuts)) {
  hotkeys.bind(shortcut, () => activateTool(tool));
}

bindAction("new", () => {
  if (window.confirm("Start a new engraving document? The current draft can still be exported first.")) {
    store.reset();
    editor.resetView();
  }
});
bindAction("undo", () => store.undo());
bindAction("redo", () => store.redo());
bindAction("reset-view", () => editor.resetView());
bindAction("add-engraving", () => store.addEngraving());
bindAction("delete-engraving", () => store.deleteActiveEngraving());
bindAction("export-project", () => {
  downloadText(
    "engraving-project.json",
    `${JSON.stringify(store.projectValue, null, 2)}\n`,
    "application/json",
  );
});
bindAction("export-svg", () => {
  downloadText("engraving-tile.svg", exportResolvedSvg(store.value), "image/svg+xml");
});
bindAction("import", () => required<HTMLInputElement>("#project-import").click());

required<HTMLInputElement>("#project-import").addEventListener("change", async (event) => {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    store.import(await file.text());
    editorStatus.textContent = `Imported ${file.name}`;
  } catch (error) {
    editorStatus.textContent = error instanceof Error ? error.message : "Unable to import project.";
  } finally {
    input.value = "";
  }
});

selectedLevel.addEventListener("change", () => editor.setSelectedLevel(Number(selectedLevel.value)));
required<HTMLInputElement>("#engraving-name").addEventListener("change", (event) => {
  const name = (event.currentTarget as HTMLInputElement).value.trim();
  store.update((document) => { document.name = name || "Untitled engraving"; });
});

bindNumber("#document-width", (value) => store.update((document) => { document.width = value; }));
bindNumber("#document-height", (value) => store.update((document) => { document.height = value; }));
bindNumber("#document-levels", (value) => store.update((document) => remapLevels(document, value)));
bindCheckbox("#show-grid", (checked) => store.update((document) => { document.showGrid = checked; }));
bindCheckbox("#wrap-x", (checked) => store.update((document) => { document.wrapX = checked; }));
bindCheckbox("#wrap-y", (checked) => store.update((document) => { document.wrapY = checked; }));
bindNumber("#repeat-x", (value) => store.update((document) => { document.preview.repeatX = value; }));
bindNumber("#repeat-y", (value) => store.update((document) => { document.preview.repeatY = value; }));
bindNumber("#engraving-depth", (value) => store.update((document) => { document.preview.engravingDepth = value; }));
bindNumber("#slab-thickness", (value) => store.update((document) => { document.preview.slabThickness = value; }));
bindNumber("#curve-tolerance", (value) => store.update((document) => { document.preview.curveTolerance = value; }));
bindCheckbox("#wireframe", (checked) => store.update((document) => { document.preview.wireframe = checked; }));
bindNumber("#light-x", (value) => store.update((document) => { document.preview.lightPosition.x = value; }));
bindNumber("#light-y", (value) => store.update((document) => { document.preview.lightPosition.y = value; }));
bindNumber("#light-z", (value) => store.update((document) => { document.preview.lightPosition.z = value; }));

store.subscribe((document, project) => {
  setTextValue("#engraving-name", document.name);
  setControlValue("#document-width", document.width);
  setControlValue("#document-height", document.height);
  setControlValue("#document-levels", document.levels);
  setCheckboxValue("#show-grid", document.showGrid);
  setCheckboxValue("#wrap-x", document.wrapX);
  setCheckboxValue("#wrap-y", document.wrapY);
  setControlValue("#repeat-x", document.preview.repeatX);
  setControlValue("#repeat-y", document.preview.repeatY);
  setControlValue("#engraving-depth", document.preview.engravingDepth);
  setControlValue("#slab-thickness", document.preview.slabThickness);
  setControlValue("#curve-tolerance", document.preview.curveTolerance);
  setCheckboxValue("#wireframe", document.preview.wireframe);
  setControlValue("#light-x", document.preview.lightPosition.x);
  setControlValue("#light-y", document.preview.lightPosition.y);
  setControlValue("#light-z", document.preview.lightPosition.z);
  activeLevel = document.activeLevel;
  editor.setActiveLevel(activeLevel);
  if (paletteLevels !== document.levels) renderDepthPalette(document.levels, true);
  else renderDepthPalette(document.levels);
  renderEngravingBrowser(project);
  preview.setDocument(document);
  const undo = required<HTMLButtonElement>("[data-action='undo']");
  const redo = required<HTMLButtonElement>("[data-action='redo']");
  undo.disabled = !store.canUndo;
  redo.disabled = !store.canRedo;
  required<HTMLButtonElement>("[data-action='delete-engraving']").disabled = project.engravings.length <= 1;
});

function renderDepthPalette(levels: number, force = false): void {
  if (!force && paletteLevels === levels) {
    for (const button of required<HTMLElement>("#depth-palette").querySelectorAll<HTMLButtonElement>("[data-level]")) {
      button.classList.toggle("active", Number(button.dataset.level) === activeLevel);
    }
    return;
  }
  paletteLevels = levels;
  activeLevel = Math.min(activeLevel, levels - 1);
  const palette = required<HTMLElement>("#depth-palette");
  const options: string[] = [];
  const selectedOptions: string[] = [];
  for (let level = 1; level < levels; level += 1) {
    const normalized = level / (levels - 1);
    const gray = Math.round(255 * (1 - normalized));
    options.push(`<button type="button" class="depth-swatch${level === activeLevel ? " active" : ""}" data-level="${level}" title="Level ${level} · ${(normalized * 100).toFixed(0)}% depth" style="--swatch:rgb(${gray} ${gray} ${gray})"><span>${level}</span></button>`);
    selectedOptions.push(`<option value="${level}">Level ${level} · ${(normalized * 100).toFixed(0)}%</option>`);
  }
  palette.innerHTML = options.join("");
  selectedLevel.innerHTML = selectedOptions.join("");
  for (const button of palette.querySelectorAll<HTMLButtonElement>("[data-level]")) {
    button.addEventListener("click", () => {
      const level = Number(button.dataset.level);
      store.update((document) => { document.activeLevel = level; });
    });
  }
}

function bindAction(action: string, callback: () => void): void {
  required<HTMLButtonElement>(`[data-action='${action}']`).addEventListener("click", callback);
}

function activateTool(tool: EditorTool): void {
  syncToolButton(tool);
  editor.setTool(tool);
}

function syncToolButton(tool: EditorTool): void {
  app?.querySelector("[data-tool].active")?.classList.remove("active");
  app?.querySelector(`[data-tool='${tool}']`)?.classList.add("active");
}

function bindNumber(selector: string, callback: (value: number) => void): void {
  required<HTMLInputElement>(selector).addEventListener("change", (event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(value)) callback(value);
  });
}

function bindCheckbox(selector: string, callback: (checked: boolean) => void): void {
  required<HTMLInputElement>(selector).addEventListener("change", (event) => {
    callback((event.currentTarget as HTMLInputElement).checked);
  });
}

function setControlValue(selector: string, value: number): void {
  const input = required<HTMLInputElement>(selector);
  if (document.activeElement !== input) input.value = String(value);
}

function setCheckboxValue(selector: string, value: boolean): void {
  required<HTMLInputElement>(selector).checked = value;
}

function setTextValue(selector: string, value: string): void {
  const input = required<HTMLInputElement>(selector);
  if (document.activeElement !== input) input.value = value;
}

function renderEngravingBrowser(project: EngravingProjectV2): void {
  const list = required<HTMLElement>("#engraving-list");
  list.innerHTML = project.engravings.map((engraving) => `
    <button type="button" class="engraving-card${engraving.id === project.activeEngravingId ? " active" : ""}" data-engraving-id="${escapeHtml(engraving.id)}" title="${escapeHtml(engraving.name)} · ${escapeHtml(engraving.id)}">
      <span class="engraving-thumbnail">${engravingThumbnail(engraving)}</span>
      <span class="engraving-card-copy">
        <strong>${escapeHtml(engraving.name)}</strong>
        <small>${engraving.width} × ${engraving.height} · ${engraving.levels} levels</small>
      </span>
    </button>
  `).join("");
  for (const button of list.querySelectorAll<HTMLButtonElement>("[data-engraving-id]")) {
    button.addEventListener("click", () => {
      if (button.dataset.engravingId) store.selectEngraving(button.dataset.engravingId);
    });
  }
}

function engravingThumbnail(engraving: EngravingDocumentV1): string {
  const paths = engraving.shapes.map((shape) => `<path d="${sourceShapePath(shape)}" transform="${matrixAttribute(shape.transform)}" fill="${depthColor(shape.level, engraving.levels)}" fill-rule="evenodd"/>`).join("");
  return `<svg viewBox="0 0 ${engraving.width} ${engraving.height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><rect width="${engraving.width}" height="${engraving.height}" fill="#f7f5f0"/>${paths}</svg>`;
}

function sourceShapePath(shape: EngravingShape): string {
  let outer: string;
  if (shape.type === "rectangle") {
    outer = `M ${shape.x} ${shape.y} H ${shape.x + shape.width} V ${shape.y + shape.height} H ${shape.x} Z`;
  } else if (shape.type === "ellipse") {
    const k = 0.552284749831;
    outer = `M ${shape.cx + shape.rx} ${shape.cy} C ${shape.cx + shape.rx} ${shape.cy + shape.ry * k} ${shape.cx + shape.rx * k} ${shape.cy + shape.ry} ${shape.cx} ${shape.cy + shape.ry} C ${shape.cx - shape.rx * k} ${shape.cy + shape.ry} ${shape.cx - shape.rx} ${shape.cy + shape.ry * k} ${shape.cx - shape.rx} ${shape.cy} C ${shape.cx - shape.rx} ${shape.cy - shape.ry * k} ${shape.cx - shape.rx * k} ${shape.cy - shape.ry} ${shape.cx} ${shape.cy - shape.ry} C ${shape.cx + shape.rx * k} ${shape.cy - shape.ry} ${shape.cx + shape.rx} ${shape.cy - shape.ry * k} ${shape.cx + shape.rx} ${shape.cy} Z`;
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
    if (current && next) commands.push(`C ${current.out[0]} ${current.out[1]} ${next.in[0]} ${next.in[1]} ${next.point[0]} ${next.point[1]}`);
  }
  commands.push("Z");
  return commands.join(" ");
}

function matrixAttribute(matrix: Matrix2D): string {
  return `matrix(${matrix.join(" ")})`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] ?? character);
}

function required<T extends Element>(selector: string): T {
  const element = app?.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

window.addEventListener("beforeunload", () => {
  hotkeys.destroy();
  preview.dispose();
}, { once: true });
