import { Hono } from "hono";
import type { Env } from "./env";
import { HttpError, json, readJson } from "./http";
import { resolveSiteName } from "./site";
import type { AppEnv } from "./types";

type Kind = "webhook" | "telegram" | "ntfy" | "bark";
type Mode = "inherit" | "override" | "off";
type Scope = { accountId: number; address: string | null };

type Channel = {
  kind: Kind;
  enabled: number;
  url: string | null;
  topic: string | null;
  chat_id: string | null;
  secret_ciphertext: string | null;
};

type StoredChannel = Channel & { mode: Mode } & (
    | { id: number; revision: number }
    | { id: null; revision: null }
  );

type ConfiguredChannel = Channel &
  (
    | { kind: "webhook"; url: string }
    | { kind: "telegram"; chat_id: string; secret_ciphertext: string }
    | { kind: "ntfy"; url: string; topic: string }
    | { kind: "bark"; url: string; secret_ciphertext: string }
  );

type ProviderRequest = { url: URL; body: string; headers: Headers };

type Delivery = {
  message_id: string;
  alias: string;
  kind: Kind;
  channel_id: number;
  channel_revision: number;
  attempts: number;
};

type MailEvent = { type: "mail.received"; eventId: string; alias: string; link?: string };
type NotificationEvent = MailEvent | { type: "notification.test"; eventId: string };

type Reason =
  | "configuration"
  | "configuration_changed"
  | "destination"
  | "dns"
  | "redirect"
  | "http"
  | "provider"
  | "response"
  | "timeout"
  | "network"
  | "lease_expired";
type AuditOutcome = "sent" | "retrying" | "failed" | "unknown" | "cancelled";
type Result = {
  outcome: Exclude<AuditOutcome, "retrying"> | "temporary";
  reason?: Reason;
  status?: number;
  retryAfter?: number;
};
type Audit = { outcome: AuditOutcome; reason: Reason | null; http_status: number | null };

const encoder = new TextEncoder();
const maxAttempts = 3;
const leaseMs = 120_000;
const timeoutMs = 5_000;
const maxRetryMs = 86_400_000;

/** Append immediately after the mail INSERT in the same D1 batch. */
export function notificationStatements(
  db: D1Database,
  mail: { id: string; alias: string; accountId: number },
): D1PreparedStatement[] {
  return [
    db
      .prepare(`
    INSERT INTO notification_deliveries (message_id, kind, channel_id, channel_revision, alias, due_at)
    SELECT ?, e.kind, c.id, c.revision, e.address, ?
    FROM notification_channel_selection e JOIN notification_channels c ON c.id = e.channel_id
    WHERE changes() = 1 AND e.account_id = ? AND e.address = ? AND e.active = 1 AND e.mode <> 'off' AND c.enabled = 1
    ON CONFLICT (message_id, kind) DO NOTHING
  `)
      .bind(mail.id, Date.now(), mail.accountId, mail.alias),
  ];
}

