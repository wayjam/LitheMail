import { existsSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { createApp, runScheduledTasks } from "../worker/app.ts";
import { authenticate } from "../worker/auth.ts";
import type { Env } from "../worker/env.ts";
import { HttpError } from "../worker/http.ts";
import { createFsAssets } from "./assets-fs.ts";
import { createSqliteD1 } from "./d1-sqlite.ts";
import { createFsR2 } from "./r2-fs.ts";

export interface NodeRealtimeEvent {
  type: "mail.new" | "state.changed";
  accountId: number;
  messageId?: string;
  folder?: string;
  alias?: string;
  timestamp: number;
}

export class NodeRealtimeBus {
  private readonly subscribers = new Map<number, Set<(chunk: string) => void>>();

  subscribe(accountId: number, send: (chunk: string) => void): () => void {
    let listeners = this.subscribers.get(accountId);
    if (!listeners) {
      listeners = new Set();
      this.subscribers.set(accountId, listeners);
    }
    listeners.add(send);
    return () => {
      const current = this.subscribers.get(accountId);
      if (!current) return;
      current.delete(send);
      if (current.size === 0) this.subscribers.delete(accountId);
    };
  }

  publish(event: NodeRealtimeEvent): void {
    const listeners = this.subscribers.get(event.accountId);
    if (!listeners || listeners.size === 0) return;
    const chunk = `data: ${JSON.stringify(event)}\n\n`;
    for (const send of [...listeners]) {
      try {
        send(chunk);
      } catch {
        listeners.delete(send);
      }
    }
  }
}

export function createNodeApp(bus = new NodeRealtimeBus()) {
  const app = createApp({
    async onInboundDelivered(_env, delivered) {
      bus.publish({
        type: "mail.new",
        accountId: delivered.accountId,
        messageId: delivered.messageId,
        folder: delivered.folder,
        alias: delivered.alias,
        timestamp: Date.now(),
      });
    },
  });

  const encoder = new TextEncoder();
  app.get("/api/realtime/events", async (c) => {
    const account = await authenticate(c.req.raw, c.env);
    if (!account) throw new HttpError(401, "Sign in to continue.");

    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const safeEnqueue = (text: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            cleanup();
          }
        };
        const unsubscribe = bus.subscribe(account.id, safeEnqueue);
        const pingTimer = setInterval(() => safeEnqueue(": ping\n\n"), 25_000);
        pingTimer.unref?.();
        cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(pingTimer);
          unsubscribe();
          try {
            controller.close();
          } catch {
            // already closed
          }
        };
        c.req.raw.signal.addEventListener("abort", cleanup, { once: true });
        safeEnqueue(": connected\n\n");
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });

  return { app, bus };
}

export { resolveResendConfigForFrom } from "../worker/outbound.ts";
export { signSvixPayload, verifySvixSignature } from "../worker/webhooks.ts";
export { createApp, createFsAssets, createFsR2, createSqliteD1, runScheduledTasks };

