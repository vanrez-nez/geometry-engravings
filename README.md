# Geometry Engravings

An SVG-native tile editor for designing discrete-depth engravings and previewing them as compact contour-derived Three.js geometry.

Each locally saved document can contain multiple named engravings. Every engraving owns its dimensions, depth levels, vector shapes, grid/wrap state, and 3D preview settings; the Layers-style sidebar switches and administers the active tile.

## Editor

- Draw filled rectangles, ellipses, polygons, and closed Bézier shapes on a logical-unit grid.
- Toggle the editor's visual grid guidelines without changing snapping or geometry.
- Assign one of 2–32 normalized engraving depths; deeper shapes win where fills overlap.
- Wrap shapes seamlessly across either tile edge and preview up to 8 × 8 repeats.
- Inspect solid or wireframe geometry and reposition the preview's key light.
- Add even-odd holes to the selected shape, transform shapes, and use undo/redo.
- Copy and paste complete shapes with Ctrl/Cmd+C and Ctrl/Cmd+V; delete with Backspace or Delete.
- Autosave a local document library with recents and editable titles, round-trip JSON documents, and export resolved grayscale SVG depth bands.
- Use the Skybox Studio-derived shadcn menu, floating toolbar, resizable layout, and themable light/dark tokens.

The 3D preview unions contours at each depth threshold before triangulation. Its mesh density follows curve tolerance and contour complexity rather than the document's pixel area.

## Document Export

`File > Export > Document` can save either the complete editable document or an optimized runtime JSON
file. Optimized exports contain no document metadata, editor state, source shapes, or preview settings. Each
named engraving becomes a kebab-case layer ID; repeated IDs receive `-2`, `-3`, and later suffixes in
document order.

Each optimized layer stores its width, height, level count, and a base64 byte stream. Cell depths are sampled
at integer cell centers in top-left row-major order, with inversion already applied, then packed using
`ceil(log2(levels))` bits per cell. Values are written least-significant-bit first across byte boundaries and
unused bits in the final byte are zero. Optimized files are runtime assets and cannot be loaded back into the
editor.

## Commands

```sh
npm test
npm run build
npm run dev:proxy
npm run mcp:server
npm run pixel-grid -- path/to/pixel-art.png
```

## Pixel Grid Extractor

`scripts/extract-pixel-grid.mjs` decodes common image formats, thresholds foreground from background, scans
every row and column for repeated foreground runs, and uses the minimum supported run as the square cell
size. It derives the required row/column count from the image dimensions and samples only the center pixel
of every cell, avoiding antialiasing and glow along cell edges.

```sh
npm run pixel-grid -- path/to/pixel-art.png
npm run pixel-grid -- path/to/pixel-art.png --format ascii
```

Automatic threshold, foreground polarity, and run support can be overridden with `--threshold`,
`--foreground`, and `--support`.

## MCP Server

The development app includes a local MCP bridge modeled after Material Designer. Each MCP process speaks
stdio to its client, while the processes share one elected localhost WebSocket hub. The open editor tab
connects outbound to that hub and applies every tool call through the live Zustand store, so document edits
immediately update the SVG editor and relief preview. Multiple Codex sessions can use the same tab; if the
hub-owning process exits, another connected MCP process takes over and the page reconnects automatically.

Start the development app and leave its tab open:

```sh
npm run dev:proxy
```

The repository registers the server for Codex in `.codex/config.toml`:

```toml
[mcp_servers.geometry-engravings]
command = "node"
args = ["./scripts/geometry-engravings-mcp-server.mjs"]

[mcp_servers.geometry-engravings.env]
GE_MCP_WS_PORT = "51788"
```

Codex discovers this declaration when the repository is opened as a trusted project. Restart the Codex app,
CLI session, or IDE extension after first adding the project so it registers the server; no user-level or
absolute-path copy is required. In Codex, use `/mcp` to verify the connection; from a shell, use
`codex mcp list`.

The newest connected editor tab receives calls. Tools cover full document inspection/loading, engraving and
shape editing, live selection feedback, undo/redo, reversible safety snapshots, saved library versions,
resolved SVG/PNG output, deterministic 3D renders, and current-viewport capture. Every valid document
mutation is snapshotted before it is applied; saved library entries can be listed, created, overwritten, and
opened, but not deleted through MCP.

The WebSocket defaults to `127.0.0.1:51788`. To override it, set `GE_MCP_WS_PORT` for the MCP process and
the same value as `VITE_GE_MCP_WS_PORT` for Vite. `GE_MCP_CALL_TIMEOUT_MS` changes the default 20-second
page-call timeout.

## Local Dev Proxy

Run the Vite dev server through a stable localhost hostname:

```sh
npm run dev:proxy
```

This runs `scripts/devsite.sh`, which:

- derives a hostname from the project folder, for example `geometry-engravings.localhost`
- assigns a stable port from the project path
- writes a Caddy route under `~/.local/share/devsite/routes/`
- starts or reloads Caddy
- runs Vite on `127.0.0.1:<stable-port>` with `--strictPort`

Open the printed URL, usually:

```txt
http://geometry-engravings.localhost
```

To override the hostname slug:

```sh
npm run dev:proxy -- my-name
```

Caddy must be installed and available on `PATH`.