function publicV4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const [a, b, c, d] = host.split(".").map(Number);
  return (
    b <= 255 &&
    c <= 255 &&
    d <= 255 &&
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

function publicV6(address: string): boolean {
  if (!/^[a-f0-9:.]+$/i.test(address)) return false;
  try {
    const [first, second] = new URL(`https://[${address}]/`).hostname.slice(1, -1).split(":");
    const a = Number.parseInt(first, 16);
    const b = Number.parseInt(second || "0", 16);
    return (
      a >= 0x2000 &&
      a < 0x4000 &&
      !(a === 0x2001 && (b <= 0x01ff || b === 0x0db8)) &&
      a !== 0x2002 &&
      a !== 0x3ffe &&
      !(a === 0x3fff && b < 0x1000)
    );
  } catch {
    return false;
  }
}

export function validatePublicHttpsUrl(value: string, allowQuery = false): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, "Use a public HTTPS webhook URL.");
  }
  const host = url.hostname.replace(/\.$/, "");
  const publicHost = host.startsWith("[")
    ? publicV6(host.slice(1, -1))
    : /^\d+(\.\d+){3}$/.test(host)
      ? publicV4(host)
      : /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
          host,
        ) && !/(?:^|\.)(?:localhost|local|localdomain|internal|lan|onion|home\.arpa)$/.test(host);
  const authority = value.slice(8).split("/", 1)[0];
  const forbiddenPattern = allowQuery
    ? /[\\\s\u0000-\u001f\u007f#]/
    : /[\\\s\u0000-\u001f\u007f?#]/;
  if (
    !/^https:\/\//i.test(value) ||
    forbiddenPattern.test(value) ||
    !authority ||
    authority.includes("@") ||
    url.username ||
    url.password ||
    !publicHost
  ) {
    throw new HttpError(400, "Use a public HTTPS URL without credentials or a fragment.");
  }
  url.hostname = host;
  return url;
}

function notificationUrl(value: string): URL {
  return validatePublicHttpsUrl(value, false);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function responseObject(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) return null;
      text += decoder.decode(value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    return isObject(value) ? value : null;
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function checkDestination(
  url: URL,
  signal: AbortSignal,
): Promise<"dns" | "destination" | null> {
  const host = url.hostname;
  if (host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host)) return null;

  try {
    const answers = await Promise.all(
      (
        [
          ["A", 1, publicV4],
          ["AAAA", 28, publicV6],
        ] as const
      ).map(async ([type, code, isPublic]) => {
        const resolver = new URL("https://cloudflare-dns.com/dns-query");
        resolver.searchParams.set("name", host);
        resolver.searchParams.set("type", type);
        const response = await fetch(resolver, {
          headers: { Accept: "application/dns-json" },
          redirect: "manual",
          signal,
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          throw new Error("DNS request failed.");
        }
        const dns = await responseObject(response);
        if (!dns || dns.Status !== 0 || dns.TC === true)
          throw new Error("DNS response was incomplete.");
        const records = dns.Answer ?? [];
        if (!Array.isArray(records)) throw new Error("DNS response was invalid.");
        return records
          .filter((record) => isObject(record) && record.type === code)
          .map((record) => typeof record.data === "string" && isPublic(record.data));
      }),
    );
    const addresses = answers.flat();
    if (addresses.includes(false)) return "destination";
    return addresses.length ? null : "dns";
  } catch {
    return "dns";
  }
}

async function secretKey(env: Env): Promise<CryptoKey> {
  const encoded = env.NOTIFICATION_SECRET;
  if (!encoded || !/^[0-9a-f]{64}$/i.test(encoded)) {
    throw new HttpError(503, "Notification credential encryption is unavailable.");
  }
  const bytes = Uint8Array.from({ length: 32 }, (_, index) =>
    Number.parseInt(encoded.slice(index * 2, index * 2 + 2), 16),
  );
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function secretParams(kind: string, iv: Uint8Array<ArrayBuffer>) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(`lithemail/notifications/v1/${kind}`),
  };
}

export async function encryptSecret(env: Env, kind: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    secretParams(kind, iv),
    await secretKey(env),
    encoder.encode(secret),
  );
  return `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...new Uint8Array(sealed)))}`;
}

export async function decryptSecret(
  env: Env,
  kind: string,
  ciphertext: string | null,
): Promise<string | null> {
  if (!ciphertext) return null;
  const [iv, sealed] = ciphertext
    .split(".")
    .map((base64) => Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)));
  const secret = await crypto.subtle.decrypt(secretParams(kind, iv), await secretKey(env), sealed);
  return new TextDecoder().decode(secret);
}

function field(
  input: Record<string, unknown>,
  name: string,
  existing: string | null,
  maxLength: number,
): string | null {
  if (!(name in input)) return existing;
  const value = input[name];
  if (typeof value !== "string" || value.length > maxLength)
    throw new HttpError(400, `Invalid ${name}.`);
  return value || null;
}

function requireConfigured(channel: Channel): channel is ConfiguredChannel {
  switch (channel.kind) {
    case "webhook":
      return !!channel.url;
    case "telegram":
      return !!(channel.chat_id && channel.secret_ciphertext);
    case "ntfy":
      return !!(channel.url && channel.topic);
    case "bark":
      return !!(channel.url && channel.secret_ciphertext);
  }
}

