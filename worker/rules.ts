import { and, asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb, mailRules } from "./db";
import type { Env } from "./env";
import { HttpError, json, readValidatedJson } from "./http";
import {
  checkDestination,
  decryptSecret,
  encryptSecret,
  validatePublicHttpsUrl,
} from "./notifications";
import { createRuleSchema, updateRuleSchema } from "./schemas";
import type { AppEnv } from "./types";

export type RuleMatchField = "from" | "domain" | "subject" | "to" | "is_bulk";
export type RuleMatchOperator = "contains" | "equals" | "ends_with";
export type RuleAction = "skip_notify" | "mark_read" | "archive" | "trash" | "reject" | "webhook";

export type RuleEvaluation = {
  reject: boolean;
  skipNotify: boolean;
  markRead: boolean;
  movedFolder: "archive" | "trash" | null;
  webhookRuleIds: string[];
};

const encoder = new TextEncoder();
const HOOK_MAX_ATTEMPTS = 3;
const HOOK_LEASE_MS = 120_000;
const HOOK_TIMEOUT_MS = 5_000;
const HOOK_MAX_RETRY_MS = 86_400_000;
const SECRET_AAD_KIND = "rule_webhook";

function matchesRule(
  field: RuleMatchField,
  operator: RuleMatchOperator,
  value: string,
  ctx: { sender: string; alias: string; subject: string; isBulk?: boolean },
): boolean {
  const target = value.trim().toLowerCase();
  if (!target) return false;

  if (field === "is_bulk") {
    const expectBulk = target === "true" || target === "yes" || target === "1";
    const expectNonBulk = target === "false" || target === "no" || target === "0";
    if (!expectBulk && !expectNonBulk) return false;
    return Boolean(ctx.isBulk) === expectBulk;
  }

  let candidate = "";
  switch (field) {
    case "from": {
      const full = ctx.sender.toLowerCase();
      const angleMatch = /<([^<>\s]+@[^<>\s]+)>/.exec(full);
      const bare = angleMatch ? angleMatch[1] : full;
      switch (operator) {
        case "equals":
          return full === target || bare === target;
        case "ends_with":
          return full.endsWith(target) || bare.endsWith(target);
        default:
          return full.includes(target);
      }
    }
    case "domain": {
      const at = ctx.sender.lastIndexOf("@");
      candidate =
        at >= 0
          ? ctx.sender
              .slice(at + 1)
              .replace(/>.*$/, "")
              .trim()
              .toLowerCase()
          : "";
      break;
    }
    case "subject":
      candidate = ctx.subject.toLowerCase();
      break;
    case "to":
      candidate = ctx.alias.toLowerCase();
      break;
  }

  switch (operator) {
    case "equals":
      return candidate === target;
    case "ends_with":
      return candidate.endsWith(target);
    default:
      return candidate.includes(target);
  }
}

export async function evaluateInboundRules(
  d1: D1Database,
  accountId: number,
  ctx: { sender: string; alias: string; subject: string; isBulk?: boolean },
): Promise<RuleEvaluation> {
  const db = getDb(d1);
  const rules = await db
    .select()
    .from(mailRules)
    .where(and(eq(mailRules.accountId, accountId), eq(mailRules.enabled, 1)))
    .orderBy(desc(mailRules.priority), asc(mailRules.createdAt));

  const outcome: RuleEvaluation = {
    reject: false,
    skipNotify: false,
    markRead: false,
    movedFolder: null,
    webhookRuleIds: [],
  };

  for (const rule of rules) {
    if (!matchesRule(rule.matchField, rule.matchOperator, rule.matchValue, ctx)) {
      continue;
    }
    switch (rule.action) {
      case "reject":
        outcome.reject = true;
        return outcome;
      case "skip_notify":
        outcome.skipNotify = true;
        break;
      case "mark_read":
        outcome.markRead = true;
        outcome.skipNotify = true;
        break;
      case "archive":
        outcome.movedFolder = "archive";
        break;
      case "trash":
        outcome.movedFolder = "trash";
        outcome.skipNotify = true;
        break;
      case "webhook":
        if (rule.webhookUrl) {
          outcome.webhookRuleIds.push(rule.id);
        }
        break;
    }
  }

  return outcome;
}

export function ruleHookStatements(
  db: D1Database,
  accountId: number,
  messageId: string,
  ruleIds: readonly string[],
): D1PreparedStatement[] {
  if (!ruleIds.length) return [];
  const now = Date.now();
  return ruleIds.map((ruleId) =>
    db
      .prepare(`
        INSERT INTO mail_hook_deliveries (rule_id, message_id, account_id, state, attempts, due_at, updated_at)
        VALUES (?, ?, ?, 'pending', 0, ?, ?)
        ON CONFLICT (rule_id, message_id) DO NOTHING
      `)
      .bind(ruleId, messageId, accountId, now, now),
  );
}

