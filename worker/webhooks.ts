import { Hono } from "hono";
import { timingSafeBytesEqual } from "./auth";
import type { Env } from "./env";
import { HttpError } from "./http";
import { jmapChangeStatements } from "./mail";
import { notifyAccountRealtime } from "./realtime-notify";
import type { AppEnv } from "./types";

export type DeliveryStatus = "sent" | "delayed" | "delivered" | "bounced" | "complained" | "failed";

const STATUS_RANK: Record<DeliveryStatus, number> = {
  sent: 1,
  delayed: 2,
  delivered: 3,
  bounced: 4,
  failed: 4,
  complained: 5,
};

const EVENT_STATUS_MAP: Record<string, DeliveryStatus> = {
  "email.sent": "sent",
  "email.delivery_delayed": "delayed",
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
};

const MAX_TIMESTAMP_SKEW_SEC = 300;
const encoder = new TextEncoder();

export function mapResendEventToStatus(eventType: string): DeliveryStatus | null {
  return EVENT_STATUS_MAP[eventType.trim().toLowerCase()] ?? null;
}

export function shouldTransitionDeliveryStatus(
  current: string | null | undefined,
  next: DeliveryStatus,
): boolean {
  if (!current) return true;
  const currentRank = STATUS_RANK[current as DeliveryStatus] ?? 0;
  const nextRank = STATUS_RANK[next];
  return nextRank >= currentRank;
}

export function resolveWebhookSecrets(env: Env): string[] {
  const list: string[] = [];
  if (env.RESEND_WEBHOOK_SECRET?.trim()) {
    list.push(env.RESEND_WEBHOOK_SECRET.trim());
  }
  if (env.RESEND_WEBHOOK_SECRETS?.trim()) {
    try {
      const parsed = JSON.parse(env.RESEND_WEBHOOK_SECRETS) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string" && item.trim()) list.push(item.trim());
        }
      }
    } catch {
      // Ignore malformed JSON list
    }
  }
  return [...new Set(list)];
}

function decodeBase64(raw: string): Uint8Array {
  const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeSvixSecret(secret: string): Uint8Array {
  const trimmed = secret.trim();
  const body = trimmed.startsWith("whsec_") ? trimmed.slice(6) : trimmed;
  try {
    return decodeBase64(body);
  } catch {
    return encoder.encode(trimmed);
  }
}

export async function signSvixPayload(
  secret: string,
  svixId: string,
  svixTimestamp: string,
  rawBody: string,
): Promise<string> {
  const keyBytes = decodeSvixSecret(secret);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer.slice(
      keyBytes.byteOffset,
      keyBytes.byteOffset + keyBytes.byteLength,
    ) as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(signedContent));
  let binary = "";
  for (const byte of new Uint8Array(sigBuf)) {
    binary += String.fromCharCode(byte);
  }
  return `v1,${btoa(binary)}`;
}

export async function verifySvixSignature(
  rawBody: string,
  headers: { id: string; timestamp: string; signature: string },
  secrets: string[],
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || secrets.length === 0) return false;
  if (!/^\d+$/.test(timestamp)) return false;

  const ts = Number(timestamp);
  if (Math.abs(nowSec - ts) > MAX_TIMESTAMP_SKEW_SEC) return false;

  const candidates = signature
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .map((part) => part.slice(3));
  if (candidates.length === 0) return false;

  for (const secret of secrets) {
    const expectedToken = await signSvixPayload(secret, id, timestamp, rawBody);
    const expectedBytes = decodeBase64(expectedToken.slice(3));
    const expectedBuf = expectedBytes.buffer.slice(
      expectedBytes.byteOffset,
      expectedBytes.byteOffset + expectedBytes.byteLength,
    ) as ArrayBuffer;

    for (const candidate of candidates) {
      try {
        const candidateBytes = decodeBase64(candidate);
        const candidateBuf = candidateBytes.buffer.slice(
          candidateBytes.byteOffset,
          candidateBytes.byteOffset + candidateBytes.byteLength,
        ) as ArrayBuffer;
        if (timingSafeBytesEqual(expectedBuf, candidateBuf)) {
          return true;
        }
      } catch {
        // Skip malformed candidate token
      }
    }
  }
  return false;
}