async function updateChannel(
  request: Request,
  env: Env,
  scope: Scope,
  channel: StoredChannel,
): Promise<Response> {
  const input = await readJson(request);
  const mode = "mode" in input ? input.mode : "override";
  if (mode !== "override" && (scope.address === null || (mode !== "inherit" && mode !== "off"))) {
    throw new HttpError(400, "Invalid notification mode.");
  }
  if ((mode === "override" || "enabled" in input) && typeof input.enabled !== "boolean") {
    throw new HttpError(400, "enabled must be a boolean.");
  }
  const { kind } = channel;
  const fields = [
    "mode",
    "enabled",
    "secret",
    ...(kind === "telegram" ? ["chatId"] : kind === "ntfy" ? ["url", "topic"] : ["url"]),
  ];
  if (Object.keys(input).some((name) => !fields.includes(name)))
    throw new HttpError(400, "Unexpected notification setting.");

  const next: StoredChannel = { ...channel, mode };
  if (mode === "override") {
    const defaultUrl =
      kind === "ntfy" ? "https://ntfy.sh/" : kind === "bark" ? "https://api.day.app/" : null;
    const urlValue = field(input, "url", channel.url, 2048);
    next.url = urlValue ? notificationUrl(urlValue).href : defaultUrl;
    next.topic = field(input, "topic", channel.topic, 64);
    if (next.topic && !/^[-_A-Za-z0-9]+$/.test(next.topic))
      throw new HttpError(400, "Invalid ntfy topic.");
    next.chat_id = field(input, "chatId", channel.chat_id, 64);
    if (next.chat_id && !/^(?:-?[0-9]+|@[A-Za-z0-9_]+)$/.test(next.chat_id))
      throw new HttpError(400, "Invalid Telegram chat ID.");

    if ("secret" in input) {
      const secret = field(input, "secret", null, 1024);
      if (
        secret &&
        ((kind === "telegram" && !/^\d+:[A-Za-z0-9_-]+$/.test(secret)) ||
          (kind === "ntfy" && !/^[A-Za-z0-9._~+/-]+=*$/.test(secret)) ||
          (kind === "bark" && !/^[!-~]+$/.test(secret)))
      )
        throw new HttpError(400, "Invalid notification credential.");
      next.secret_ciphertext = secret ? await encryptSecret(env, kind, secret) : null;
    }

    next.enabled = Number(input.enabled);
    if (next.enabled && !requireConfigured(next)) {
      throw new HttpError(400, "Complete this channel’s settings before enabling it.");
    }
    if (next.enabled && next.secret_ciphertext && !("secret" in input)) {
      try {
        await decryptSecret(env, next.kind, next.secret_ciphertext);
      } catch {
        throw new HttpError(
          503,
          "The saved notification credential could not be decrypted. Check the encryption key or replace the credential.",
        );
      }
    }
  }
  if (
    next.mode === channel.mode &&
    next.enabled === channel.enabled &&
    next.url === channel.url &&
    next.topic === channel.topic &&
    next.chat_id === channel.chat_id &&
    next.secret_ciphertext === channel.secret_ciphertext
  )
    return json({ ok: true });

  const values = [
    next.mode,
    next.enabled,
    next.url,
    next.topic,
    next.chat_id,
    next.secret_ciphertext,
  ];
  const result = await (channel.id === null
    ? env.DB.prepare(`
        INSERT INTO notification_channels (account_id, address, kind, mode, enabled, url, topic, chat_id, secret_ciphertext)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
      `).bind(scope.accountId, scope.address, kind, ...values)
    : env.DB.prepare(`
        UPDATE notification_channels SET mode = ?, enabled = ?, url = ?, topic = ?, chat_id = ?, secret_ciphertext = ?, revision = revision + 1
        WHERE id = ? AND revision = ?
      `).bind(...values, channel.id, channel.revision)
  ).run();
  if (result.meta.changes !== 1)
    throw new HttpError(409, "Channel settings changed. Reload and try again.");
  return json({ ok: true });
}

