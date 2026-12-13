import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import PostalMime from "postal-mime";
import { isBulkMail } from "./bulk-mail";
import { authAccount, getDb, mailAddresses } from "./db";
import type { Env } from "./env";
import { HttpError, json, readValidatedJson } from "./http";
import { notificationStatements } from "./notifications";
import { evaluateInboundRules, ruleHookStatements } from "./rules";
import {
  cfSyncSchema,
  createAddressSchema,
  setAddressStateSchema,
  setCatchAllSchema,
  setDefaultAddressSchema,
  setTempPurgePolicySchema,
  updateAddressMetaSchema,
} from "./schemas";
import type { AppEnv } from "./types";

export type OriginalFolder = "inbox" | "sent" | "drafts";
export type MailFolder = OriginalFolder | "archive" | "trash";
export type MailBody = { text: string; html: string };
export type StoredBody =
  | { body_key: null; text_body: string; html_body: string }
  | { body_key: string; text_body: null; html_body: null };
export type Attachment = { position: number; name: string; size: number; type: string };
export type Upload = Attachment & { content: ArrayBuffer | Uint8Array };
export type Thread = {
  internet_message_id: string | null;
  internet_references: string | null;
  thread_id?: string | null;
};
export type JmapEntity = "Mailbox" | "Thread" | "Email" | "Identity" | "EmailSubmission";
export type JmapChangeType = "created" | "updated" | "destroyed";

const MAX_INBOUND_SIZE = 25 * 1024 * 1024;
export const MAX_D1_BODY_BYTES = 1_900_000;
export const MAX_SEND_FILES_SIZE = 20 * 1024 * 1024;
export const MAX_SEND_BODY_SIZE = 1024 * 1024;
export const RESEND_TIMEOUT = 15_000;
export const RESEND_KEY_LIFETIME = 24 * 60 * 60 * 1000;
export const SEND_LIMIT = 30;
export const SEND_WINDOW = 60 * 60 * 1000;
const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DNS_NAME =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const GENERIC_TYPE = "application/octet-stream";
const encoder = new TextEncoder();

export function validLocal(local: string): boolean {
  return local.length <= 64 && LOCAL_PART.test(local);
}

export function validMailbox(value: string): boolean {
  const [local, domain, extra] = value.split("@");
  return (
    value.length <= 254 &&
    extra === undefined &&
    !!domain &&
    validLocal(local) &&
    DNS_NAME.test(domain)
  );
}

export async function sha256(value: string | ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    typeof value === "string" ? encoder.encode(value) : value,
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function contentKey(id: string, position?: number | string): string {
  const part = position === undefined ? "body.json" : `attachments/${position}`;
  return `mail/${id}/${part}`;
}

export function attachmentInfo(
  position: number,
  name: string | null,
  type: string,
  size: number,
): Attachment {
  const cleanName = Array.from(
    (name ?? "").replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069/\\]/g, "_").trim(),
  )
    .slice(0, 180)
    .join("")
    .toWellFormed();
  return {
    position,
    name:
      cleanName && cleanName !== "." && cleanName !== ".." ? cleanName : `attachment-${position}`,
    size,
    type: /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(type) && type.length <= 127 ? type : GENERIC_TYPE,
  };
}

export function previewOf({ text, html }: MailBody): string {
  const excerpt = text.trimStart().slice(0, 1024) || html.slice(0, 4096).replace(/<[^>]*>/g, " ");
  return excerpt.replace(/\s+/g, " ").trim().slice(0, 240);
}

export async function storeAttachments(env: Env, id: string, files: Upload[]): Promise<void> {
  await Promise.all(
    files.map(({ position, content }) => env.MAIL.put(contentKey(id, position), content)),
  );
}

export function attachmentStatements(
  db: D1Database,
  id: string,
  files: Attachment[],
): D1PreparedStatement[] {
  return files.map(({ position, name, size, type }) =>
    db
      .prepare(`
    INSERT INTO mail_attachments (message_id, position, name, size, type) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(message_id, position) DO NOTHING
  `)
      .bind(id, position, name, size, type),
  );
}

export function jmapChangeStatements(
  db: D1Database,
  accountId: number,
  changes: Array<{ entity: JmapEntity; objectId: string; changeType: JmapChangeType }>,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  const bumpedEntities = new Set<JmapEntity>();
  for (const { entity } of changes) {
    if (!bumpedEntities.has(entity)) {
      bumpedEntities.add(entity);
      statements.push(
        db
          .prepare(`
          INSERT INTO jmap_states (account_id, entity, state) VALUES (?1, ?2, 1)
          ON CONFLICT (account_id, entity) DO UPDATE SET state = state + 1
        `)
          .bind(accountId, entity),
      );
    }
  }
  for (const { entity, objectId, changeType } of changes) {
    statements.push(
      db
        .prepare(`
        INSERT INTO jmap_changelog (account_id, entity, state, object_id, change_type)
        SELECT ?1, ?2, state, ?3, ?4 FROM jmap_states WHERE account_id = ?1 AND entity = ?2
        ON CONFLICT (account_id, entity, state, object_id) DO UPDATE SET change_type = excluded.change_type
      `)
        .bind(accountId, entity, objectId, changeType),
    );
  }
  return statements;
}

export function messageIds(value: string | undefined): string[] {
  return value?.slice(0, 16_384).match(/<[!-;=-~]+>/g) ?? [];
}