function extractDeliveryDetail(payload: Record<string, unknown>): string | null {
  const data =
    payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : null;
  if (!data) return null;

  const bounce =
    data.bounce && typeof data.bounce === "object" && !Array.isArray(data.bounce)
      ? (data.bounce as Record<string, unknown>)
      : null;
  if (bounce) {
    const parts = [bounce.type, bounce.subType, bounce.message]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    if (parts.length > 0) return parts.join(": ").slice(0, 300);
  }

  const failed =
    data.failed && typeof data.failed === "object" && !Array.isArray(data.failed)
      ? (data.failed as Record<string, unknown>)
      : null;
  if (failed && typeof failed.reason === "string" && failed.reason.trim()) {
    return failed.reason.trim().slice(0, 300);
  }

  if (typeof data.reason === "string" && data.reason.trim()) {
    return data.reason.trim().slice(0, 300);
  }
  return null;
}

export const webhookRoutes = new Hono<AppEnv>();

webhookRoutes.post("/resend", async (c) => {
  const secrets = resolveWebhookSecrets(c.env);
  if (secrets.length === 0) {
    throw new HttpError(503, "Resend webhook secret is not configured.");
  }

  const rawBody = await c.req.text();
  if (rawBody.length > 256 * 1024) {
    throw new HttpError(413, "Webhook payload too large.");
  }

  const svixId = c.req.header("svix-id")?.trim() ?? "";
  const svixTimestamp = c.req.header("svix-timestamp")?.trim() ?? "";
  const svixSignature = c.req.header("svix-signature")?.trim() ?? "";

  const verified = await verifySvixSignature(
    rawBody,
    { id: svixId, timestamp: svixTimestamp, signature: svixSignature },
    secrets,
  );
  if (!verified) {
    throw new HttpError(401, "Invalid webhook signature.");
  }

  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(rawBody) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new HttpError(400, "Invalid JSON payload.");
    }
    parsed = raw as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Invalid JSON payload.");
  }

  const eventType = typeof parsed.type === "string" ? parsed.type : "";
  const nextStatus = mapResendEventToStatus(eventType);
  if (!nextStatus) {
    return c.json({ ok: true, ignored: true, reason: "unsupported_event" });
  }

  const data =
    parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : null;
  const providerId = typeof data?.email_id === "string" ? data.email_id.trim() : "";
  if (!providerId) {
    return c.json({ ok: true, ignored: true, reason: "missing_email_id" });
  }

  const existing = await c.env.DB.prepare(
    "SELECT account_id, idempotency_key, message_id, delivery_status FROM mail_submissions WHERE provider_id = ? LIMIT 1",
  )
    .bind(providerId)
    .first<{
      account_id: number;
      idempotency_key: string;
      message_id: string;
      delivery_status: string | null;
    }>();

  if (!existing) {
    return c.json({ ok: true, matched: false });
  }

  if (!shouldTransitionDeliveryStatus(existing.delivery_status, nextStatus)) {
    return c.json({
      ok: true,
      matched: true,
      updated: false,
      status: existing.delivery_status,
    });
  }

  const detail = extractDeliveryDetail(parsed);
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE mail_submissions SET delivery_status = ?, delivery_detail = COALESCE(?, delivery_detail), delivery_updated_at = ? WHERE account_id = ? AND idempotency_key = ?",
    ).bind(nextStatus, detail, now, existing.account_id, existing.idempotency_key),
    ...jmapChangeStatements(c.env.DB, existing.account_id, [
      { entity: "Email", objectId: existing.message_id, changeType: "updated" },
      { entity: "EmailSubmission", objectId: existing.message_id, changeType: "updated" },
    ]),
  ]);

  const notifyPromise = notifyAccountRealtime(c.env, {
    type: "state.changed",
    accountId: existing.account_id,
    messageId: existing.message_id,
    folder: "sent",
    timestamp: Date.now(),
  });
  try {
    c.executionCtx.waitUntil(notifyPromise);
  } catch {
    await notifyPromise;
  }

  return c.json({
    ok: true,
    matched: true,
    updated: true,
    messageId: existing.message_id,
    status: nextStatus,
  });
});
