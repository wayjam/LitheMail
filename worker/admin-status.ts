import { Hono } from "hono";
import type { Env } from "./env";
import { HttpError } from "./http";
import { type ObservabilitySnapshot, getObservabilitySnapshot } from "./observability";
import { hasResendConfigured, parseResendDomainConfigs } from "./outbound";
import type { AppEnv } from "./types";
import { resolveWebhookSecrets } from "./webhooks";

export const APP_VERSION = "0.1.0";

export interface AdminStatusPayload {
  version: string;
  runtime: "cloudflare" | "node";
  database: {
    ok: boolean;
    latestMigration: string | null;
  };
  storage: {
    ok: boolean;
  };
  outbound: {
    provider: "resend" | "cloudflare" | "none";
    configured: boolean;
    perDomainCount: number;
    webhookConfigured: boolean;
  };
  notifications: {
    secretConfigured: boolean;
  };
  security: {
    publicUrlHttps: boolean | null;
    setupTokenStillSet: boolean;
  };
  realtime: {
    enabled: boolean;
    transport: "ws" | "sse" | "none";
  };
  telemetry: ObservabilitySnapshot;
}

async function detectLatestMigration(db: D1Database): Promise<string | null> {
  try {
    const row = await db
      .prepare("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1")
      .first<{ name: string }>();
    if (row?.name) return row.name;
  } catch {
    // d1_migrations does not exist in Node SQLite mode
  }
  try {
    const row = await db
      .prepare("SELECT name FROM _lithemail_migrations ORDER BY name DESC LIMIT 1")
      .first<{ name: string }>();
    if (row?.name) return row.name;
  } catch {
    // ignore
  }
  return null;
}

function summarizeOutbound(env: Env): AdminStatusPayload["outbound"] {
  const perDomainCount = Object.keys(parseResendDomainConfigs(env.RESEND_DOMAIN_CONFIGS)).length;
  const resendReady = hasResendConfigured(env);
  const cfReady = Boolean(env.EMAIL);
  const explicit = env.OUTBOUND_PROVIDER?.trim().toLowerCase();

  let provider: "resend" | "cloudflare" | "none" = "none";
  let configured = false;
  if (explicit === "cloudflare") {
    provider = "cloudflare";
    configured = cfReady;
  } else if (explicit === "resend") {
    provider = "resend";
    configured = resendReady;
  } else if (resendReady) {
    provider = "resend";
    configured = true;
  } else if (cfReady) {
    provider = "cloudflare";
    configured = true;
  }

  return {
    provider,
    configured,
    perDomainCount,
    webhookConfigured: resolveWebhookSecrets(env).length > 0,
  };
}

export const adminStatusRoutes = new Hono<AppEnv>();

adminStatusRoutes.get("/status", async (c) => {
  if (!c.get("isAdmin")) {
    throw new HttpError(403, "Administrator access required.");
  }

  let dbOk = false;
  let latestMigration: string | null = null;
  try {
    await c.env.DB.prepare("SELECT 1").first();
    dbOk = true;
    latestMigration = await detectLatestMigration(c.env.DB);
  } catch {
    dbOk = false;
  }

  let storageOk = false;
  try {
    await c.env.MAIL.head("__readiness_probe__");
    storageOk = true;
  } catch {
    storageOk = false;
  }

  const publicUrl = c.env.PUBLIC_URL?.trim() ?? "";
  const publicUrlHttps = publicUrl ? publicUrl.toLowerCase().startsWith("https://") : null;
  const realtimeTransport: "ws" | "sse" | "none" = c.env.REALTIME
    ? "ws"
    : c.env.REALTIME_TRANSPORT === "sse"
      ? "sse"
      : "none";

  const payload: AdminStatusPayload = {
    version: APP_VERSION,
    runtime: c.env.REALTIME_TRANSPORT === "sse" ? "node" : "cloudflare",
    database: {
      ok: dbOk,
      latestMigration,
    },
    storage: {
      ok: storageOk,
    },
    outbound: summarizeOutbound(c.env),
    notifications: {
      secretConfigured: Boolean(c.env.NOTIFICATION_SECRET?.trim()),
    },
    security: {
      publicUrlHttps,
      setupTokenStillSet: Boolean(c.env.SETUP_TOKEN?.trim()),
    },
    realtime: {
      enabled: realtimeTransport !== "none",
      transport: realtimeTransport,
    },
    telemetry: getObservabilitySnapshot(),
  };

  return c.json(payload);
});