export function threadHeaders(reply: Thread | null): Record<string, string> | undefined {
  if (!reply?.internet_message_id) return undefined;
  const id = reply.internet_message_id;
  const references = [
    ...new Set([...messageIds(reply.internet_references ?? undefined), id]),
  ].slice(-50);
  return { "In-Reply-To": id, References: references.join(" ") };
}

export async function resolveThreadId(
  db: D1Database,
  accountId: number,
  references: string[],
  fallbackKey: string,
): Promise<string> {
  if (references.length > 0) {
    const placeholders = references.map(() => "?").join(", ");
    const existing = await db
      .prepare(`
      SELECT thread_id FROM mail_messages
      WHERE account_id = ? AND internet_message_id IN (${placeholders}) AND thread_id IS NOT NULL
      LIMIT 1
    `)
      .bind(accountId, ...references)
      .first<{ thread_id: string }>();
    if (existing?.thread_id) return existing.thread_id;
  }
  const seed = references[0] ?? fallbackKey;
  return `t-${(await sha256(seed)).slice(0, 16)}`;
}

export function base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += 24_576) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24_576)));
  }
  return encoded;
}

export async function resend(apiKey: string, key: string, payload: object): Promise<string> {
  const signal = AbortSignal.timeout(RESEND_TIMEOUT);
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal,
    });
  } catch (cause) {
    if (signal.aborted) {
      throw Object.assign(new HttpError(504, "Resend timed out. Retry with the same draft."), {
        cause,
      });
    }
    throw Object.assign(new HttpError(502, "Could not reach Resend. Retry with the same draft."), {
      cause,
    });
  }
  if (!response.ok) {
    await response.body?.cancel();
    const status = response.status === 409 ? 409 : 502;
    throw new HttpError(
      status,
      `Resend returned HTTP ${response.status}. Retry with the same draft.`,
    );
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch (cause) {
    if (signal.aborted) {
      throw Object.assign(new HttpError(504, "Resend timed out. Retry with the same draft."), {
        cause,
      });
    }
    throw Object.assign(
      new HttpError(502, "Could not read Resend’s response. Retry with the same draft."),
      { cause },
    );
  }
  if (
    typeof result !== "object" ||
    result === null ||
    !("id" in result) ||
    typeof result.id !== "string" ||
    !result.id
  ) {
    throw new HttpError(502, "Resend returned no message ID. Retry with the same draft.");
  }
  return result.id;
}

