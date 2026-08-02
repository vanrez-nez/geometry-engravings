# Geometry Engravings

An SVG-native tile editor for designing discrete-depth engravings and previewing them as compact contour-derived Three.js geometry.

One project can contain multiple named engravings. Each engraving owns its dimensions, depth levels, vector shapes, grid/wrap state, and 3D preview settings; the right-side browser switches the active tile.

## Editor

- Draw filled rectangles, ellipses, polygons, and closed Bézier shapes on a logical-unit grid.
- Toggle the editor's visual grid guidelines without changing snapping or geometry.
- Assign one of 2–32 normalized engraving depths; deeper shapes win where fills overlap.
- Wrap shapes seamlessly across either tile edge and preview up to 8 × 8 repeats.
- Inspect solid or wireframe geometry and reposition the preview's key light.
- Add even-odd holes to the selected shape, transform shapes, and use undo/redo.
- Copy and paste complete shapes with Ctrl/Cmd+C and Ctrl/Cmd+V; delete with Backspace or Delete.
- Autosave locally, round-trip editable JSON projects, and export resolved grayscale SVG depth bands.

The 3D preview unions contours at each depth threshold before triangulation. Its mesh density follows curve tolerance and contour complexity rather than the document's pixel area.

## Commands

```sh
npm test
npm run build
npm run dev:proxy
```

## Local Dev Proxy

Run the Vite dev server through a stable localhost hostname:

```sh
npm run dev:proxy
```

This runs `scripts/devsite.sh`, which:

- derives a hostname from the project folder, for example `tree-starter.localhost`
- assigns a stable port from the project path
- writes a Caddy route under `~/.local/share/devsite/routes/`
- starts or reloads Caddy
- runs Vite on `127.0.0.1:<stable-port>` with `--strictPort`

Open the printed URL, usually:

```txt
http://tree-starter.localhost
```

To override the hostname slug:

```sh
npm run dev:proxy -- my-name
```

Caddy must be installed and available on `PATH`.