async function sendSignedHook(
  env: Env,
  targetUrl: string,
  secretCiphertext: string | null,
  eventId: string,
  ruleId: string,
  payload: unknown,
): Promise<{ ok: boolean; temporary: boolean; status?: number; error?: string }> {
  let url: URL;
  try {
    url = validatePublicHttpsUrl(targetUrl, true);
  } catch {
    return { ok: false, temporary: false, error: "Invalid webhook URL" };
  }

  const signal = AbortSignal.timeout(HOOK_TIMEOUT_MS);
  const destIssue = await checkDestination(url, signal);
  if (destIssue) {
    return {
      ok: false,
      temporary: destIssue === "dns",
      error: destIssue === "dns" ? "Public DNS lookup failed" : "Non-public destination blocked",
    };
  }

  const body = JSON.stringify(payload);
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-LitheMail-Event-ID": eventId,
    "X-LitheMail-Rule-ID": ruleId,
  });

  if (secretCiphertext) {
    try {
      const secret = await decryptSecret(env, SECRET_AAD_KIND, secretCiphertext);
      if (secret) {
        const key = await crypto.subtle.importKey(
          "raw",
          encoder.encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
        const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join(
          "",
        );
        headers.set("X-LitheMail-Signature", `sha256=${hex}`);
      }
    } catch {
      return { ok: false, temporary: false, error: "Could not decrypt webhook secret" };
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal,
    });
  } catch {
    return {
      ok: false,
      temporary: true,
      error: signal.aborted ? "Request timed out" : "Network error",
    };
  }

  void response.body?.cancel().catch(() => {});
  const status = response.status;
  if (response.ok) return { ok: true, temporary: false, status };
  if (status >= 300 && status < 400)
    return { ok: false, temporary: false, status, error: `Redirect blocked (HTTP ${status})` };
  if (status === 429 || status >= 500)
    return { ok: false, temporary: true, status, error: `HTTP ${status}` };
  return { ok: false, temporary: false, status, error: `HTTP ${status}` };
}