export async function download(
  env: Env,
  key: string,
  name: string,
  type: string,
): Promise<Response> {
  const object = await env.MAIL.get(key);
  if (!object) throw new HttpError(404, "File not found.");
  const fallback = name.replace(/[^a-z0-9. _-]/gi, "_");
  const filename = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new Response(object.body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${filename}`,
      "Content-Length": String(object.size),
      "Content-Security-Policy": "sandbox",
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function configuredDomains(env: Env): string[] {
  const raw = env.MAIL_DOMAINS || env.MAIL_DOMAIN || "";
  const domains = raw
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase())
    .filter((d) => Boolean(d) && DNS_NAME.test(d));
  if (domains.length === 0) {
    throw new HttpError(500, "No mail domain configured.");
  }
  return [...new Set(domains)];
}

const TEMP_ADJECTIVES = [
  "amber",
  "brisk",
  "calm",
  "clear",
  "crisp",
  "dawn",
  "echo",
  "fern",
  "flint",
  "frost",
  "jade",
  "keen",
  "lumen",
  "mint",
  "mist",
  "nova",
  "oak",
  "pine",
  "quiet",
  "sage",
  "solar",
  "swift",
  "tide",
  "wild",
];
const TEMP_NOUNS = [
  "arc",
  "bay",
  "bird",
  "brook",
  "cloud",
  "cove",
  "crest",
  "drift",
  "finch",
  "fox",
  "glen",
  "grove",
  "hawk",
  "hill",
  "leaf",
  "lynx",
  "moon",
  "peak",
  "pond",
  "reed",
  "ridge",
  "spark",
  "star",
  "wave",
];

export function generateTempLocalPart(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const adj = TEMP_ADJECTIVES[bytes[0] % TEMP_ADJECTIVES.length];
  const noun = TEMP_NOUNS[bytes[1] % TEMP_NOUNS.length];
  const num = (((bytes[2] << 8) | bytes[3]) % 9000) + 1000;
  return `${adj}-${noun}-${num}`;
}

export type AliasKind = "permanent" | "temp" | "auto";

export async function createAliasForAccount(
  env: Env,
  accountId: number,
  options: {
    local?: string;
    domain?: string;
    kind?: AliasKind;
    note?: string | null;
    ttlMinutes?: number | null;
    autoPurge?: boolean;
  },
) {
  const kind: AliasKind =
    options.kind === "temp" ? "temp" : options.kind === "auto" ? "auto" : "permanent";
  const domains = configuredDomains(env);
  let domain = domains[0];
  if (typeof options.domain === "string" && options.domain.trim()) {
    const requested = options.domain.trim().toLowerCase();
    if (!domains.includes(requested)) {
      throw new HttpError(400, `Domain ${requested} is not a configured mail domain.`);
    }
    domain = requested;
  }

  const note =
    typeof options.note === "string" && options.note.trim()
      ? options.note.trim().slice(0, 120)
      : null;
  let expiresAt: number | null = null;
  if (
    typeof options.ttlMinutes === "number" &&
    Number.isFinite(options.ttlMinutes) &&
    options.ttlMinutes > 0
  ) {
    expiresAt = Math.floor(Date.now() / 1000) + Math.round(options.ttlMinutes * 60);
  }

  let autoPurge = 0;
  if (typeof options.autoPurge === "boolean") {
    autoPurge = options.autoPurge ? 1 : 0;
  } else if (kind === "temp") {
    const pref = await env.DB.prepare("SELECT temp_auto_purge FROM auth_account WHERE id = ?")
      .bind(accountId)
      .first<{ temp_auto_purge: number }>();
    autoPurge = pref?.temp_auto_purge === 1 ? 1 : 0;
  }

  const explicitLocal = typeof options.local === "string" ? options.local.trim().toLowerCase() : "";
  if (explicitLocal && !validLocal(explicitLocal)) {
    throw new HttpError(400, "Enter a valid alias local part.");
  }
  if (!explicitLocal && kind !== "temp") {
    throw new HttpError(400, "Enter a valid alias local part.");
  }

  const attempts = explicitLocal ? 1 : 5;
  for (let i = 0; i < attempts; i += 1) {
    const local = explicitLocal || generateTempLocalPart();
    const address = `${local}@${domain}`;
    const now = Math.floor(Date.now() / 1000);
    const created = await env.DB.prepare(`
      INSERT INTO mail_addresses (account_id, address, is_default, kind, note, expires_at, created_at, auto_purge)
      VALUES (
        ?1,
        ?2,
        CASE WHEN ?3 = 'permanent' AND NOT EXISTS (SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND is_default = 1) THEN 1 ELSE 0 END,
        ?3,
        ?4,
        ?5,
        ?6,
        ?7
      )
      ON CONFLICT(address) DO NOTHING
      RETURNING is_default
    `)
      .bind(accountId, address, kind, note, expiresAt, now, autoPurge)
      .first<{ is_default: number }>();
    if (created) {
      await env.DB.batch(
        jmapChangeStatements(env.DB, accountId, [
          { entity: "Identity", objectId: address, changeType: "created" },
        ]),
      );
      return {
        address,
        isDefault: created.is_default === 1,
        enabled: true,
        kind,
        note,
        expiresAt,
        createdAt: now,
        autoPurge: autoPurge === 1,
        purgedAt: null,
      };
    }
  }
  throw new HttpError(409, "This alias already exists.");
}

export async function setAliasEnabledForAccount(
  env: Env,
  accountId: number,
  address: string,
  enabled: boolean,
) {
  const normalized = address.trim().toLowerCase();
  const [updated, promoted] = await env.DB.batch<{ address: string; is_default: number }>([
    env.DB.prepare(`
      UPDATE mail_addresses
      SET enabled = ?1,
          is_default = CASE WHEN ?1 = 1 THEN is_default ELSE 0 END,
          expires_at = CASE WHEN ?1 = 1 AND expires_at IS NOT NULL AND expires_at <= unixepoch() THEN NULL ELSE expires_at END
      WHERE account_id = ?2 AND address = ?3 RETURNING address, is_default
    `).bind(Number(enabled), accountId, normalized),
    env.DB.prepare(`
      UPDATE mail_addresses SET is_default = 1
      WHERE account_id = ?1 AND address = (
        SELECT address FROM mail_addresses WHERE account_id = ?1 AND enabled = 1 AND kind = 'permanent' ORDER BY address LIMIT 1
      ) AND NOT EXISTS (SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND is_default = 1)
        AND EXISTS (SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND address = ?2)
      RETURNING address, is_default
    `).bind(accountId, normalized),
  ]);
  const alias = updated.results[0];
  if (!alias) throw new HttpError(404, "Alias not found.");
  await env.DB.batch(
    jmapChangeStatements(env.DB, accountId, [
      { entity: "Identity", objectId: normalized, changeType: "updated" },
    ]),
  );
  return {
    address: normalized,
    enabled,
    isDefault: alias.is_default === 1 || promoted.results[0]?.address === normalized,
  };
}

async function addresses(env: Env, accountId: number): Promise<Response> {
  const domains = configuredDomains(env);
  const db = getDb(env.DB);
  const [results, [account]] = await Promise.all([
    db
      .select({
        address: mailAddresses.address,
        isDefault: mailAddresses.isDefault,
        enabled: mailAddresses.enabled,
        kind: mailAddresses.kind,
        note: mailAddresses.note,
        expiresAt: mailAddresses.expiresAt,
        createdAt: mailAddresses.createdAt,
        autoPurge: mailAddresses.autoPurge,
        purgedAt: mailAddresses.purgedAt,
      })
      .from(mailAddresses)
      .where(eq(mailAddresses.accountId, accountId))
      .orderBy(desc(mailAddresses.isDefault), asc(mailAddresses.address)),
    db
      .select({
        catchAllEnabled: authAccount.catchAllEnabled,
        tempAutoPurge: authAccount.tempAutoPurge,
        tempPurgeGraceSeconds: authAccount.tempPurgeGraceSeconds,
      })
      .from(authAccount)
      .where(eq(authAccount.id, accountId))
      .limit(1),
  ]);
  const nowSec = Math.floor(Date.now() / 1000);
  return json({
    addresses: results.map(
      ({ address, isDefault, enabled, kind, note, expiresAt, createdAt, autoPurge, purgedAt }) => ({
        address,
        isDefault: isDefault === 1,
        enabled: enabled === 1 && (expiresAt === null || expiresAt > nowSec),
        kind: (kind ?? "permanent") as AliasKind,
        note: note ?? null,
        expiresAt: expiresAt ?? null,
        createdAt: createdAt ?? null,
        autoPurge: autoPurge === 1,
        purgedAt: purgedAt ?? null,
      }),
    ),
    domain: domains[0],
    domains,
    catchAllEnabled: account?.catchAllEnabled === 1,
    tempAutoPurge: account?.tempAutoPurge === 1,
    tempPurgeGraceSeconds: account?.tempPurgeGraceSeconds ?? 86400,
  });
}

async function createAddress(request: Request, env: Env, accountId: number): Promise<Response> {
  const body = await readValidatedJson(request, createAddressSchema);
  const created = await createAliasForAccount(env, accountId, body);
  return json(created, 201);
}

async function setDefaultAddress(request: Request, env: Env, accountId: number): Promise<Response> {
  const { address } = await readValidatedJson(request, setDefaultAddressSchema);
  const [, result] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE mail_addresses SET is_default = 0 WHERE account_id = ?1 AND is_default = 1 AND address <> ?2
      AND EXISTS (SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND address = ?2 AND enabled = 1)
    `).bind(accountId, address),
    env.DB.prepare(
      "UPDATE mail_addresses SET is_default = 1 WHERE account_id = ? AND address = ? AND enabled = 1",
    ).bind(accountId, address),
  ]);
  if (!result.meta.changes) throw new HttpError(404, "Alias not found.");
  await env.DB.batch(
    jmapChangeStatements(env.DB, accountId, [
      { entity: "Identity", objectId: address, changeType: "updated" },
    ]),
  );
  return json({ address, isDefault: true });
}

