import type { EngravingPreview } from "@/scene/main";
import { createMcpApi } from "./mcp-api";

interface RpcRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export function installMcpBridge(preview: EngravingPreview): () => void {
  const port = import.meta.env.VITE_GE_MCP_WS_PORT || "51788";
  const url = `ws://127.0.0.1:${port}`;
  const { handlers } = createMcpApi({ preview });
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof window.setTimeout> | null = null;
  let backoff = 1_000;
  let disposed = false;

  const send = (payload: unknown): void => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  };

  const scheduleReconnect = (): void => {
    if (disposed || reconnectTimer !== null) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, backoff);
    backoff = Math.min(backoff * 2, 5_000);
  };

  const connect = (): void => {
    if (disposed) return;
    let nextSocket: WebSocket;
    try {
      nextSocket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    socket = nextSocket;
    nextSocket.addEventListener("open", () => {
      backoff = 1_000;
      send({ app: "geometry-engravings", documentVersion: 3, hello: true });
      console.info("[mcp] bridge connected");
    });
    nextSocket.addEventListener("message", async (event: MessageEvent) => {
      let request: RpcRequest;
      try {
        request = JSON.parse(String(event.data)) as RpcRequest;
      } catch {
        return;
      }
      if (typeof request.id !== "number" || typeof request.method !== "string") return;
      const handler = handlers[request.method];
      if (!handler) {
        send({ error: { message: `unknown method: ${request.method}` }, id: request.id, ok: false });
        return;
      }
      try {
        const result = await handler(request.params ?? {});
        send({ id: request.id, ok: true, result });
      } catch (error) {
        send({
          error: { message: error instanceof Error ? error.message : String(error) },
          id: request.id,
          ok: false,
        });
      }
    });
    nextSocket.addEventListener("close", () => {
      if (socket === nextSocket) socket = null;
      scheduleReconnect();
    });
    nextSocket.addEventListener("error", () => nextSocket.close());
  };

  connect();
  return () => {
    disposed = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
    const current = socket;
    socket = null;
    if (current) {
      current.onclose = null;
      current.close();
    }
  };
}
