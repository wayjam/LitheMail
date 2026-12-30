import type { Env } from "./env";
import { HttpError } from "./http";
import { type Upload, base64, resend } from "./mail";

export type OutboundProvider = "resend" | "cloudflare";

export interface OutboundMessage {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  /** Pre-minted RFC 5322 Message-ID (with angle brackets) for deterministic retries and threading. */
  messageId: string;
  headers?: Record<string, string>;
  attachments?: Upload[];
  idempotencyKey: string;
}

export interface OutboundResult {
  provider: OutboundProvider;
  providerId: string;
  /** RFC 5322 Message-ID (with angle brackets) stored on the Sent message for reply threading. */
  messageId: string;
}

export interface ResendDomainEntry {
  apiKey?: string;
  from?: string;
}

export interface ResolvedResendConfig {
  apiKey: string;
  from: string;
  replyTo?: string;
  matchedDomain?: string;
}

export function mintMessageId(from: string, stableId?: string): string {
  const domain = from.split("@")[1]?.trim().toLowerCase() || "lithemail.local";
  const local = stableId && /^[a-z0-9._-]+$/i.test(stableId) ? stableId : crypto.randomUUID();
  return `<${local}@${domain}>`;
}

export function normalizeAngleMessageId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) return trimmed;
  return `<${trimmed.replace(/^<+|>+$/g, "")}>`;
}

export function parseResendDomainConfigs(raw?: string): Record<string, ResendDomainEntry> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const normalized: Record<string, ResendDomainEntry> = {};
    for (const [domain, value] of Object.entries(parsed as Record<string, unknown>)) {
      const key = domain.trim().toLowerCase();
      if (!key) continue;
      if (typeof value === "string" && value.trim()) {
        normalized[key] = { apiKey: value.trim() };
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        const obj = value as Record<string, unknown>;
        const apiKey = typeof obj.apiKey === "string" ? obj.apiKey.trim() : undefined;
        const from = typeof obj.from === "string" ? obj.from.trim() : undefined;
        if (apiKey || from) {
          normalized[key] = { ...(apiKey ? { apiKey } : {}), ...(from ? { from } : {}) };
        }
      }
    }
    return normalized;
  } catch {
    return {};
  }
}

export function resolveResendConfigForFrom(env: Env, from: string): ResolvedResendConfig | null {
  const domain = from.split("@")[1]?.trim().toLowerCase() ?? "";
  const configs = parseResendDomainConfigs(env.RESEND_DOMAIN_CONFIGS);
  const entry = (domain ? configs[domain] : undefined) ?? configs["*"];
  const apiKey = entry?.apiKey?.trim() || env.RESEND_API_KEY?.trim() || "";
  if (!apiKey) return null;

  const overrideFrom = entry?.from?.trim();
  if (overrideFrom && overrideFrom.toLowerCase() !== from.trim().toLowerCase()) {
    return {
      apiKey,
      from: overrideFrom,
      replyTo: from,
      matchedDomain: domain && configs[domain] ? domain : configs["*"] ? "*" : undefined,
    };
  }

  return {
    apiKey,
    from,
    matchedDomain: domain && configs[domain] ? domain : configs["*"] ? "*" : undefined,
  };
}

export function hasResendConfigured(env: Env, from?: string): boolean {
  if (from) return resolveResendConfigForFrom(env, from) !== null;
  if (env.RESEND_API_KEY?.trim()) return true;
  const configs = parseResendDomainConfigs(env.RESEND_DOMAIN_CONFIGS);
  return Object.values(configs).some((entry) => Boolean(entry.apiKey));
}

export function resolveOutboundProvider(env: Env, from?: string): OutboundProvider {
  const configured = env.OUTBOUND_PROVIDER?.trim().toLowerCase();
  if (configured === "cloudflare") {
    if (!env.EMAIL) {
      throw new HttpError(503, "Cloudflare Email Sending binding (EMAIL) is not configured.");
    }
    return "cloudflare";
  }
  if (configured === "resend") {
    if (!hasResendConfigured(env, from)) {
      throw new HttpError(503, "Resend is not configured for this sender domain.");
    }
    return "resend";
  }
  // Auto mode: keep Resend as default when configured; otherwise use Cloudflare Email Sending if bound.
  if (hasResendConfigured(env, from)) return "resend";
  if (env.EMAIL) return "cloudflare";
  throw new HttpError(
    503,
    "No outbound mail provider is configured (set RESEND_API_KEY, RESEND_DOMAIN_CONFIGS, or bind EMAIL).",
  );
}

async function sendViaResend(env: Env, message: OutboundMessage): Promise<OutboundResult> {
  const resolved = resolveResendConfigForFrom(env, message.from);
  if (!resolved) {
    throw new HttpError(503, "Resend is not configured for this sender domain.");
  }
  const headers: Record<string, string> = {
    ...(message.headers ?? {}),
    "Message-ID": message.messageId,
  };
  const hasExplicitReplyTo = Object.keys(headers).some((k) => k.toLowerCase() === "reply-to");
  const payload = {
    from: resolved.from,
    to: message.to,
    ...(message.cc?.length ? { cc: message.cc } : {}),
    ...(message.bcc?.length ? { bcc: message.bcc } : {}),
    ...(resolved.replyTo && !hasExplicitReplyTo ? { reply_to: resolved.replyTo } : {}),
    subject: message.subject,
    text: message.text,
    ...(message.html ? { html: message.html } : {}),
    headers,
    attachments: message.attachments?.length
      ? message.attachments.map(({ name, type, content }) => ({
          filename: name,
          content_type: type,
          content: base64(
            content instanceof ArrayBuffer
              ? content
              : (content.buffer.slice(
                  content.byteOffset,
                  content.byteOffset + content.byteLength,
                ) as ArrayBuffer),
          ),
        }))
      : undefined,
  };
  const providerId = await resend(resolved.apiKey, message.idempotencyKey, payload);
  return {
    provider: "resend",
    providerId,
    messageId: message.messageId,
  };
}

async function sendViaCloudflare(env: Env, message: OutboundMessage): Promise<OutboundResult> {
  if (!env.EMAIL) {
    throw new HttpError(503, "Cloudflare Email Sending binding (EMAIL) is not configured.");
  }
  const headers: Record<string, string> = {
    ...(message.headers ?? {}),
    "Message-ID": message.messageId,
  };
  let result: { messageId?: string } | undefined;
  try {
    result = await env.EMAIL.send({
      from: message.from,
      to: message.to,
      ...(message.cc?.length ? { cc: message.cc } : {}),
      ...(message.bcc?.length ? { bcc: message.bcc } : {}),
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      headers,
      attachments: message.attachments?.length
        ? message.attachments.map(({ name, type, content }) => ({
            filename: name,
            type,
            content,
            disposition: "attachment" as const,
          }))
        : undefined,
    });
  } catch (cause) {
    const detail =
      cause instanceof Error && cause.message ? cause.message : "Cloudflare Email Sending failed.";
    throw Object.assign(new HttpError(502, `Cloudflare Email Sending error: ${detail}`), { cause });
  }
  const returnedId = result?.messageId?.trim();
  const messageId = returnedId ? normalizeAngleMessageId(returnedId) : message.messageId;
  return {
    provider: "cloudflare",
    providerId: returnedId || messageId,
    messageId,
  };
}

export async function sendOutbound(env: Env, message: OutboundMessage): Promise<OutboundResult> {
  const provider = resolveOutboundProvider(env, message.from);
  if (provider === "cloudflare") {
    return sendViaCloudflare(env, message);
  }
  return sendViaResend(env, message);
}