export async function drainRuleWebhooks(env: Env): Promise<void> {
  const start = Date.now();
  await env.DB.prepare(`
    UPDATE mail_hook_deliveries
    SET state = 'unknown', last_error = 'Previous delivery lease expired', updated_at = ?
    WHERE state = 'sending' AND due_at <= ?
  `)
    .bind(start, start)
    .run();

  for (let processed = 0; processed < 12 && Date.now() - start < 23_000; processed++) {
    const now = Date.now();
    const delivery = await env.DB.prepare(`
      UPDATE mail_hook_deliveries
      SET state = 'sending', attempts = attempts + 1, due_at = ?, updated_at = ?
      WHERE (rule_id, message_id) = (
        SELECT rule_id, message_id FROM mail_hook_deliveries
        WHERE state = 'pending' AND due_at <= ?
        ORDER BY due_at ASC, rule_id ASC, message_id ASC
        LIMIT 1
      )
      RETURNING rule_id, message_id, account_id, attempts
    `)
      .bind(now + HOOK_LEASE_MS, now, now)
      .first<{ rule_id: string; message_id: string; account_id: number; attempts: number }>();

    if (!delivery) return;

    const rule = await env.DB.prepare(`
      SELECT id, name, enabled, action, webhook_url, webhook_secret_ciphertext, webhook_include_body
      FROM mail_rules WHERE id = ? AND account_id = ?
    `)
      .bind(delivery.rule_id, delivery.account_id)
      .first<{
        id: string;
        name: string;
        enabled: number;
        action: string;
        webhook_url: string | null;
        webhook_secret_ciphertext: string | null;
        webhook_include_body: number;
      }>();

    if (!rule || rule.enabled !== 1 || rule.action !== "webhook" || !rule.webhook_url) {
      await env.DB.prepare(`
        UPDATE mail_hook_deliveries
        SET state = 'failed', last_error = 'Rule disabled or removed', updated_at = ?
        WHERE rule_id = ? AND message_id = ? AND state = 'sending' AND attempts = ?
      `)
        .bind(Date.now(), delivery.rule_id, delivery.message_id, delivery.attempts)
        .run();
      continue;
    }

    const msg = await env.DB.prepare(`
      SELECT id, mailbox, alias, sender, recipients, cc, subject, preview, date, text_body, html_body, body_key
      FROM mail_messages WHERE id = ? AND account_id = ?
    `)
      .bind(delivery.message_id, delivery.account_id)
      .first<{
        id: string;
        mailbox: string;
        alias: string;
        sender: string;
        recipients: string;
        cc: string;
        subject: string;
        preview: string;
        date: string;
        text_body: string | null;
        html_body: string | null;
        body_key: string | null;
      }>();

    if (!msg) {
      await env.DB.prepare(`
        UPDATE mail_hook_deliveries
        SET state = 'failed', last_error = 'Message not found', updated_at = ?
        WHERE rule_id = ? AND message_id = ? AND state = 'sending' AND attempts = ?
      `)
        .bind(Date.now(), delivery.rule_id, delivery.message_id, delivery.attempts)
        .run();
      continue;
    }

    let text: string | undefined;
    let html: string | undefined;
    let attachments: Array<{ name: string; size: number; type: string }> | undefined;

    if (rule.webhook_include_body === 1) {
      if (msg.body_key) {
        const obj = await env.MAIL.get(msg.body_key);
        const body = obj ? await obj.json<{ text?: string; html?: string }>() : null;
        text = body?.text ?? "";
        html = body?.html ?? "";
      } else {
        text = msg.text_body ?? "";
        html = msg.html_body ?? "";
      }
      const attRes = await env.DB.prepare(
        "SELECT name, size, type FROM mail_attachments WHERE message_id = ? ORDER BY position ASC",
      )
        .bind(msg.id)
        .all<{ name: string; size: number; type: string }>();
      attachments = attRes.results;
    }

    const payload = {
      type: "mail.hook",
      ruleId: rule.id,
      ruleName: rule.name,
      eventId: msg.id,
      receivedAt: msg.date,
      email: {
        id: msg.id,
        alias: msg.alias,
        from: msg.sender,
        to: msg.recipients,
        cc: msg.cc,
        subject: msg.subject,
        preview: msg.preview,
        folder: msg.mailbox,
        ...(rule.webhook_include_body === 1 ? { text, html, attachments } : {}),
      },
    };

    const result = await sendSignedHook(
      env,
      rule.webhook_url,
      rule.webhook_secret_ciphertext,
      msg.id,
      rule.id,
      payload,
    );

    const delay = 60_000 * 2 ** (delivery.attempts - 1);
    const shouldRetry =
      !result.ok &&
      result.temporary &&
      delivery.attempts < HOOK_MAX_ATTEMPTS &&
      delay <= HOOK_MAX_RETRY_MS;
    const nextState = result.ok ? "sent" : shouldRetry ? "pending" : "failed";
    const recordedAt = Date.now();

    await env.DB.prepare(`
      UPDATE mail_hook_deliveries
      SET state = ?, due_at = ?, last_http_status = ?, last_error = ?, updated_at = ?
      WHERE rule_id = ? AND message_id = ? AND state = 'sending' AND attempts = ?
    `)
      .bind(
        nextState,
        shouldRetry ? recordedAt + delay : recordedAt,
        result.status ?? null,
        result.error ?? null,
        recordedAt,
        delivery.rule_id,
        delivery.message_id,
        delivery.attempts,
      )
      .run();
  }
}

function serializeRule(r: typeof mailRules.$inferSelect) {
  return {
    id: r.id,
    name: r.name,
    enabled: r.enabled === 1,
    priority: r.priority,
    matchField: r.matchField,
    matchOperator: r.matchOperator,
    matchValue: r.matchValue,
    action: r.action,
    webhookUrl: r.webhookUrl ?? undefined,
    hasWebhookSecret: Boolean(r.webhookSecretCiphertext),
    webhookIncludeBody: r.webhookIncludeBody === 1,
  };
}

const VALID_FIELDS = new Set<RuleMatchField>(["from", "domain", "subject", "to", "is_bulk"]);
const VALID_OPERATORS = new Set<RuleMatchOperator>(["contains", "equals", "ends_with"]);
const VALID_ACTIONS = new Set<RuleAction>([
  "skip_notify",
  "mark_read",
  "archive",
  "trash",
  "reject",
  "webhook",
]);

export const ruleRoutes = new Hono<AppEnv>();

ruleRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db
    .select()
    .from(mailRules)
    .where(eq(mailRules.accountId, c.get("accountId")))
    .orderBy(desc(mailRules.priority), asc(mailRules.createdAt));
  return c.json({
    rules: rows.map(serializeRule),
  });
});