function eventFor(delivery: Delivery, publicUrl: string | undefined): MailEvent {
  const event: MailEvent = {
    type: "mail.received",
    eventId: delivery.message_id,
    alias: delivery.alias,
  };
  const url = publicUrl ? URL.parse("/", publicUrl) : null;
  if (
    url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password
  ) {
    url.searchParams.set("mail", delivery.message_id);
    event.link = url.href;
  }
  return event;
}

async function providerRequest(
  channel: ConfiguredChannel,
  event: NotificationEvent,
  env: Env,
): Promise<ProviderRequest> {
  const secret = await decryptSecret(env, channel.kind, channel.secret_ciphertext);
  const headers = new Headers({ "Content-Type": "application/json" });
  const link = event.type === "mail.received" ? event.link : undefined;
  const siteName = resolveSiteName(env);
  const title = event.type === "mail.received" ? "New mail" : `${siteName} test`;
  const message =
    event.type === "mail.received"
      ? `New mail for ${event.alias}`
      : `This is a ${siteName} test notification.`;
  const text = `${message}\nEvent: ${event.eventId}`;

  switch (channel.kind) {
    case "webhook": {
      const body = JSON.stringify(event);
      headers.set("X-LitheMail-Event-ID", event.eventId);
      if (secret) {
        const key = await crypto.subtle.importKey(
          "raw",
          encoder.encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
        const hex = Array.from(new Uint8Array(mac), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        headers.set("X-LitheMail-Signature", `sha256=${hex}`);
      }
      return { url: notificationUrl(channel.url), body, headers };
    }
    case "telegram": {
      const url = notificationUrl(`https://api.telegram.org/bot${secret}/sendMessage`);
      const body = JSON.stringify({
        chat_id: channel.chat_id,
        text: link ? `${text}\n${link}` : text,
        link_preview_options: { is_disabled: true },
      });
      return { url, body, headers };
    }
    case "ntfy": {
      if (secret) headers.set("Authorization", `Bearer ${secret}`);
      const url = notificationUrl(channel.url);
      const body = JSON.stringify({ topic: channel.topic, title, message: text, click: link });
      return { url, body, headers };
    }
    case "bark": {
      const url = notificationUrl(channel.url);
      const path = url.pathname.replace(/\/+$/, "");
      url.pathname = path.endsWith("/push") ? path : `${path}/push`;
      const body = JSON.stringify({ device_key: secret, title, body: text, url: link });
      return { url, body, headers };
    }
  }
}

function retryDelay(header: string | null): number {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  return Math.max(0, Date.parse(header) - Date.now()) || 0;
}

async function deliver(env: Env, channel: Channel, event: NotificationEvent): Promise<Result> {
  if (!requireConfigured(channel)) return { outcome: "failed", reason: "configuration" };
  let outbound: ProviderRequest;
  try {
    outbound = await providerRequest(channel, event, env);
  } catch {
    return { outcome: "failed", reason: "configuration" };
  }
  const signal = AbortSignal.timeout(timeoutMs);
  const destination = await checkDestination(outbound.url, signal);
  if (destination) return { outcome: "failed", reason: destination };
  if (signal.aborted) return { outcome: "failed", reason: "dns" };

  let response: Response;
  try {
    response = await fetch(outbound.url, {
      method: "POST",
      body: outbound.body,
      headers: outbound.headers,
      redirect: "manual",
      signal,
    });
  } catch {
    return { outcome: "unknown", reason: signal.aborted ? "timeout" : "network" };
  }

  const status = response.status;
  const needsBody =
    channel.kind !== "webhook" && (response.ok || (channel.kind === "telegram" && status === 429));
  const payload = needsBody ? await responseObject(response) : null;
  if (!needsBody) void response.body?.cancel().catch(() => {});

  if (status >= 300 && status < 400) return { outcome: "failed", reason: "redirect", status };
  const parameters = payload?.parameters;
  const telegramDelay =
    isObject(parameters) && typeof parameters.retry_after === "number" && parameters.retry_after > 0
      ? parameters.retry_after * 1000
      : 0;
  if (
    status === 429 ||
    (status === 503 && response.headers.has("Retry-After")) ||
    (channel.kind === "telegram" && payload?.ok === false && payload.error_code === 429)
  ) {
    return {
      outcome: "temporary",
      reason: "http",
      status,
      retryAfter: Math.max(telegramDelay, retryDelay(response.headers.get("Retry-After"))),
    };
  }
  if (!response.ok)
    return { outcome: status >= 500 ? "unknown" : "failed", reason: "http", status };
  if (
    channel.kind === "webhook" ||
    (channel.kind === "telegram" && payload?.ok === true) ||
    (channel.kind === "ntfy" &&
      payload?.event === "message" &&
      payload.topic === channel.topic &&
      typeof payload.id === "string") ||
    (channel.kind === "bark" && payload?.code === 200)
  )
    return { outcome: "sent", status };
  if (
    (channel.kind === "telegram" && payload?.ok === false) ||
    (channel.kind === "bark" && typeof payload?.code === "number")
  ) {
    return { outcome: "failed", reason: "provider", status };
  }
  return { outcome: "unknown", reason: signal.aborted ? "timeout" : "response", status };
}

const reasonLabels: Record<Reason, string> = {
  configuration: "check channel settings or credentials",
  configuration_changed: "channel settings changed",
  destination: "nonpublic destination blocked",
  dns: "public DNS lookup failed",
  redirect: "redirect blocked",
  http: "provider HTTP response",
  provider: "provider rejected the request",
  response: "unrecognized provider response",
  timeout: "request timed out",
  network: "network error",
  lease_expired: "previous delivery run was interrupted",
};
const outcomeLabels: Record<AuditOutcome, string> = {
  sent: "Sent",
  retrying: "Retry scheduled",
  failed: "Failed",
  unknown: "Delivery unknown",
  cancelled: "Cancelled",
};

function statusLabel(audit: Audit): string {
  const details = [
    audit.reason && reasonLabels[audit.reason],
    audit.http_status && `HTTP ${audit.http_status}`,
  ].filter(Boolean);
  return details.length
    ? `${outcomeLabels[audit.outcome]} (${details.join(", ")})`
    : outcomeLabels[audit.outcome];
}

async function handleNotifications(
  request: Request,
  env: Env,
  accountId: number,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const address = url.searchParams.get("address")?.trim().toLowerCase() ?? null;
  if (path === "/api/notifications") {
    if (request.method !== "GET") throw new HttpError(405, "Method not allowed.");
    type Listed = Pick<Channel, "kind" | "enabled" | "url" | "topic" | "chat_id"> & {
      mode: Mode;
      has_secret: number;
      outcome: AuditOutcome | null;
      reason: Reason | null;
      http_status: number | null;
    };
    const { results } = await env.DB.prepare(`
      SELECT e.kind, e.mode, e.active = 1 AND e.mode <> 'off' AND COALESCE(c.enabled, 0) = 1 AS enabled,
             c.url, c.topic, c.chat_id, c.secret_ciphertext IS NOT NULL AS has_secret,
             r.outcome, r.reason, r.http_status
      FROM notification_channel_selection e
      LEFT JOIN notification_channels c ON c.id = e.channel_id
      LEFT JOIN notification_results r ON r.id = (
        SELECT id FROM notification_results
        WHERE channel_id = c.id AND channel_revision = c.revision ${address === null ? "" : "AND alias = e.address"}
        ORDER BY id DESC LIMIT 1
      )
      WHERE e.account_id = ? AND e.address IS ?
      ORDER BY CASE e.kind WHEN 'webhook' THEN 1 WHEN 'telegram' THEN 2 WHEN 'ntfy' THEN 3 ELSE 4 END
    `)
      .bind(accountId, address)
      .all<Listed>();
    if (!results.length) throw new HttpError(404, "Mailbox not found.");
    const channels = results.map((row) => ({
      kind: row.kind,
      mode: row.mode,
      source: address !== null && row.mode !== "inherit" ? "alias" : "account",
      enabled: !!row.enabled,
      url: row.url ?? undefined,
      topic: row.topic ?? undefined,
      chatId: row.chat_id ?? undefined,
      hasSecret: !!row.has_secret,
      lastStatus: row.outcome
        ? statusLabel({ outcome: row.outcome, reason: row.reason, http_status: row.http_status })
        : undefined,
    }));
    return json({ channels });
  }

  if (path === "/api/notifications/deliveries") {
    if (request.method !== "GET") throw new HttpError(405, "Method not allowed.");
    const rawLimit = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
    type DeliveryRow = {
      id: number;
      kind: Kind;
      alias: string | null;
      message_id: string | null;
      subject: string | null;
      attempt: number;
      outcome: AuditOutcome;
      reason: Reason | null;
      http_status: number | null;
      recorded_at: number;
    };
    const { results } = await env.DB.prepare(`
      SELECT r.id, c.kind, COALESCE(r.alias, c.address) AS alias,
             r.message_id, m.subject, r.attempt, r.outcome, r.reason, r.http_status, r.recorded_at
      FROM notification_results r
      JOIN notification_channels c ON c.id = r.channel_id
      LEFT JOIN mail_messages m ON m.id = r.message_id AND m.account_id = c.account_id
      WHERE c.account_id = ?
      ORDER BY r.id DESC
      LIMIT ?
    `)
      .bind(accountId, limit)
      .all<DeliveryRow>();
    return json({
      deliveries: results.map((row) => ({
        id: row.id,
        kind: row.kind,
        alias: row.alias ?? "",
        messageId: row.message_id ?? undefined,
        subject: row.subject ?? undefined,
        attempt: row.attempt,
        outcome: row.outcome,
        reason: row.reason ?? undefined,
        httpStatus: row.http_status ?? undefined,
        statusLabel: statusLabel({
          outcome: row.outcome,
          reason: row.reason,
          http_status: row.http_status,
        }),
        recordedAt: row.recorded_at,
      })),
    });
  }

  const routes = path.match(/^\/api\/notifications\/(webhook|telegram|ntfy|bark)(\/test)?$/);
  if (!routes) throw new HttpError(404, "Notification endpoint not found.");
  const [, kind, testRoute] = routes;
  if (request.method !== (testRoute ? "POST" : "PUT"))
    throw new HttpError(405, "Method not allowed.");

  const channel = await env.DB.prepare(`
    SELECT e.kind, e.mode, e.active, c.id, c.revision, COALESCE(c.enabled, 0) AS enabled, c.url, c.topic, c.chat_id, c.secret_ciphertext
    FROM notification_channel_selection e
    LEFT JOIN notification_channels c ON c.id = ${testRoute ? "e.channel_id" : "e.local_id"}
    WHERE e.account_id = ? AND e.address IS ? AND e.kind = ?
  `)
    .bind(accountId, address, kind)
    .first<StoredChannel & { active: number }>();
  if (!channel) throw new HttpError(404, "Mailbox not found.");
  if (!testRoute) return updateChannel(request, env, { accountId, address }, channel);
  if (!channel.active || channel.mode === "off")
    throw new HttpError(400, "Notifications are off for this mailbox.");
  if (channel.id === null)
    throw new HttpError(400, "Complete this channel’s settings before testing it.");

  const result = await deliver(env, channel, {
    type: "notification.test",
    eventId: crypto.randomUUID(),
  });
  const outcome = result.outcome === "temporary" ? "failed" : result.outcome;
  await env.DB.prepare(`
    INSERT INTO notification_results (channel_id, channel_revision, alias, attempt, outcome, reason, http_status, recorded_at)
    VALUES (?, ?, ?, 1, ?, ?, ?, ?)
  `)
    .bind(
      channel.id,
      channel.revision,
      address,
      outcome,
      result.reason ?? null,
      result.status ?? null,
      Date.now(),
    )
    .run();
  if (outcome === "sent") return json({ ok: true });
  throw new HttpError(
    result.reason === "configuration" ? 400 : 502,
    statusLabel({
      outcome,
      reason: result.reason ?? null,
      http_status: result.status ?? null,
    }),
  );
}

export const notificationRoutes = new Hono<AppEnv>();
notificationRoutes.get("/", (c) => handleNotifications(c.req.raw, c.env, c.get("accountId")));
notificationRoutes.get("/deliveries", (c) =>
  handleNotifications(c.req.raw, c.env, c.get("accountId")),
);
notificationRoutes.put("/:kind", (c) => handleNotifications(c.req.raw, c.env, c.get("accountId")));
notificationRoutes.post("/:kind/test", (c) =>
  handleNotifications(c.req.raw, c.env, c.get("accountId")),
);

export async function drainNotifications(env: Env, _origin?: string): Promise<void> {
  const start = Date.now();
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO notification_results (channel_id, channel_revision, alias, message_id, attempt, outcome, reason, recorded_at)
      SELECT channel_id, channel_revision, alias, message_id, attempts, 'unknown', 'lease_expired', ?
      FROM notification_deliveries WHERE state = 'sending' AND due_at <= ?
    `).bind(start, start),
    env.DB.prepare(`
      UPDATE notification_deliveries SET state = 'unknown', due_at = ? WHERE state = 'sending' AND due_at <= ?
    `).bind(start, start),
  ]);

  for (let processed = 0; processed < 12 && Date.now() - start < 23_000; processed++) {
    const now = Date.now();
    const delivery = await env.DB.prepare(`
      UPDATE notification_deliveries SET state = 'sending', attempts = attempts + 1, due_at = ?
      WHERE (message_id, kind) = (
        SELECT message_id, kind FROM notification_deliveries WHERE state = 'pending' AND due_at <= ?
        ORDER BY due_at, message_id, kind LIMIT 1
      )
      RETURNING message_id, alias, kind, channel_id, channel_revision, attempts
    `)
      .bind(now + leaseMs, now)
      .first<Delivery>();
    if (!delivery) return;

    const channel = await env.DB.prepare(`
      SELECT c.* FROM notification_channels c
      JOIN notification_channel_selection e ON e.account_id = c.account_id AND e.channel_id = c.id
      WHERE e.address = ? AND e.kind = ? AND e.active = 1 AND e.mode <> 'off'
        AND c.id = ? AND c.revision = ? AND c.enabled = 1
    `)
      .bind(delivery.alias, delivery.kind, delivery.channel_id, delivery.channel_revision)
      .first<Channel>();
    const result: Result = channel
      ? await deliver(env, channel, eventFor(delivery, env.PUBLIC_URL))
      : { outcome: "cancelled", reason: "configuration_changed" };
    const delay = Math.max(60_000 * 2 ** (delivery.attempts - 1), result.retryAfter ?? 0);
    const retry =
      result.outcome === "temporary" && delivery.attempts < maxAttempts && delay <= maxRetryMs;
    const outcome =
      result.outcome === "temporary" ? (retry ? "retrying" : "failed") : result.outcome;
    const state = retry ? "pending" : outcome;
    const recordedAt = Date.now();
    const { message_id, kind, attempts } = delivery;
    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO notification_results (channel_id, channel_revision, alias, message_id, attempt, outcome, reason, http_status, recorded_at)
        SELECT channel_id, channel_revision, alias, message_id, attempts, ?, ?, ?, ? FROM notification_deliveries
        WHERE message_id = ? AND kind = ? AND state = 'sending' AND attempts = ?
      `).bind(
        outcome,
        result.reason ?? null,
        result.status ?? null,
        recordedAt,
        message_id,
        kind,
        attempts,
      ),
      env.DB.prepare(`
        UPDATE notification_deliveries SET state = ?, due_at = ? WHERE message_id = ? AND kind = ? AND state = 'sending' AND attempts = ?
      `).bind(state, recordedAt + (retry ? delay : 0), message_id, kind, attempts),
    ]);
  }
}
