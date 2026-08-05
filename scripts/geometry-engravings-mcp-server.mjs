#!/usr/bin/env node

// Geometry Engravings MCP server. The running development page connects outbound to this process over a
// localhost WebSocket; MCP tool calls are relayed to the page, where validation, state updates, snapshots,
// saves, and image capture execute against the live editor. stdout is reserved for MCP JSON-RPC.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { SharedPageBridge } from "./geometry-engravings-mcp-bridge.mjs";

const WS_HOST = "127.0.0.1";
const WS_PORT = Number.parseInt(process.env.GE_MCP_WS_PORT || "51788", 10);
const CALL_TIMEOUT_MS = Number.parseInt(process.env.GE_MCP_CALL_TIMEOUT_MS || "20000", 10);

const bridge = new SharedPageBridge({ host: WS_HOST, port: WS_PORT, callTimeoutMs: CALL_TIMEOUT_MS });
void bridge.start();

const OBJ = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const STRING = { type: "string" };
const STABLE_ID = { type: "string", description: "stable library or snapshot id" };
const INDEX = { type: "integer", minimum: 0 };
const point = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const matrix = { type: "array", items: { type: "number" }, minItems: 6, maxItems: 6 };
const bezierNode = OBJ({ point, in: point, out: point }, ["point", "in", "out"]);
const contour = OBJ({ nodes: { type: "array", items: bezierNode, minItems: 3 } }, ["nodes"]);
const shapeCommon = {
  level: { type: "integer" },
  transform: matrix,
  holes: { type: "array", items: contour },
};
const shape = {
  oneOf: [
    OBJ({ ...shapeCommon, type: { const: "rectangle" }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, ["type", "x", "y", "width", "height"]),
    OBJ({ ...shapeCommon, type: { const: "ellipse" }, cx: { type: "number" }, cy: { type: "number" }, rx: { type: "number" }, ry: { type: "number" } }, ["type", "cx", "cy", "rx", "ry"]),
    OBJ({ ...shapeCommon, type: { const: "polygon" }, points: { type: "array", items: point, minItems: 3 } }, ["type", "points"]),
    OBJ({ ...shapeCommon, type: { const: "path" }, contour }, ["type", "contour"]),
  ],
};
const targetEngraving = { engravingIndex: { ...INDEX, description: "zero-based; defaults to the active engraving" } };
const imageOptions = {
  size: { type: "integer", minimum: 64, maximum: 2048, description: "render size in pixels; default 768" },
  maxDim: { type: "integer", minimum: 64, maximum: 2048, description: "maximum output side; default 768" },
};

const tools = [
  { name: "get_document", description: "Get the full live Geometry Engravings V4 document.", inputSchema: OBJ() },
  { name: "get_workspace_state", description: "Get active engraving/version, selection, tool, status, and undo/redo availability.", inputSchema: OBJ() },
  { name: "list_engravings", description: "List engraving summaries in document order.", inputSchema: OBJ() },
  { name: "get_engraving", description: "Get one engraving by zero-based index, or the active engraving when omitted.", inputSchema: OBJ(targetEngraving) },
  { name: "list_shapes", description: "Get all shapes in one engraving in stacking order.", inputSchema: OBJ(targetEngraving) },
  { name: "get_resolved_svg", description: "Resolve the exact depth bands of one engraving and return SVG text.", inputSchema: OBJ(targetEngraving) },
  { name: "get_preview_status", description: "Get current preview mode, readiness, revision, map resolution or mesh counts, and error state.", inputSchema: OBJ() },
  {
    name: "load_document",
    description: "Validate, migrate, and replace the live document. Auto-snapshots first. dryRun returns the normalized document and diff without mutation.",
    inputSchema: OBJ({ document: { type: "object" }, title: STRING, dryRun: { type: "boolean" } }, ["document"]),
  },
  { name: "set_document_title", description: "Rename the live document and active library entry. Auto-snapshots first.", inputSchema: OBJ({ title: STRING }, ["title"]) },
  { name: "undo", description: "Undo one live editor history operation. Auto-snapshots first.", inputSchema: OBJ() },
  { name: "redo", description: "Redo one live editor history operation. Auto-snapshots first.", inputSchema: OBJ() },
  { name: "add_engraving", description: "Add and activate a blank engraving. Auto-snapshots first.", inputSchema: OBJ({ name: STRING }) },
  {
    name: "update_engraving",
    description: "Patch engraving dimensions, levels, grid/wrap/invert, repeat, pixel corner radius, or moisture level. Activates the target and auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, patch: { type: "object" } }, ["patch"]),
  },
  {
    name: "update_scene",
    description: "Patch the project-wide render scene shared by every engraving. Auto-snapshots first.",
    inputSchema: OBJ({ patch: { type: "object" } }, ["patch"]),
  },
  { name: "remove_engraving", description: "Remove an engraving except the final one. Auto-snapshots first.", inputSchema: OBJ({ engravingIndex: INDEX }, ["engravingIndex"]) },
  { name: "select_engraving", description: "Activate an engraving in the live UI. Auto-snapshots first.", inputSchema: OBJ({ engravingIndex: INDEX }, ["engravingIndex"]) },
  {
    name: "reorder_engraving",
    description: "Move one engraving above or below another. Auto-snapshots first.",
    inputSchema: OBJ({ sourceIndex: INDEX, targetIndex: INDEX, edge: { type: "string", enum: ["top", "bottom"] } }, ["sourceIndex", "targetIndex", "edge"]),
  },
  {
    name: "add_shapes",
    description: "Add a validated batch of shapes, activate its engraving, and select the new shapes. Missing default fields are generated. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, shapes: { type: "array", items: shape, minItems: 1 } }, ["shapes"]),
  },
  {
    name: "update_shape",
    description: "Patch one shape by zero-based index without changing its type; holes and transforms are supported. Activates and selects it. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, shapeIndex: INDEX, patch: { type: "object" } }, ["shapeIndex", "patch"]),
  },
  {
    name: "remove_shapes",
    description: "Remove a validated batch of zero-based shape indices. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, shapeIndices: { type: "array", items: INDEX, minItems: 1 } }, ["shapeIndices"]),
  },
  {
    name: "move_shape",
    description: "Move a shape to a zero-based stacking index. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, shapeIndex: INDEX, targetIndex: INDEX }, ["shapeIndex", "targetIndex"]),
  },
  { name: "set_selection", description: "Set the live active engraving's selected shape indices; an empty array clears selection.", inputSchema: OBJ({ shapeIndices: { type: "array", items: INDEX } }, ["shapeIndices"]) },
  { name: "list_snapshots", description: "List automatic and manual document safety snapshots, newest first.", inputSchema: OBJ() },
  { name: "create_snapshot", description: "Create a named manual document safety snapshot.", inputSchema: OBJ({ label: STRING }) },
  { name: "restore_snapshot", description: "Restore a snapshot by id after snapshotting the current state, making restore reversible.", inputSchema: OBJ({ id: STABLE_ID }, ["id"]) },
  { name: "save_version", description: "Save the current document as a new library version, or overwrite the active entry with overwrite:true.", inputSchema: OBJ({ title: STRING, overwrite: { type: "boolean" } }) },
  { name: "list_versions", description: "List saved document-library versions, newest first.", inputSchema: OBJ() },
  { name: "open_version", description: "Save the current entry and open a saved library version. The current live document is safety-snapshotted first.", inputSchema: OBJ({ id: STABLE_ID }, ["id"]) },
  {
    name: "get_2d_preview",
    description: "Render exact resolved depth bands to a PNG. Repeats default to the engraving's own repeat settings.",
    inputSchema: OBJ({ ...targetEngraving, repeatX: { type: "integer", minimum: 1, maximum: 8 }, repeatY: { type: "integer", minimum: 1, maximum: 8 }, maxDim: imageOptions.maxDim }),
  },
  {
    name: "get_render",
    description: "Capture a deterministic fitted 3D preview JPEG in the active geometry or height-map mode. Default view is perspective; front is orthogonal to the engraving plane.",
    inputSchema: OBJ({ ...imageOptions, view: { type: "string", enum: ["perspective", "front"] } }),
  },
  { name: "get_viewport", description: "Capture the live 3D viewport using the current camera and lighting as a JPEG.", inputSchema: OBJ(imageOptions) },
];

const toolNames = new Set(tools.map((tool) => tool.name));
const isImageResult = (result) => result && typeof result === "object"
  && typeof result.base64 === "string" && typeof result.mime === "string";

const server = new Server(
  { name: "geometry-engravings", version: "0.1.0" },
  { capabilities: { tools: {} } },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  if (!toolNames.has(name)) return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  try {
    const result = await bridge.call(name, args ?? {});
    if (isImageResult(result)) {
      return { content: [{ type: "image", data: result.base64, mimeType: result.mime }] };
    }
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (error) {
    return { content: [{ type: "text", text: `Error: ${error?.message ?? error}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
console.error("[mcp] Geometry Engravings MCP server ready (stdio).");
