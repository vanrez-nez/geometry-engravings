import { randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

const OPEN = WebSocket.OPEN;

/**
 * Share one browser WebSocket across every Geometry Engravings MCP process.
 *
 * The first process to bind the configured port becomes the hub. Later MCP
 * processes connect to that hub as peers, so opening another Codex session no
 * longer strands its tools behind EADDRINUSE. If the hub exits, a peer elects
 * itself and the browser's normal reconnect loop attaches to the replacement.
 */
export class SharedPageBridge {
  constructor({
    host = "127.0.0.1",
    port,
    callTimeoutMs = 20_000,
    reconnectDelayMs = 250,
    logger = (message) => console.error(message),
  }) {
    this.host = host;
    this.port = port;
    this.callTimeoutMs = callTimeoutMs;
    this.reconnectDelayMs = reconnectDelayMs;
    this.logger = logger;
    this.peerId = `${process.pid}-${randomUUID()}`;
    this.mode = "starting";
    this.closed = false;
    this.server = null;
    this.page = null;
    this.peerSocket = null;
    this.peers = new Set();
    this.hubPending = new Map();
    this.peerPending = new Map();
    this.nextPageRequestId = 1;
    this.nextPeerRequestId = 1;
    this.retryTimer = null;
    this.startPromise = null;
    this.resolveStart = null;
  }

  start() {
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise((resolve) => { this.resolveStart = resolve; });
    this.#attemptHost();
    return this.startPromise;
  }

  call(method, params) {
    if (this.mode === "host") return this.#callPageLocally(method, params);
    if (this.mode === "peer" && this.peerSocket?.readyState === OPEN) {
      return this.#callThroughPeer(method, params);
    }
    return Promise.reject(new Error("Geometry Engravings MCP bridge is reconnecting — retry shortly."));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.mode = "closed";
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.#rejectPeerPending("Geometry Engravings MCP bridge closed.");
    this.#rejectHubPending("Geometry Engravings MCP bridge closed.");
    this.page?.close();
    this.page = null;
    this.peerSocket?.close();
    this.peerSocket = null;
    for (const peer of this.peers) peer.close();
    this.peers.clear();
    this.server?.close();
    this.server = null;
  }

  #attemptHost() {
    if (this.closed) return;
    this.mode = "starting";
    const server = new WebSocketServer({ host: this.host, port: this.port });
    this.server = server;
    let settled = false;
    server.on("connection", (socket) => this.#acceptHubSocket(socket));

    server.once("listening", () => {
      settled = true;
      if (this.closed || this.server !== server) return server.close();
      this.mode = "host";
      const address = server.address();
      if (address && typeof address === "object") this.port = address.port;
      this.logger(`[mcp] shared WebSocket hub listening on ws://${this.host}:${this.port}`);
      this.resolveStart?.();
      this.resolveStart = null;
    });

    server.once("error", (error) => {
      if (settled || this.closed || this.server !== server) {
        this.logger(`[mcp] shared WebSocket hub error: ${error?.message ?? error}`);
        return;
      }
      settled = true;
      this.server = null;
      server.close();
      if (error?.code === "EADDRINUSE") {
        this.logger(`[mcp] WebSocket hub already owns ${this.host}:${this.port}; joining it as a peer.`);
        this.#connectPeer();
      } else {
        this.logger(`[mcp] WebSocket bind failed: ${error?.message ?? error}; retrying.`);
        this.#scheduleElection();
      }
    });
    server.once("close", () => {
      if (this.closed || this.server !== server || !settled) return;
      this.server = null;
      this.#scheduleElection();
    });
  }

  #connectPeer() {
    if (this.closed) return;
    const socket = new WebSocket(`ws://${this.host}:${this.port}`);
    this.peerSocket = socket;
    let acknowledged = false;
    const handshakeTimer = setTimeout(() => {
      if (!acknowledged) socket.close();
    }, Math.max(1_000, this.reconnectDelayMs * 4));

    socket.on("open", () => {
      socket.send(JSON.stringify({ type: "mcp-peer", peerId: this.peerId }));
    });
    socket.on("message", (data) => {
      const message = parseMessage(data);
      if (!message) return;
      if (message.type === "peer-ready" && message.peerId === this.peerId) {
        acknowledged = true;
        clearTimeout(handshakeTimer);
        this.mode = "peer";
        this.logger(`[mcp] joined shared WebSocket hub on ws://${this.host}:${this.port}`);
        this.resolveStart?.();
        this.resolveStart = null;
        return;
      }
      if (message.type !== "peer-result" || typeof message.callId !== "string") return;
      const pending = this.peerPending.get(message.callId);
      if (!pending) return;
      this.peerPending.delete(message.callId);
      clearTimeout(pending.timer);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new Error(message.error?.message || "page returned an error"));
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      clearTimeout(handshakeTimer);
      if (this.peerSocket === socket) this.peerSocket = null;
      if (this.closed) return;
      this.#rejectPeerPending("Shared Geometry Engravings MCP hub disconnected — retry shortly.");
      this.#scheduleElection();
    });
  }

  #scheduleElection() {
    if (this.closed || this.retryTimer !== null) return;
    this.mode = "starting";
    const jitter = Math.floor(Math.random() * this.reconnectDelayMs);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.#attemptHost();
    }, this.reconnectDelayMs + jitter);
  }

  #acceptHubSocket(socket) {
    let role = "unknown";
    const helloTimer = setTimeout(() => {
      if (role === "unknown") socket.close();
    }, 2_000);

    socket.on("message", (data) => {
      const message = parseMessage(data);
      if (!message) return;
      if (role === "unknown") {
        if (message.type === "mcp-peer" && typeof message.peerId === "string") {
          role = "peer";
          clearTimeout(helloTimer);
          this.peers.add(socket);
          socket.send(JSON.stringify({ type: "peer-ready", peerId: message.peerId }));
          return;
        }
        if (message.hello && message.app === "geometry-engravings") {
          role = "page";
          clearTimeout(helloTimer);
          if (this.page && this.page !== socket) this.page.close();
          this.page = socket;
          this.logger(`[mcp] app tab connected (document v${message.documentVersion ?? "unknown"})`);
          return;
        }
        socket.close();
        return;
      }
      if (role === "peer") this.#handlePeerCall(socket, message);
      else this.#handlePageResult(message);
    });
    socket.on("error", (error) => this.logger(`[mcp] shared socket error: ${error?.message ?? error}`));
    socket.on("close", () => {
      clearTimeout(helloTimer);
      if (role === "peer") {
        this.peers.delete(socket);
        this.#rejectHubPendingForPeer(socket, "MCP peer disconnected during the call.");
      }
      if (role === "page" && this.page === socket) {
        this.page = null;
        this.logger("[mcp] app tab disconnected");
        this.#rejectHubPending("Geometry Engravings tab disconnected during the call.");
      }
    });
  }

  #callPageLocally(method, params) {
    if (!this.page || this.page.readyState !== OPEN) {
      return Promise.reject(new Error("No Geometry Engravings tab connected — open the development app and retry."));
    }
    return new Promise((resolve, reject) => {
      const id = this.nextPageRequestId++;
      const timer = setTimeout(() => {
        this.hubPending.delete(id);
        reject(new Error(`Timed out after ${this.callTimeoutMs}ms waiting for the app to respond to "${method}".`));
      }, this.callTimeoutMs);
      this.hubPending.set(id, { kind: "local", resolve, reject, timer });
      this.page.send(JSON.stringify({ id, method, params }));
    });
  }

  #callThroughPeer(method, params) {
    return new Promise((resolve, reject) => {
      const callId = `${this.peerId}:${this.nextPeerRequestId++}`;
      const timer = setTimeout(() => {
        this.peerPending.delete(callId);
        reject(new Error(`Timed out after ${this.callTimeoutMs}ms waiting for the app to respond to "${method}".`));
      }, this.callTimeoutMs);
      this.peerPending.set(callId, { resolve, reject, timer });
      this.peerSocket.send(JSON.stringify({ type: "peer-call", callId, method, params }));
    });
  }

  #handlePeerCall(socket, message) {
    if (message.type !== "peer-call" || typeof message.callId !== "string" || typeof message.method !== "string") return;
    if (!this.page || this.page.readyState !== OPEN) {
      socket.send(JSON.stringify({
        type: "peer-result",
        callId: message.callId,
        ok: false,
        error: { message: "No Geometry Engravings tab connected — open the development app and retry." },
      }));
      return;
    }
    const id = this.nextPageRequestId++;
    const timer = setTimeout(() => {
      this.hubPending.delete(id);
      if (socket.readyState === OPEN) socket.send(JSON.stringify({
        type: "peer-result",
        callId: message.callId,
        ok: false,
        error: { message: `Timed out after ${this.callTimeoutMs}ms waiting for the app to respond to "${message.method}".` },
      }));
    }, this.callTimeoutMs);
    this.hubPending.set(id, { kind: "peer", socket, callId: message.callId, timer });
    this.page.send(JSON.stringify({ id, method: message.method, params: message.params ?? {} }));
  }

  #handlePageResult(message) {
    if (typeof message.id !== "number") return;
    const pending = this.hubPending.get(message.id);
    if (!pending) return;
    this.hubPending.delete(message.id);
    clearTimeout(pending.timer);
    if (pending.kind === "local") {
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new Error(message.error?.message || "page returned an error"));
      return;
    }
    if (pending.socket.readyState === OPEN) pending.socket.send(JSON.stringify({
      type: "peer-result",
      callId: pending.callId,
      ok: Boolean(message.ok),
      ...(message.ok ? { result: message.result } : { error: message.error ?? { message: "page returned an error" } }),
    }));
  }

  #rejectHubPending(message) {
    for (const [id, pending] of this.hubPending) {
      this.hubPending.delete(id);
      clearTimeout(pending.timer);
      if (pending.kind === "local") pending.reject(new Error(message));
      else if (pending.socket.readyState === OPEN) pending.socket.send(JSON.stringify({
        type: "peer-result", callId: pending.callId, ok: false, error: { message },
      }));
    }
  }

  #rejectHubPendingForPeer(socket, message) {
    for (const [id, pending] of this.hubPending) {
      if (pending.kind !== "peer" || pending.socket !== socket) continue;
      this.hubPending.delete(id);
      clearTimeout(pending.timer);
    }
  }

  #rejectPeerPending(message) {
    for (const [id, pending] of this.peerPending) {
      this.peerPending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
    }
  }
}

function parseMessage(data) {
  try {
    return JSON.parse(String(data));
  } catch {
    return null;
  }
}