async function setAddressState(request: Request, env: Env, accountId: number): Promise<Response> {
  const { address, enabled } = await readValidatedJson(request, setAddressStateSchema);
  const updated = await setAliasEnabledForAccount(env, accountId, address, enabled);
  return json(updated);
}

async function updateAddressMeta(request: Request, env: Env, accountId: number): Promise<Response> {
  const input = await readValidatedJson(request, updateAddressMetaSchema);
  const { address } = input;
  const note =
    input.note === null
      ? null
      : typeof input.note === "string"
        ? input.note.trim().slice(0, 120) || null
        : undefined;
  const expiresAt =
    input.ttlMinutes === null
      ? null
      : typeof input.ttlMinutes === "number"
        ? Math.floor(Date.now() / 1000) + Math.round(input.ttlMinutes * 60)
        : undefined;
  const autoPurge = typeof input.autoPurge === "boolean" ? (input.autoPurge ? 1 : 0) : undefined;
  const updates: string[] = [];
  const bindings: (string | number | null)[] = [];
  if (note !== undefined) {
    updates.push("note = ?");
    bindings.push(note);
  }
  if (expiresAt !== undefined) {
    updates.push("expires_at = ?");
    bindings.push(expiresAt);
    if (expiresAt === null || expiresAt > Math.floor(Date.now() / 1000)) {
      updates.push("purged_at = NULL");
    }
  }
  if (autoPurge !== undefined) {
    updates.push("auto_purge = ?");
    bindings.push(autoPurge);
  }
  const result = await env.DB.prepare(
    `UPDATE mail_addresses SET ${updates.join(", ")} WHERE account_id = ? AND address = ?`,
  )
    .bind(...bindings, accountId, address)
    .run();
  if (!result.meta.changes) throw new HttpError(404, "Alias not found.");
  return json({
    ok: true,
    address,
    ...(note !== undefined ? { note } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(autoPurge !== undefined ? { autoPurge: autoPurge === 1 } : {}),
  });
}

async function setTempPurgePolicy(
  request: Request,
  env: Env,
  accountId: number,
): Promise<Response> {
  const input = await readValidatedJson(request, setTempPurgePolicySchema);
  const updates: string[] = [];
  const bindings: number[] = [];
  if (input.tempAutoPurge !== undefined) {
    updates.push("temp_auto_purge = ?");
    bindings.push(input.tempAutoPurge ? 1 : 0);
  }
  if (input.tempPurgeGraceSeconds !== undefined) {
    updates.push("temp_purge_grace_seconds = ?");
    bindings.push(input.tempPurgeGraceSeconds);
  }
  const updated = await env.DB.prepare(
    `UPDATE auth_account SET ${updates.join(", ")} WHERE id = ? RETURNING temp_auto_purge, temp_purge_grace_seconds`,
  )
    .bind(...bindings, accountId)
    .first<{ temp_auto_purge: number; temp_purge_grace_seconds: number }>();
  return json({
    tempAutoPurge: updated?.temp_auto_purge === 1,
    tempPurgeGraceSeconds: updated?.temp_purge_grace_seconds ?? 86400,
  });
}

async function setCatchAll(request: Request, env: Env, accountId: number): Promise<Response> {
  if (accountId !== 1) {
    throw new HttpError(403, "Only the administrator can manage domain catch-all.");
  }
  const { enabled } = await readValidatedJson(request, setCatchAllSchema);
  await env.DB.prepare("UPDATE auth_account SET catch_all_enabled = ? WHERE id = ?")
    .bind(Number(enabled), accountId)
    .run();
  return json({ catchAllEnabled: enabled });
}

export async function expireTempAliases(env: Env): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const expired = await env.DB.prepare(`
    UPDATE mail_addresses
    SET enabled = 0, is_default = 0
    WHERE enabled = 1 AND expires_at IS NOT NULL AND expires_at <= ?
    RETURNING account_id, address
  `)
    .bind(now)
    .all<{ account_id: number; address: string }>();
  if (expired.results.length > 0) {
    const byAccount = new Map<number, string[]>();
    for (const row of expired.results) {
      const list = byAccount.get(row.account_id) ?? [];
      list.push(row.address);
      byAccount.set(row.account_id, list);
    }
    const stmts: D1PreparedStatement[] = [];
    for (const [accountId, addrs] of byAccount) {
      stmts.push(
        env.DB.prepare(`
          UPDATE mail_addresses SET is_default = 1
          WHERE account_id = ?1 AND address = (
            SELECT address FROM mail_addresses WHERE account_id = ?1 AND enabled = 1 AND kind = 'permanent' ORDER BY address LIMIT 1
          ) AND NOT EXISTS (SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND is_default = 1)
        `).bind(accountId),
        ...jmapChangeStatements(
          env.DB,
          accountId,
          addrs.map((objectId) => ({
            entity: "Identity" as const,
            objectId,
            changeType: "updated" as const,
          })),
        ),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
  }

  // Purge messages & R2 blobs for expired temp aliases past their grace period
  const dueForPurge = await env.DB.prepare(`
    SELECT a.account_id, a.address
    FROM mail_addresses AS a
    JOIN auth_account AS acc ON acc.id = a.account_id
    WHERE a.auto_purge = 1
      AND a.purged_at IS NULL
      AND a.expires_at IS NOT NULL
      AND a.expires_at + acc.temp_purge_grace_seconds <= ?
    LIMIT 20
  `)
    .bind(now)
    .all<{ account_id: number; address: string }>();

  for (const target of dueForPurge.results) {
    const msgs = await env.DB.prepare(`
      SELECT id, mailbox, raw_key, body_key
      FROM mail_messages
      WHERE account_id = ? AND alias = ?
      LIMIT 50
    `)
      .bind(target.account_id, target.address)
      .all<{
        id: string;
        mailbox: MailFolder;
        raw_key: string | null;
        body_key: string | null;
      }>();

    if (msgs.results.length === 0) {
      await env.DB.prepare(
        "UPDATE mail_addresses SET purged_at = ? WHERE account_id = ? AND address = ?",
      )
        .bind(now, target.account_id, target.address)
        .run();
      continue;
    }

    const msgIds = msgs.results.map((m) => m.id);
    const placeholders = msgIds.map(() => "?").join(", ");
    const atts = await env.DB.prepare(
      `SELECT message_id, position FROM mail_attachments WHERE message_id IN (${placeholders})`,
    )
      .bind(...msgIds)
      .all<{ message_id: string; position: number }>();

    const r2Keys: string[] = [];
    for (const m of msgs.results) {
      if (m.raw_key) r2Keys.push(m.raw_key);
      if (m.body_key) r2Keys.push(m.body_key);
    }
    for (const att of atts.results) {
      r2Keys.push(contentKey(att.message_id, att.position));
    }

    const mailboxes = [...new Set(msgs.results.map((m) => m.mailbox))];
    const deleteStmts: D1PreparedStatement[] = [
      ...msgIds.map((id) =>
        env.DB.prepare("DELETE FROM mail_messages WHERE id = ? AND account_id = ?").bind(
          id,
          target.account_id,
        ),
      ),
      ...jmapChangeStatements(env.DB, target.account_id, [
        ...msgIds.map((objectId) => ({
          entity: "Email" as const,
          objectId,
          changeType: "destroyed" as const,
        })),
        ...mailboxes.map((objectId) => ({
          entity: "Mailbox" as const,
          objectId,
          changeType: "updated" as const,
        })),
      ]),
    ];
    if (msgs.results.length < 50) {
      deleteStmts.push(
        env.DB.prepare(
          "UPDATE mail_addresses SET purged_at = ? WHERE account_id = ? AND address = ?",
        ).bind(now, target.account_id, target.address),
      );
    }
    await env.DB.batch(deleteStmts);
    if (r2Keys.length > 0) {
      await Promise.allSettled(r2Keys.map((key) => env.MAIL.delete(key)));
    }
  }

  return expired.results.length;
}

function extractUnsubscribeUrl(
  headers: Array<{ key: string; value: string }> | undefined,
): string | null {
  const header = headers?.find((h) => h.key.toLowerCase() === "list-unsubscribe")?.value;
  if (!header) return null;
  const httpsMatch = /<(https:\/\/[^>]+)>/i.exec(header);
  if (httpsMatch) return httpsMatch[1];
  const mailtoMatch = /<(mailto:[^>]+)>/i.exec(header);
  return mailtoMatch ? mailtoMatch[1] : null;
}

function formatInboundSender(
  from: { name?: string; address?: string } | undefined,
  fallback: string,
): string {
  const address = from?.address?.trim() || fallback.trim();
  const rawName = from?.name
    ?.replace(/[\r\n\x00<>"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (rawName && rawName.toLowerCase() !== address.toLowerCase()) {
    return `${rawName} <${address}>`.slice(0, 998);
  }
  return address.slice(0, 998);
}

async function prepareInbound(
  env: Env,
  fromFallback: string,
  alias: string,
  accountId: number,
  bytes: ArrayBuffer,
) {
  const id = `in-${await sha256(JSON.stringify([accountId, alias, fromFallback, await sha256(bytes)]))}`;
  if (
    await env.DB.prepare("SELECT 1 FROM mail_messages WHERE id = ? AND account_id = ?")
      .bind(id, accountId)
      .first()
  )
    return null;
  const parsed = await PostalMime.parse(bytes);
  const body = { text: parsed.text ?? "", html: parsed.html ?? "" };
  const files = parsed.attachments.map(({ content, filename, mimeType }, index): Upload => {
    if (typeof content === "string") throw new Error("Expected binary MIME attachment content.");
    return { ...attachmentInfo(index + 1, filename, mimeType, content.byteLength), content };
  });
  const fitsInD1 =
    body.text.length + body.html.length <= MAX_D1_BODY_BYTES &&
    encoder.encode(body.text).byteLength + encoder.encode(body.html).byteLength <=
      MAX_D1_BODY_BYTES;
  const bodyRef: StoredBody = fitsInD1
    ? { text_body: body.text, html_body: body.html, body_key: null }
    : { text_body: null, html_body: null, body_key: contentKey(id) };
  await Promise.all([
    storeAttachments(env, id, files),
    bodyRef.body_key && env.MAIL.put(bodyRef.body_key, JSON.stringify(body)),
  ]);
  const msgId = messageIds(parsed.messageId)[0] ?? null;
  const refIds = messageIds(parsed.references).slice(-50);
  const inReplyTo = messageIds(parsed.inReplyTo);
  const allRefs = [...new Set([...inReplyTo, ...refIds])];
  const threadId = await resolveThreadId(env.DB, accountId, allRefs, msgId ?? id);
  const cc = (parsed.cc ?? [])
    .map((a) => a.address)
    .filter(Boolean)
    .join(", ");
  const listUnsubscribe = extractUnsubscribeUrl(parsed.headers);
  const isBulk = isBulkMail(parsed.headers).bulk;
  return {
    id,
    sender: formatInboundSender(parsed.from, fromFallback),
    cc: cc.slice(0, 998),
    subject: (parsed.subject ?? "").slice(0, 998),
    preview: previewOf(body),
    messageId: msgId,
    references: refIds.join(" ") || null,
    listUnsubscribe,
    isBulk,
    threadId,
    size: bytes.byteLength,
    bodyRef,
    files,
  };
}

export type DeliveredEmailInfo = {
  accountId: number;
  messageId: string;
  alias: string;
  folder: MailFolder;
};

export interface InboundEmailMessage {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
}

export async function handleEmail(
  message: InboundEmailMessage,
  env: Env,
): Promise<DeliveredEmailInfo | null> {
  const alias = message.to.trim().toLowerCase();
  const nowSec = Math.floor(Date.now() / 1000);
  let owner = await env.DB.prepare(`
    SELECT alias.account_id, alias.enabled, alias.expires_at, account.disabled AS account_disabled
    FROM mail_addresses AS alias
    JOIN auth_account AS account ON account.id = alias.account_id
    WHERE alias.address = ?
  `)
    .bind(alias)
    .first<{
      account_id: number;
      enabled: number;
      expires_at: number | null;
      account_disabled: number;
    }>();

  if (!owner) {
    const domainPart = alias.split("@")[1] ?? "";
    let domainAllowed = false;
    try {
      domainAllowed =
        Boolean(domainPart) && validMailbox(alias) && configuredDomains(env).includes(domainPart);
    } catch {
      domainAllowed = false;
    }
    if (domainAllowed) {
      const catchAllAccount = await env.DB.prepare(
        "SELECT id FROM auth_account WHERE catch_all_enabled = 1 AND disabled = 0 ORDER BY id ASC LIMIT 1",
      ).first<{ id: number }>();
      if (catchAllAccount) {
        const inserted = await env.DB.prepare(`
          INSERT INTO mail_addresses (account_id, address, is_default, enabled, kind, note, created_at)
          VALUES (?, ?, 0, 1, 'auto', 'Auto-captured', ?)
          ON CONFLICT(address) DO NOTHING
        `)
          .bind(catchAllAccount.id, alias, nowSec)
          .run();
        if (inserted.meta.changes > 0) {
          await env.DB.batch(
            jmapChangeStatements(env.DB, catchAllAccount.id, [
              { entity: "Identity", objectId: alias, changeType: "created" },
            ]),
          );
        }
        owner = await env.DB.prepare(`
          SELECT alias.account_id, alias.enabled, alias.expires_at, account.disabled AS account_disabled
          FROM mail_addresses AS alias
          JOIN auth_account AS account ON account.id = alias.account_id
          WHERE alias.address = ?
        `)
          .bind(alias)
          .first<{
            account_id: number;
            enabled: number;
            expires_at: number | null;
            account_disabled: number;
          }>();
      }
    }
  }

  if (!owner || owner.account_disabled !== 0 || owner.enabled !== 1) {
    message.setReject("Unknown mailbox.");
    return null;
  }
  if (owner.expires_at !== null && owner.expires_at <= nowSec) {
    await env.DB.prepare("UPDATE mail_addresses SET enabled = 0, is_default = 0 WHERE address = ?")
      .bind(alias)
      .run();
    message.setReject("Mailbox expired.");
    return null;
  }
  const accountId = owner.account_id;
  if (message.rawSize <= 0 || message.rawSize > MAX_INBOUND_SIZE) {
    message.setReject("Invalid message size.");
    return null;
  }
  const date = new Date().toISOString();
  const rawKey = `mail/raw/${crypto.randomUUID()}.eml`;
  const [raw, input] = message.raw.tee();
  const rawStream =
    typeof FixedLengthStream === "function"
      ? raw.pipeThrough(new FixedLengthStream(message.rawSize))
      : raw;
  const [stored, prepared] = await Promise.allSettled([
    env.MAIL.put(rawKey, rawStream),
    new Response(input)
      .arrayBuffer()
      .then((bytes) => prepareInbound(env, message.from, alias, accountId, bytes)),
  ]);
  if (stored.status === "rejected" || prepared.status === "rejected") {
    const failures: unknown[] = [];
    if (stored.status === "rejected") failures.push(stored.reason);
    if (prepared.status === "rejected") failures.push(prepared.reason);
    try {
      await env.MAIL.delete(rawKey);
    } catch (error) {
      failures.push(error);
    }
    if (failures.length === 1) throw failures[0];
    throw new AggregateError(failures, "Raw storage or message preparation failed.");
  }
  if (!prepared.value) {
    await env.MAIL.delete(rawKey);
    return null;
  }
  const {
    id,
    sender,
    cc,
    subject,
    preview,
    messageId,
    references,
    listUnsubscribe,
    isBulk,
    threadId,
    size,
    bodyRef,
    files,
  } = prepared.value;

  const ruleResult = await evaluateInboundRules(env.DB, accountId, {
    sender,
    alias,
    subject,
    isBulk,
  });
  if (ruleResult.reject) {
    await env.MAIL.delete(rawKey);
    message.setReject("Rejected by mailbox rule.");
    return null;
  }

  const unread = ruleResult.markRead ? 0 : 1;
  const keywords = ruleResult.markRead ? '{"$seen":true}' : "{}";
  const movedFolder = ruleResult.movedFolder;
  const targetMailbox: MailFolder = movedFolder ?? "inbox";

  const results = await env.DB.batch<{ raw_key: string }>([
    env.DB.prepare(`
      INSERT INTO mail_messages (id, account_id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
        raw_key, internet_message_id, internet_references, list_unsubscribe, thread_id, keywords, size, text_body, html_body, body_key, moved_folder)
      VALUES (?, ?, 'inbox', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).bind(
      id,
      accountId,
      alias,
      sender,
      alias,
      cc,
      subject,
      preview,
      date,
      unread,
      rawKey,
      messageId,
      references,
      listUnsubscribe,
      threadId,
      keywords,
      size,
      bodyRef.text_body,
      bodyRef.html_body,
      bodyRef.body_key,
      movedFolder,
    ),
    ...(ruleResult.skipNotify ? [] : notificationStatements(env.DB, { id, alias, accountId })),
    ...ruleHookStatements(env.DB, accountId, id, ruleResult.webhookRuleIds),
    ...attachmentStatements(env.DB, id, files),
    ...jmapChangeStatements(env.DB, accountId, [
      { entity: "Email", objectId: id, changeType: "created" },
      { entity: "Thread", objectId: threadId, changeType: "updated" },
      { entity: "Mailbox", objectId: targetMailbox, changeType: "updated" },
    ]),
    env.DB.prepare("SELECT raw_key FROM mail_messages WHERE id = ? AND account_id = ?").bind(
      id,
      accountId,
    ),
  ]);
  const savedKey = results.at(-1)?.results[0]?.raw_key;
  if (!savedKey) throw new Error("Inbound message could not be recorded.");
  if (savedKey !== rawKey) {
    await env.MAIL.delete(rawKey);
    return null;
  }
  return { accountId, messageId: id, alias, folder: targetMailbox };
}

async function cfApi(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<{ success: boolean; result: unknown; errors?: Array<{ message: string }> }> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  return res.json();
}

export const addressRoutes = new Hono<AppEnv>();
addressRoutes.get("/", (c) => addresses(c.env, c.get("accountId")));
addressRoutes.post("/", (c) => createAddress(c.req.raw, c.env, c.get("accountId")));
addressRoutes.put("/default", (c) => setDefaultAddress(c.req.raw, c.env, c.get("accountId")));
addressRoutes.put("/state", (c) => setAddressState(c.req.raw, c.env, c.get("accountId")));
addressRoutes.put("/meta", (c) => updateAddressMeta(c.req.raw, c.env, c.get("accountId")));
addressRoutes.put("/catch-all", (c) => setCatchAll(c.req.raw, c.env, c.get("accountId")));
addressRoutes.put("/temp-policy", (c) => setTempPurgePolicy(c.req.raw, c.env, c.get("accountId")));

addressRoutes.get("/cf-status", async (c) => {
  const domains = configuredDomains(c.env);
  if (!c.env.CF_API_TOKEN) {
    return c.json({ configured: false, domains });
  }
  const results = await Promise.all(
    domains.map(async (domain) => {
      try {
        const zones = await cfApi(c.env.CF_API_TOKEN!, `/zones?name=${encodeURIComponent(domain)}`);
        const zone = Array.isArray(zones.result)
          ? (zones.result[0] as { id: string; name: string } | undefined)
          : undefined;
        if (!zone)
          return { domain, found: false, emailRoutingEnabled: false, catchAllActive: false };
        const routing = await cfApi(c.env.CF_API_TOKEN!, `/zones/${zone.id}/email/routing`);
        const routingData = routing.result as { enabled?: boolean } | null;
        const catchAll = await cfApi(
          c.env.CF_API_TOKEN!,
          `/zones/${zone.id}/email/routing/rules/catch_all`,
        );
        const catchAllData = catchAll.result as {
          enabled?: boolean;
          actions?: Array<{ type: string; value?: string[] }>;
        } | null;
        return {
          domain,
          found: true,
          zoneId: zone.id,
          emailRoutingEnabled: Boolean(routingData?.enabled),
          catchAllActive: Boolean(
            catchAllData?.enabled && catchAllData.actions?.some((a) => a.type === "worker"),
          ),
        };
      } catch {
        return { domain, found: false, emailRoutingEnabled: false, catchAllActive: false };
      }
    }),
  );
  return c.json({ configured: true, domains: results });
});

addressRoutes.post("/cf-sync", async (c) => {
  if (!c.env.CF_API_TOKEN) {
    throw new HttpError(400, "CF_API_TOKEN secret is not configured on this Worker.");
  }
  const body = await readValidatedJson(c.req.raw, cfSyncSchema);
  const domain = body.domain;
  const workerName = body.workerName || "lithemail";
  if (!configuredDomains(c.env).includes(domain)) {
    throw new HttpError(400, "Domain is not configured.");
  }
  const zones = await cfApi(c.env.CF_API_TOKEN, `/zones?name=${encodeURIComponent(domain)}`);
  const zone = Array.isArray(zones.result)
    ? (zones.result[0] as { id: string } | undefined)
    : undefined;
  if (!zone) throw new HttpError(404, `Cloudflare zone ${domain} not found.`);

  await cfApi(c.env.CF_API_TOKEN, `/zones/${zone.id}/email/routing/enable`, { method: "POST" });
  const catchAllRes = await cfApi(
    c.env.CF_API_TOKEN,
    `/zones/${zone.id}/email/routing/rules/catch_all`,
    {
      method: "PUT",
      body: JSON.stringify({
        enabled: true,
        name: "LitheMail Catch-All",
        matchers: [{ type: "all" }],
        actions: [{ type: "worker", value: [workerName] }],
      }),
    },
  );
  if (!catchAllRes.success) {
    throw new HttpError(
      502,
      catchAllRes.errors?.[0]?.message || "Could not update Cloudflare catch-all rule.",
    );
  }
  return c.json({ ok: true, domain });
});

export const importRoutes = new Hono<AppEnv>();

importRoutes.post("/eml", async (c) => {
  const accountId = c.get("accountId");
  const db = getDb(c.env.DB);
  const [defaultAlias] = await db
    .select({ address: mailAddresses.address })
    .from(mailAddresses)
    .where(eq(mailAddresses.accountId, accountId))
    .orderBy(desc(mailAddresses.isDefault), asc(mailAddresses.address))
    .limit(1);
  if (!defaultAlias) throw new HttpError(400, "Create an alias before importing emails.");

  const form = await c.req.formData();
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
  if (files.length === 0 || files.length > 20) {
    throw new HttpError(400, "Select 1 to 20 .eml files to import.");
  }
  const targetFolderRaw = form.get("folder");
  const movedFolder = targetFolderRaw === "archive" ? "archive" : null;
  let imported = 0;

  for (const file of files) {
    if (file.size <= 0 || file.size > MAX_INBOUND_SIZE) continue;
    const bytes = await file.arrayBuffer();
    const rawKey = `mail/raw/${crypto.randomUUID()}.eml`;
    await c.env.MAIL.put(rawKey, bytes);
    const prepared = await prepareInbound(
      c.env,
      "imported@local",
      defaultAlias.address,
      accountId,
      bytes,
    );
    if (!prepared) {
      await c.env.MAIL.delete(rawKey);
      continue;
    }
    const date = new Date().toISOString();
    const {
      id,
      sender,
      cc,
      subject,
      preview,
      messageId,
      references,
      listUnsubscribe,
      threadId,
      size,
      bodyRef,
      files: atts,
    } = prepared;
    await c.env.DB.batch([
      c.env.DB.prepare(`
        INSERT INTO mail_messages (id, account_id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
          raw_key, internet_message_id, internet_references, list_unsubscribe, thread_id, keywords, size, text_body, html_body, body_key, moved_folder)
        VALUES (?, ?, 'inbox', ?, ?, ?, ?, '', ?, ?, ?, 0, ?, ?, ?, ?, ?, '{"$seen":true}', ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `).bind(
        id,
        accountId,
        defaultAlias.address,
        sender,
        defaultAlias.address,
        cc,
        subject,
        preview,
        date,
        rawKey,
        messageId,
        references,
        listUnsubscribe,
        threadId,
        size,
        bodyRef.text_body,
        bodyRef.html_body,
        bodyRef.body_key,
        movedFolder,
      ),
      ...attachmentStatements(c.env.DB, id, atts),
      ...jmapChangeStatements(c.env.DB, accountId, [
        { entity: "Email", objectId: id, changeType: "created" },
        { entity: "Thread", objectId: threadId, changeType: "updated" },
        { entity: "Mailbox", objectId: movedFolder ?? "inbox", changeType: "updated" },
      ]),
    ]);
    imported += 1;
  }

  return c.json({ ok: true, imported }, 201);
});
