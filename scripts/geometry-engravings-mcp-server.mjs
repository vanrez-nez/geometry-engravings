#!/usr/bin/env node

// Geometry Engravings MCP server. The running development page connects outbound to this process over a
// localhost WebSocket; MCP tool calls are relayed to the page, where validation, state updates, snapshots,
// saves, and image capture execute against the live editor. stdout is reserved for MCP JSON-RPC.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { WebSocket, WebSocketServer } from "ws";

const WS_HOST = "127.0.0.1";
const WS_PORT = Number.parseInt(process.env.GE_MCP_WS_PORT || "51788", 10);
const CALL_TIMEOUT_MS = Number.parseInt(process.env.GE_MCP_CALL_TIMEOUT_MS || "20000", 10);

let page = null;
let nextId = 1;
const pending = new Map();
const wss = new WebSocketServer({ host: WS_HOST, port: WS_PORT });

wss.on("listening", () => {
  console.error(`[mcp] WebSocket bridge listening on ws://${WS_HOST}:${WS_PORT}`);
  console.error("[mcp] open the Geometry Engravings development app so its page bridge connects.");
});
wss.on("error", (error) => console.error(`[mcp] WebSocket server error: ${error?.message ?? error}`));
wss.on("connection", (socket) => {
  page = socket;
  console.error("[mcp] app tab connected");
  socket.on("message", (data) => {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message?.hello) {
      console.error(`[mcp] hello from ${message.app} (document v${message.documentVersion})`);
      return;
    }
    if (typeof message?.id !== "number") return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error?.message || "page returned an error"));
  });
  socket.on("close", () => {
    if (page !== socket) return;
    page = null;
    console.error("[mcp] app tab disconnected");
    for (const [id, request] of pending) {
      pending.delete(id);
      clearTimeout(request.timer);
      request.reject(new Error("Geometry Engravings tab disconnected during the call."));
    }
  });
  socket.on("error", (error) => console.error(`[mcp] socket error: ${error?.message ?? error}`));
});

function callPage(method, params) {
  return new Promise((resolve, reject) => {
    if (!page || page.readyState !== WebSocket.OPEN) {
      reject(new Error("No Geometry Engravings tab connected — open the development app and retry."));
      return;
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out after ${CALL_TIMEOUT_MS}ms waiting for the app to respond to "${method}".`));
    }, CALL_TIMEOUT_MS);
    pending.set(id, { reject, resolve, timer });
    page.send(JSON.stringify({ id, method, params }));
  });
}

const OBJ = (properties = {}, required = []) => ({ type: "object", properties, required });
const STRING = { type: "string" };
const ID = { type: "string", description: "stable document object id" };
const point = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const matrix = { type: "array", items: { type: "number" }, minItems: 6, maxItems: 6 };
const bezierNode = OBJ({ point, in: point, out: point }, ["point", "in", "out"]);
const contour = OBJ({ nodes: { type: "array", items: bezierNode, minItems: 3 } }, ["nodes"]);
const shapeCommon = {
  id: { type: "string", description: "optional; generated when omitted" },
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
const targetEngraving = { engravingId: { type: "string", description: "defaults to the active engraving" } };
const imageOptions = {
  size: { type: "integer", minimum: 64, maximum: 2048, description: "render size in pixels; default 768" },
  maxDim: { type: "integer", minimum: 64, maximum: 2048, description: "maximum output side; default 768" },
};

const tools = [
  { name: "get_document", description: "Get the full live Geometry Engravings V3 document.", inputSchema: OBJ() },
  { name: "get_workspace_state", description: "Get active engraving/version, selection, tool, status, and undo/redo availability.", inputSchema: OBJ() },
  { name: "list_engravings", description: "List engraving summaries in document order.", inputSchema: OBJ() },
  { name: "get_engraving", description: "Get one engraving by id, or the active engraving when omitted.", inputSchema: OBJ({ id: ID }) },
  { name: "list_shapes", description: "Get all shapes in one engraving in stacking order.", inputSchema: OBJ(targetEngraving) },
  { name: "get_resolved_svg", description: "Resolve the exact depth bands of one engraving and return SVG text.", inputSchema: OBJ(targetEngraving) },
  { name: "get_preview_status", description: "Get current geometry worker readiness, revision, vertex/triangle counts, and error state.", inputSchema: OBJ() },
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
    description: "Patch engraving dimensions, levels, grid/wrap/invert, or preview settings. Activates the target and auto-snapshots first.",
    inputSchema: OBJ({ id: ID, patch: { type: "object" } }, ["patch"]),
  },
  { name: "remove_engraving", description: "Remove an engraving except the final one. Auto-snapshots first.", inputSchema: OBJ({ id: ID }) },
  { name: "select_engraving", description: "Activate an engraving in the live UI. Auto-snapshots first.", inputSchema: OBJ({ id: ID }, ["id"]) },
  {
    name: "reorder_engraving",
    description: "Move one engraving above or below another. Auto-snapshots first.",
    inputSchema: OBJ({ sourceId: ID, targetId: ID, edge: { type: "string", enum: ["top", "bottom"] } }, ["sourceId", "targetId", "edge"]),
  },
  {
    name: "add_shapes",
    description: "Add a validated batch of shapes, activate its engraving, and select the new shapes. Missing ids/default fields are generated. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, shapes: { type: "array", items: shape, minItems: 1 } }, ["shapes"]),
  },
  {
    name: "update_shape",
    description: "Patch one shape without changing its id or type; holes and transforms are supported. Activates and selects it. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, id: ID, patch: { type: "object" } }, ["id", "patch"]),
  },
  {
    name: "remove_shapes",
    description: "Remove a validated batch of shape ids. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, ids: { type: "array", items: ID, minItems: 1 } }, ["ids"]),
  },
  {
    name: "move_shape",
    description: "Move a shape to a zero-based stacking index. Auto-snapshots first.",
    inputSchema: OBJ({ ...targetEngraving, id: ID, index: { type: "integer", minimum: 0 } }, ["id", "index"]),
  },
  { name: "set_selection", description: "Set the live active engraving's selected shape ids; an empty array clears selection.", inputSchema: OBJ({ ids: { type: "array", items: ID } }, ["ids"]) },
  { name: "list_snapshots", description: "List automatic and manual document safety snapshots, newest first.", inputSchema: OBJ() },
  { name: "create_snapshot", description: "Create a named manual document safety snapshot.", inputSchema: OBJ({ label: STRING }) },
  { name: "restore_snapshot", description: "Restore a snapshot by id after snapshotting the current state, making restore reversible.", inputSchema: OBJ({ id: ID }, ["id"]) },
  { name: "save_version", description: "Save the current document as a new library version, or overwrite the active entry with overwrite:true.", inputSchema: OBJ({ title: STRING, overwrite: { type: "boolean" } }) },
  { name: "list_versions", description: "List saved document-library versions, newest first.", inputSchema: OBJ() },
  { name: "open_version", description: "Save the current entry and open a saved library version. The current live document is safety-snapshotted first.", inputSchema: OBJ({ id: ID }, ["id"]) },
  {
    name: "get_2d_preview",
    description: "Render exact resolved depth bands to a PNG. Repeats default to the engraving's preview settings.",
    inputSchema: OBJ({ ...targetEngraving, repeatX: { type: "integer", minimum: 1, maximum: 8 }, repeatY: { type: "integer", minimum: 1, maximum: 8 }, maxDim: imageOptions.maxDim }),
  },
  {
    name: "get_render",
    description: "Capture a deterministic fitted relief JPEG. Default view is perspective; front is orthogonal to the engraving plane.",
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
    const result = await callPage(name, args ?? {});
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
