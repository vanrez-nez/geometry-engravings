import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { SharedPageBridge } from "./geometry-engravings-mcp-bridge.mjs";

const bridges = [];
const sockets = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const bridge of bridges.splice(0)) bridge.close();
});

describe("SharedPageBridge", () => {
  it("routes one app tab to multiple MCP processes", async () => {
    const host = createBridge({ port: 0 });
    await host.start();
    const peer = createBridge({ port: host.port });
    await peer.start();
    const page = await connectPage(host.port);

    expect(await host.call("get_workspace_state", { source: "host" })).toEqual({
      method: "get_workspace_state",
      params: { source: "host" },
    });
    expect(await peer.call("get_document", { source: "peer" })).toEqual({
      method: "get_document",
      params: { source: "peer" },
    });
  });

  it("elects a replacement hub after the owning MCP process exits", async () => {
    const host = createBridge({ port: 0 });
    await host.start();
    const peer = createBridge({ port: host.port });
    await peer.start();
    await connectPage(host.port);

    host.close();
    await waitFor(() => peer.mode === "host");
    await connectPage(peer.port);

    expect(await peer.call("get_workspace_state", {})).toEqual({
      method: "get_workspace_state",
      params: {},
    });
  });
});

function createBridge({ port }) {
  const bridge = new SharedPageBridge({
    port,
    callTimeoutMs: 1_000,
    reconnectDelayMs: 20,
    logger: () => {},
  });
  bridges.push(bridge);
  return bridge;
}

async function connectPage(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  socket.on("message", (data) => {
    const request = JSON.parse(String(data));
    if (typeof request.id !== "number") return;
    socket.send(JSON.stringify({
      id: request.id,
      ok: true,
      result: { method: request.method, params: request.params },
    }));
  });
  socket.send(JSON.stringify({ app: "geometry-engravings", documentVersion: 3, hello: true }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  return socket;
}

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for bridge state.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