ruleRoutes.post("/", async (c) => {
  const body = await readValidatedJson(c.req.raw, createRuleSchema);
  const { name, matchField, matchOperator, matchValue, action, priority } = body;

  let webhookUrl: string | null = null;
  let webhookSecretCiphertext: string | null = null;
  const webhookIncludeBody = body.webhookIncludeBody ? 1 : 0;

  if (action === "webhook") {
    const rawUrl = body.webhookUrl ?? "";
    if (!rawUrl) {
      throw new HttpError(400, "Enter a valid public HTTPS webhook URL.");
    }
    webhookUrl = validatePublicHttpsUrl(rawUrl, true).href;
    if (body.webhookSecret) {
      webhookSecretCiphertext = await encryptSecret(c.env, SECRET_AAD_KIND, body.webhookSecret);
    }
  }

  const id = crypto.randomUUID();
  const db = getDb(c.env.DB);
  const [inserted] = await db
    .insert(mailRules)
    .values({
      id,
      accountId: c.get("accountId"),
      name,
      enabled: 1,
      priority,
      matchField,
      matchOperator,
      matchValue,
      action,
      webhookUrl,
      webhookSecretCiphertext,
      webhookIncludeBody,
    })
    .returning();

  return json({ rule: serializeRule(inserted) }, 201);
});

ruleRoutes.put("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readValidatedJson(c.req.raw, updateRuleSchema);
  const patch: Partial<typeof mailRules.$inferInsert> = {};

  if (body.enabled !== undefined) patch.enabled = body.enabled ? 1 : 0;
  if (body.name !== undefined) patch.name = body.name;
  if (body.matchValue !== undefined) patch.matchValue = body.matchValue;
  if (body.matchField !== undefined) patch.matchField = body.matchField;
  if (body.matchOperator !== undefined) patch.matchOperator = body.matchOperator;
  if (body.action !== undefined) patch.action = body.action;
  if (body.webhookUrl !== undefined) {
    patch.webhookUrl = body.webhookUrl ? validatePublicHttpsUrl(body.webhookUrl, true).href : null;
  }
  if (body.webhookSecret !== undefined) {
    patch.webhookSecretCiphertext = body.webhookSecret
      ? await encryptSecret(c.env, SECRET_AAD_KIND, body.webhookSecret)
      : null;
  }
  if (body.webhookIncludeBody !== undefined) {
    patch.webhookIncludeBody = body.webhookIncludeBody ? 1 : 0;
  }

  if (Object.keys(patch).length === 0) throw new HttpError(400, "No valid rule fields provided.");

  const db = getDb(c.env.DB);
  const updated = await db
    .update(mailRules)
    .set(patch)
    .where(and(eq(mailRules.id, id), eq(mailRules.accountId, c.get("accountId"))))
    .returning();
  if (!updated.length) throw new HttpError(404, "Rule not found.");
  return c.json({ rule: serializeRule(updated[0]) });
});

ruleRoutes.post("/:id/test", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const [rule] = await db
    .select()
    .from(mailRules)
    .where(and(eq(mailRules.id, id), eq(mailRules.accountId, c.get("accountId"))))
    .limit(1);
  if (!rule) throw new HttpError(404, "Rule not found.");
  if (rule.action !== "webhook" || !rule.webhookUrl) {
    throw new HttpError(400, "This rule does not have a webhook URL configured.");
  }

  const eventId = `test-${crypto.randomUUID()}`;
  const result = await sendSignedHook(
    c.env,
    rule.webhookUrl,
    rule.webhookSecretCiphertext,
    eventId,
    rule.id,
    {
      type: "mail.hook.test",
      ruleId: rule.id,
      ruleName: rule.name,
      eventId,
      receivedAt: new Date().toISOString(),
      email: {
        id: eventId,
        alias: "demo@example.com",
        from: "sender@example.org",
        to: "demo@example.com",
        cc: "",
        subject: "LitheMail rule webhook test",
        preview: "Synthetic test payload from LitheMail.",
        folder: "inbox",
        ...(rule.webhookIncludeBody === 1
          ? { text: "Synthetic test payload from LitheMail.", html: "", attachments: [] }
          : {}),
      },
    },
  );

  if (!result.ok) {
    throw new HttpError(502, result.error || "Webhook test delivery failed.");
  }
  return c.json({ ok: true, status: result.status });
});

ruleRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const deleted = await db
    .delete(mailRules)
    .where(and(eq(mailRules.id, id), eq(mailRules.accountId, c.get("accountId"))))
    .returning({ id: mailRules.id });
  if (!deleted.length) throw new HttpError(404, "Rule not found.");
  return c.json({ ok: true });
});
