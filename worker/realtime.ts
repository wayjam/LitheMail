import { DurableObject } from "cloudflare:workers";
import { primaryDb } from "./d1-session";
import type { Env } from "./env";

interface SocketAttachment {
  accountId: number;
  sessionHash: string;
}

export interface RealtimeEvent {
  type: "mail.new" | "state.changed";
  accountId: number;
  messageId?: string;
  folder?: string;
  alias?: string;
  timestamp: number;
}

export class RealtimeHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Edge-level heartbeat response: replies "pong" without waking the hibernated DO or touching D1.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const accountId = Number(request.headers.get("X-LitheMail-Account-Id"));
      const sessionHash = request.headers.get("X-LitheMail-Session-Hash");
      if (!Number.isSafeInteger(accountId) || !sessionHash) {
        return new Response("Unauthorized", { status: 401 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ accountId, sessionHash } satisfies SocketAttachment);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/notify" && request.method === "POST") {
      const payload = await request.text();
      const sockets = await this.liveSockets(this.ctx.getWebSockets());
      for (const socket of sockets) {
        try {
          socket.send(payload);
        } catch {
          socket.close(1011, "Delivery failed");
        }
      }
      return new Response(null, { status: 204 });
    }

    return new Response("Not found", { status: 404 });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      socket.send("pong");
    }
  }

  /** Closes sockets whose session was revoked or whose account was disabled. */
  private async liveSockets(sockets: WebSocket[]): Promise<WebSocket[]> {
    if (sockets.length === 0) return [];
    const attached = sockets.map((socket) => ({
      socket,
      meta: socket.deserializeAttachment() as SocketAttachment | null,
    }));
    const accountId = attached.find((item) => item.meta?.accountId)?.meta?.accountId;
    if (!accountId) {
      for (const { socket } of attached) socket.close(1008, "Session ended");
      return [];
    }

    const now = Math.floor(Date.now() / 1000);
    const res = await primaryDb(this.env)
      .prepare(`
        SELECT t.token_hash
        FROM auth_tokens t
        INNER JOIN auth_account a ON a.id = t.account_id
        WHERE t.account_id = ? AND t.kind = 'session' AND t.expires_at > ? AND a.disabled = 0
      `)
      .bind(accountId, now)
      .all<{ token_hash: string }>();
    const activeHashes = new Set(res.results.map((r) => r.token_hash));

    const live: WebSocket[] = [];
    for (const { socket, meta } of attached) {
      if (meta && activeHashes.has(meta.sessionHash)) {
        live.push(socket);
      } else {
        socket.close(1008, "Session ended");
      }
    }
    return live;
  }
}

export async function notifyAccountRealtime(env: Env, event: RealtimeEvent): Promise<void> {
  if (!env.REALTIME) return;
  try {
    const id = env.REALTIME.idFromName(`account:${event.accountId}`);
    const stub = env.REALTIME.get(id);
    await stub.fetch("https://lithemail-realtime/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch (err) {
    console.error("Realtime notification failed", err);
  }
}