async function loadEnvFile(filePath: string): Promise<void> {
  if (!existsSync(filePath)) return;
  const content = await readFile(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export async function applyMigrations(
  db: ReturnType<typeof createSqliteD1>["raw"],
  migrationsDir: string,
): Promise<void> {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _lithemail_migrations (
      name TEXT PRIMARY KEY NOT NULL,
      applied_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `);
  const applied = new Set(
    (db.prepare("SELECT name FROM _lithemail_migrations").all() as Array<{ name: string }>).map(
      (r) => r.name,
    ),
  );
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = await readFile(join(migrationsDir, name), "utf8");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO _lithemail_migrations (name) VALUES (?)").run(name);
      db.exec("COMMIT");
      console.log(`[lithemail] applied migration ${name}`);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }
}

function toWebRequest(req: IncomingMessage, origin: string): Request {
  const url = new URL(req.url ?? "/", origin);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  const method = (req.method ?? "GET").toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
  };
  return new Request(url, init);
}

async function writeWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status;
  const setCookies =
    typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];
  for (const [key, value] of webRes.headers.entries()) {
    if (key.toLowerCase() === "set-cookie") continue;
    res.setHeader(key, value);
  }
  if (setCookies.length > 0) {
    res.setHeader("Set-Cookie", setCookies);
  }
  if (!webRes.body) {
    res.end();
    return;
  }
  const reader = webRes.body.getReader();
  const onClose = () => {
    void reader.cancel().catch(() => {});
  };
  res.once("close", onClose);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) {
        await new Promise<void>((r) => res.once("drain", r));
      }
    }
  } finally {
    res.off("close", onClose);
    res.end();
  }
}

async function main() {
  const cwd = process.cwd();
  await loadEnvFile(join(cwd, ".env"));
  await loadEnvFile(join(cwd, ".dev.vars"));

  const host = process.env.HOST || "0.0.0.0";
  const port = Number(process.env.PORT || 8787);
  const dataDir = resolve(process.env.DATA_DIR || join(cwd, "data"));
  const distDir = resolve(process.env.DIST_DIR || join(cwd, "dist"));
  const migrationsDir = resolve(process.env.MIGRATIONS_DIR || join(cwd, "migrations"));

  await mkdir(dataDir, { recursive: true });
  const sqlite = createSqliteD1(join(dataDir, "lithemail.sqlite"));
  await applyMigrations(sqlite.raw, migrationsDir);

  const env: Env = {
    DB: sqlite.db,
    MAIL: createFsR2(join(dataDir, "r2")),
    ASSETS: createFsAssets(distDir),
    SITE_NAME: process.env.SITE_NAME,
    MAIL_DOMAIN: process.env.MAIL_DOMAIN,
    MAIL_DOMAINS: process.env.MAIL_DOMAINS,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL || "admin@example.com",
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SETUP_TOKEN: process.env.SETUP_TOKEN,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_DOMAIN_CONFIGS: process.env.RESEND_DOMAIN_CONFIGS,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    RESEND_WEBHOOK_SECRETS: process.env.RESEND_WEBHOOK_SECRETS,
    OUTBOUND_LIMIT_PER_MINUTE: process.env.OUTBOUND_LIMIT_PER_MINUTE,
    OUTBOUND_LIMIT_PER_DAY: process.env.OUTBOUND_LIMIT_PER_DAY,
    OUTBOUND_PROVIDER: process.env.OUTBOUND_PROVIDER,
    NOTIFICATION_SECRET: process.env.NOTIFICATION_SECRET,
    PUBLIC_URL: process.env.PUBLIC_URL,
    CF_API_TOKEN: process.env.CF_API_TOKEN,
    CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID,
    INBOUND_RELAY_SECRET: process.env.INBOUND_RELAY_SECRET,
    REALTIME_TRANSPORT: "sse",
  };

  const { app } = createNodeApp();
  const executionCtx = {
    waitUntil(promise: Promise<unknown>) {
      promise.catch((err) => console.error("[lithemail] background task error:", err));
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;

  const server = createServer(async (req, res) => {
    try {
      const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim() || "http";
      const reqHost =
        (req.headers["x-forwarded-host"] as string)?.split(",")[0]?.trim() ||
        req.headers.host ||
        `${host}:${port}`;
      const webReq = toWebRequest(req, `${proto}://${reqHost}`);
      const webRes = await app.fetch(webReq, env, executionCtx);
      await writeWebResponse(res, webRes);
    } catch (err) {
      console.error("[lithemail] unhandled request error:", err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Internal server error." }));
      } else {
        res.end();
      }
    }
  });

  const scheduledInterval = setInterval(
    () => {
      runScheduledTasks(env).catch((err) =>
        console.error("[lithemail] scheduled task error:", err),
      );
    },
    5 * 60 * 1000,
  );
  scheduledInterval.unref();

  server.listen(port, host, () => {
    console.log(
      `[lithemail] self-hosted server listening on http://${host}:${port} (data: ${dataDir})`,
    );
    const adminEnrolled = Boolean(
      sqlite.raw.prepare("SELECT 1 FROM auth_account WHERE id = 1").get(),
    );
    if (!adminEnrolled) {
      const setupBase =
        env.PUBLIC_URL?.trim().replace(/\/+$/, "") ||
        `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
      console.log(
        `[lithemail] admin account not initialized — open ${setupBase}/?setup=true to complete first-time setup`,
      );
    }
  });

  const shutdown = () => {
    clearInterval(scheduledInterval);
    server.close(() => {
      sqlite.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error("[lithemail] failed to start:", err);
    process.exit(1);
  });
}
