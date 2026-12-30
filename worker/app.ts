import { Hono, type MiddlewareHandler } from "hono";
import { adminStatusRoutes } from "./admin-status";
import { authRoutes, authenticate, timingSafeBytesEqual } from "./auth";
import type { Env } from "./env";
import { HttpError } from "./http";
import { jmapRoutes } from "./jmap";
import {
  type DeliveredEmailInfo,
  addressRoutes,
  expireTempAliases,
  handleEmail,
  importRoutes,
} from "./mail";
import { mcpRoutes } from "./mcp";
import { drainNotifications, notificationRoutes } from "./notifications";
import { passkeyRoutes } from "./passkey";
import { drainRuleWebhooks, ruleRoutes } from "./rules";
import { DEFAULT_SITE_NAME, escapeHtml, resolveSiteName } from "./site";
import type { AppEnv } from "./types";
import { webhookRoutes } from "./webhooks";

const encoder = new TextEncoder();

async function timingSafeSecretEqual(provided: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return timingSafeBytesEqual(a, b);
}

export async function runScheduledTasks(env: Env): Promise<void> {
  await Promise.all([drainNotifications(env), drainRuleWebhooks(env), expireTempAliases(env)]);
}

export function createApp(
  options: {
    onInboundDelivered?: (env: Env, delivered: DeliveredEmailInfo) => Promise<void>;
  } = {},
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Security headers & same-origin CSRF protection for all /api/* endpoints
  // External signed webhooks (/api/webhooks/*) are exempt from browser Origin checks.
  app.use("/api/*", async (c, next) => {
    const url = new URL(c.req.url);
    if (
      !url.pathname.startsWith("/api/webhooks/") &&
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      c.req.header("origin") !== url.origin
    ) {
      throw new HttpError(403, "Request origin does not match this mailbox.");
    }
    await next();
    c.res.headers.set("Cache-Control", "no-store");
    c.res.headers.set("X-Content-Type-Options", "nosniff");
  });

  app.onError((error, c) => {
    let response: Response;
    if (error instanceof HttpError) {
      response = c.json({ error: error.message }, error.status as 400);
      if (error.headers) {
        for (const [k, v] of Object.entries(error.headers)) {
          response.headers.set(k, v);
        }
      }
    } else {
      console.error("LitheMail API request failed", c.req.method);
      response = c.json({ error: "The server could not complete the request." }, 500);
    }
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  });

  app.get("/manifest.webmanifest", async (c) => {
    const response = await c.env.ASSETS.fetch(c.req.raw);
    const siteName = resolveSiteName(c.env);
    if (!response.ok || siteName === DEFAULT_SITE_NAME) return response;
    try {
      const manifest = (await response.json()) as Record<string, unknown>;
      manifest.name = siteName;
      manifest.short_name = siteName;
      const headers = new Headers(response.headers);
      headers.set("Content-Type", "application/manifest+json; charset=utf-8");
      headers.delete("Content-Length");
      return new Response(JSON.stringify(manifest), { status: response.status, headers });
    } catch {
      return response;
    }
  });

  app.notFound(async (c) => {
    if (
      c.req.path.startsWith("/api/") ||
      c.req.path.startsWith("/jmap/") ||
      c.req.path.startsWith("/mcp") ||
      c.req.path.startsWith("/inbound/")
    ) {
      const response = c.json({ error: "Not found." }, 404);
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    }
    const response = await c.env.ASSETS.fetch(c.req.raw);
    const siteName = resolveSiteName(c.env);
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || siteName === DEFAULT_SITE_NAME || !contentType.includes("text/html")) {
      return response;
    }
    const escaped = escapeHtml(siteName);
    const html = (await response.text())
      .replace("<title>LitheMail</title>", `<title>${escaped}</title>`)
      .replace(
        '<meta name="apple-mobile-web-app-title" content="LitheMail" />',
        `<meta name="apple-mobile-web-app-title" content="${escaped}" />`,
      );
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    return new Response(html, { status: response.status, headers });
  });

  // Inbound HTTP relay endpoint for thin Cloudflare Email Routing forwarder
  app.post("/inbound/relay", async (c) => {
    const configuredSecret = c.env.INBOUND_RELAY_SECRET?.trim();
    if (!configuredSecret) {
      throw new HttpError(503, "Inbound relay is not configured on this instance.");
    }
    const authHeader = c.req.header("Authorization")?.trim() ?? "";
    const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    if (!token || !(await timingSafeSecretEqual(token, configuredSecret))) {
      throw new HttpError(401, "Invalid inbound relay credentials.");
    }

    const from = c.req.header("X-Mail-From")?.trim() ?? "";
    const to = c.req.header("X-Mail-To")?.trim() ?? "";
    if (!from || !to) {
      throw new HttpError(400, "Missing X-Mail-From or X-Mail-To header.");
    }

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    let rejectedReason: string | null = null;
    const rawStream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(bytes);
        controller.close();
      },
    });

    const delivered = await handleEmail(
      {
        from,
        to,
        raw: rawStream,
        rawSize: bytes.byteLength,
        setReject(reason: string) {
          rejectedReason = reason;
        },
      },
      c.env,
    );

    if (rejectedReason !== null) {
      return c.json({ ok: false, rejected: true, reason: rejectedReason }, 422);
    }

    const bg = Promise.all([
      drainNotifications(c.env),
      drainRuleWebhooks(c.env),
      delivered && options.onInboundDelivered
        ? options.onInboundDelivered(c.env, delivered)
        : Promise.resolve(),
    ]);
    try {
      c.executionCtx.waitUntil(bg);
    } catch {
      await bg;
    }

    return c.json({
      ok: true,
      delivered: Boolean(delivered),
      ...(delivered
        ? { messageId: delivered.messageId, alias: delivered.alias, folder: delivered.folder }
        : {}),
    });
  });

  // Public & self-authenticated auth/passkey routes
  app.route("/api/auth", authRoutes);
  app.route("/api/auth", passkeyRoutes);

  // External signed webhook receivers (Svix HMAC-SHA256 verified)
  app.route("/api/webhooks", webhookRoutes);

  // JMAP discovery & protocol endpoints (RFC 8620 / RFC 8621)
  app.get("/.well-known/jmap", (c) => c.redirect("/jmap/session", 307));
  app.route("/jmap", jmapRoutes);

  // MCP Streamable HTTP endpoint (Bearer App Token auth)
  app.route("/mcp", mcpRoutes);

  // Session guard for protected workspace management routes
  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const account = await authenticate(c.req.raw, c.env);
    if (!account) throw new HttpError(401, "Sign in to continue.");
    c.set("accountId", account.id);
    c.set("isAdmin", account.isAdmin);
    await next();
  };

  app.use("/api/addresses", requireAuth);
  app.use("/api/addresses/*", requireAuth);
  app.use("/api/notifications", requireAuth);
  app.use("/api/notifications/*", requireAuth);
  app.use("/api/rules", requireAuth);
  app.use("/api/rules/*", requireAuth);
  app.use("/api/import/*", requireAuth);
  app.use("/api/admin/*", requireAuth);

  app.route("/api/addresses", addressRoutes);
  app.route("/api/notifications", notificationRoutes);
  app.route("/api/rules", ruleRoutes);
  app.route("/api/import", importRoutes);
  app.route("/api/admin", adminStatusRoutes);

  return app;
}
