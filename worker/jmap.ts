import { and, asc, desc, eq } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { authenticateJmap } from "./auth";
import { authAccount, getDb, jmapBlobs, mailAddresses, mailAttachments, mailMessages } from "./db";
import {
  DraftAttachmentError,
  deleteMessageAttachments,
  resolveCreateAttachments,
  syncDraftAttachments,
} from "./draft-attachments";
import type { Env } from "./env";
import { HttpError } from "./http";
import { handleEmailImport, handleMailboxSet } from "./jmap-import";
import { buildMailboxList, filterAndSortMailboxes, resolveEmailAnchorPosition } from "./jmap-query";
import {
  type Attachment,
  GENERIC_TYPE,
  MAX_D1_BODY_BYTES,
  MAX_SEND_BODY_SIZE,
  MAX_SEND_FILES_SIZE,
  type MailBody,
  type MailFolder,
  type OriginalFolder,
  RESEND_KEY_LIFETIME,
  RESEND_TIMEOUT,
  type Thread,
  attachmentStatements,
  contentKey,
  download,
  jmapChangeStatements,
  messageIds,
  previewOf,
  resolveThreadId,
  sha256,
  storeAttachments,
  validMailbox,
} from "./mail";
import { mintMessageId, resolveOutboundProvider, sendOutbound } from "./outbound";
import type { AppEnv } from "./types";

const encoder = new TextEncoder();

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const CORE_CAPABILITY = "urn:ietf:params:jmap:core";
const MAIL_CAPABILITY = "urn:ietf:params:jmap:mail";
const SUBMISSION_CAPABILITY = "urn:ietf:params:jmap:submission";

const MAILBOX_DEFS: Array<{ id: MailFolder; name: string; role: MailFolder; sortOrder: number }> = [
  { id: "inbox", name: "Inbox", role: "inbox", sortOrder: 1 },
  { id: "drafts", name: "Drafts", role: "drafts", sortOrder: 2 },
  { id: "sent", name: "Sent", role: "sent", sortOrder: 3 },
  { id: "archive", name: "Archive", role: "archive", sortOrder: 4 },
  { id: "trash", name: "Trash", role: "trash", sortOrder: 5 },
];

type JmapEnv = AppEnv & {
  Variables: AppEnv["Variables"] & {
    authVia: "cookie" | "token";
  };
};

type MethodCall = [string, Record<string, unknown>, string];
type MethodResponse = [string, Record<string, unknown>, string];

type MailRow = {
  id: string;
  folder: OriginalFolder;
  alias: string;
  sender: string;
  recipients: string;
  cc: string;
  bcc: string;
  subject: string;
  preview: string;
  date: string;
  unread: number;
  raw_key: string | null;
  text_body: string | null;
  html_body: string | null;
  body_key: string | null;
  internet_message_id: string | null;
  internet_references: string | null;
  list_unsubscribe: string | null;
  thread_id: string | null;
  keywords: string;
  size: number;
  moved_folder: "archive" | "trash" | null;
  mailbox: MailFolder;
};

class JmapMethodError extends Error {
  readonly type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

function parseKeywords(raw: string | null | undefined, unread: number): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, val] of Object.entries(parsed)) {
          if (val === true && key !== "$seen") result[key] = true;
        }
      }
    } catch {
      // ignore malformed json
    }
  }
  if (unread === 0) result.$seen = true;
  return result;
}

function serializeKeywords(keywords: Record<string, boolean>): { unread: 0 | 1; json: string } {
  const unread: 0 | 1 = keywords.$seen ? 0 : 1;
  const stored: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(keywords)) {
    if (v === true && k !== "$seen") stored[k] = true;
  }
  return { unread, json: JSON.stringify(stored) };
}

function parseEmailAddressList(raw: string): Array<{ name: string | null; email: string }> {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /^(.*?)<([^>]+)>$/.exec(part);
      if (match) {
        const name = match[1].trim().replace(/^["']|["']$/g, "") || null;
        return { name, email: match[2].trim() };
      }
      return { name: null, email: part };
    });
}

function formatAddressList(raw: unknown): string {
  if (!Array.isArray(raw)) return "";
  return raw
    .map((item) => {
      if (item && typeof item === "object" && "email" in item && typeof item.email === "string") {
        return item.email.trim().toLowerCase();
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}

async function getEntityState(db: D1Database, accountId: number, entity: string): Promise<string> {
  const res = await db
    .prepare("SELECT state FROM jmap_states WHERE account_id = ? AND entity = ?")
    .bind(accountId, entity)
    .first<{ state: number }>();
  return String(res?.state ?? 0);
}

async function getAllStates(db: D1Database, accountId: number): Promise<Record<string, string>> {
  const { results } = await db
    .prepare("SELECT entity, state FROM jmap_states WHERE account_id = ?")
    .bind(accountId)
    .all<{ entity: string; state: number }>();
  const map: Record<string, string> = {
    Mailbox: "0",
    Thread: "0",
    Email: "0",
    Identity: "0",
    EmailSubmission: "0",
  };
  for (const r of results) map[r.entity] = String(r.state);
  return map;
}

function resolvePointer(target: unknown, pointer: string): unknown {
  if (!pointer.startsWith("/")) return undefined;
  const parts = pointer
    .slice(1)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));

  function walk(node: unknown, idx: number): unknown {
    if (idx >= parts.length) return node;
    const seg = parts[idx];
    if (seg === "*" && Array.isArray(node)) {
      const collected: unknown[] = [];
      for (const item of node) {
        const val = walk(item, idx + 1);
        if (Array.isArray(val)) collected.push(...val);
        else if (val !== undefined) collected.push(val);
      }
      return collected;
    }
    if (Array.isArray(node)) {
      const index = Number(seg);
      if (!Number.isInteger(index) || index < 0 || index >= node.length) return undefined;
      return walk(node[index], idx + 1);
    }
    if (node && typeof node === "object") {
      return walk((node as Record<string, unknown>)[seg], idx + 1);
    }
    return undefined;
  }

  return walk(target, 0);
}

function resolveReferences(
  args: Record<string, unknown>,
  previousResponses: MethodResponse[],
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (key.startsWith("#")) {
      const targetKey = key.slice(1);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new JmapMethodError("invalidArguments", `Invalid result reference for ${key}.`);
      }
      const ref = value as Record<string, unknown>;
      const resultOf = typeof ref.resultOf === "string" ? ref.resultOf : "";
      const name = typeof ref.name === "string" ? ref.name : "";
      const path = typeof ref.path === "string" ? ref.path : "";
      const match = previousResponses.find(
        ([respName, , callId]) => callId === resultOf && respName === name,
      );
      if (!match) {
        throw new JmapMethodError(
          "resultReference",
          `Result reference ${resultOf} (${name}) not found.`,
        );
      }
      const val = resolvePointer(match[1], path);
      if (val === undefined) {
        throw new JmapMethodError(
          "resultReference",
          `Result reference path ${path} did not resolve.`,
        );
      }
      resolved[targetKey] = val;
    } else {
      resolved[key] = value;
    }
  }
  return resolved;
}

function requireAccountId(args: Record<string, unknown>, accountId: number): string {
  const expected = String(accountId);
  const supplied = typeof args.accountId === "string" ? args.accountId : expected;
  if (supplied !== expected) {
    throw new JmapMethodError("accountNotFound", "Account not found.");
  }
  return expected;
}

async function handleMailboxGet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const requestedIds = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string")
    : null;

  const [countsRes, aliasRes, state] = await Promise.all([
    env.DB.prepare(`
      SELECT mailbox,
             count(*) AS total,
             coalesce(sum(unread), 0) AS unread,
             count(DISTINCT coalesce(thread_id, id)) AS total_threads,
             count(DISTINCT CASE WHEN unread = 1 THEN coalesce(thread_id, id) END) AS unread_threads
      FROM mail_messages
      WHERE account_id = ?
      GROUP BY mailbox
    `)
      .bind(accountId)
      .all<{
        mailbox: MailFolder;
        total: number;
        unread: number;
        total_threads: number;
        unread_threads: number;
      }>(),
    env.DB.prepare(`
      SELECT alias, count(*) AS unread
      FROM mail_messages
      WHERE account_id = ? AND mailbox = 'inbox' AND unread = 1
      GROUP BY alias
    `)
      .bind(accountId)
      .all<{ alias: string; unread: number }>(),
    getEntityState(env.DB, accountId, "Mailbox"),
  ]);

  const byBox = new Map(countsRes.results.map((r) => [r.mailbox, r]));
  const unreadByAlias = Object.fromEntries(aliasRes.results.map((r) => [r.alias, r.unread]));
  const { list, notFound } = buildMailboxList(MAILBOX_DEFS, requestedIds, byBox, unreadByAlias);

  return {
    accountId: accountStr,
    state,
    list,
    notFound,
  };
}

async function handleEntityChanges(
  entity: "Mailbox" | "Thread" | "Email" | "Identity" | "EmailSubmission",
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const sinceStateRaw = typeof args.sinceState === "string" ? args.sinceState : "";
  if (!/^\d+$/.test(sinceStateRaw)) {
    throw new JmapMethodError("cannotCalculateChanges", "Invalid sinceState.");
  }
  const sinceState = Number(sinceStateRaw);
  const currentStateStr = await getEntityState(env.DB, accountId, entity);
  const currentState = Number(currentStateStr);
  if (sinceState > currentState) {
    throw new JmapMethodError("cannotCalculateChanges", "sinceState is ahead of current state.");
  }
  const maxChanges =
    typeof args.maxChanges === "number" && args.maxChanges > 0
      ? Math.min(args.maxChanges, 500)
      : 500;

  if (sinceState === currentState) {
    return {
      accountId: accountStr,
      oldState: sinceStateRaw,
      newState: currentStateStr,
      hasMoreChanges: false,
      created: [],
      updated: [],
      destroyed: [],
    };
  }

  const { results } = await env.DB.prepare(`
    SELECT state, object_id, change_type
    FROM jmap_changelog
    WHERE account_id = ? AND entity = ? AND state > ?
    ORDER BY state ASC
    LIMIT ?
  `)
    .bind(accountId, entity, sinceState, maxChanges + 1)
    .all<{ state: number; object_id: string; change_type: "created" | "updated" | "destroyed" }>();

  const hasMoreChanges = results.length > maxChanges;
  const slice = hasMoreChanges ? results.slice(0, maxChanges) : results;
  const newState = slice.length > 0 ? String(slice[slice.length - 1].state) : currentStateStr;

  const createdSet = new Set<string>();
  const updatedSet = new Set<string>();
  const destroyedSet = new Set<string>();

  for (const row of slice) {
    if (row.change_type === "created") {
      destroyedSet.delete(row.object_id);
      createdSet.add(row.object_id);
    } else if (row.change_type === "updated") {
      if (!createdSet.has(row.object_id)) updatedSet.add(row.object_id);
    } else if (row.change_type === "destroyed") {
      createdSet.delete(row.object_id);
      updatedSet.delete(row.object_id);
      destroyedSet.add(row.object_id);
    }
  }

  return {
    accountId: accountStr,
    oldState: sinceStateRaw,
    newState: hasMoreChanges ? newState : currentStateStr,
    hasMoreChanges,
    created: [...createdSet],
    updated: [...updatedSet],
    destroyed: [...destroyedSet],
  };
}

function buildFtsMatch(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"*`).join(" ");
}

function buildFilterSql(filter: unknown, params: (string | number)[], accountId: number): string {
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) return "1 = 1";
  const f = filter as Record<string, unknown>;

  if (typeof f.operator === "string" && Array.isArray(f.conditions)) {
    const op = f.operator.toUpperCase();
    const parts = f.conditions.map((cond) => `(${buildFilterSql(cond, params, accountId)})`);
    if (parts.length === 0) return "1 = 1";
    if (op === "OR") return `(${parts.join(" OR ")})`;
    if (op === "NOT") return `(NOT (${parts.join(" OR ")}))`;
    return `(${parts.join(" AND ")})`;
  }

  const clauses: string[] = [];

  if (typeof f.inMailbox === "string" && f.inMailbox) {
    clauses.push("mailbox = ?");
    params.push(f.inMailbox);
  }
  if (Array.isArray(f.inMailboxOtherThan) && f.inMailboxOtherThan.length > 0) {
    const boxes = f.inMailboxOtherThan.filter((b): b is string => typeof b === "string");
    if (boxes.length > 0) {
      clauses.push(`mailbox NOT IN (${boxes.map(() => "?").join(", ")})`);
      params.push(...boxes);
    }
  }
  if (typeof f.alias === "string" && f.alias.trim()) {
    clauses.push("alias = ?");
    params.push(f.alias.trim().toLowerCase());
  }
  if (typeof f.from === "string" && f.from.trim()) {
    clauses.push("instr(lower(sender), lower(?)) > 0");
    params.push(f.from.trim());
  }
  if (typeof f.to === "string" && f.to.trim()) {
    clauses.push("(instr(lower(recipients), lower(?)) > 0 OR instr(lower(alias), lower(?)) > 0)");
    params.push(f.to.trim(), f.to.trim());
  }
  if (typeof f.subject === "string" && f.subject.trim()) {
    clauses.push("instr(lower(subject), lower(?)) > 0");
    params.push(f.subject.trim());
  }
  if (typeof f.text === "string" && f.text.trim()) {
    const fts = buildFtsMatch(f.text);
    if (fts) {
      clauses.push(
        "id IN (SELECT id FROM mail_messages_fts WHERE account_id = ? AND mail_messages_fts MATCH ?)",
      );
      params.push(accountId, fts);
    }
  }
  if (typeof f.hasKeyword === "string") {
    if (f.hasKeyword === "$seen") {
      clauses.push("unread = 0");
    } else {
      clauses.push("instr(keywords, ?) > 0");
      params.push(`"${f.hasKeyword}":true`);
    }
  }
  if (typeof f.notKeyword === "string") {
    if (f.notKeyword === "$seen") {
      clauses.push("unread = 1");
    } else {
      clauses.push("instr(keywords, ?) = 0");
      params.push(`"${f.notKeyword}":true`);
    }
  }
  if (typeof f.before === "string" && f.before) {
    clauses.push("date < ?");
    params.push(f.before);
  }
  if (typeof f.after === "string" && f.after) {
    clauses.push("date >= ?");
    params.push(f.after);
  }
  if (f.header !== undefined) {
    if (
      !Array.isArray(f.header) ||
      f.header.length < 1 ||
      f.header.length > 2 ||
      typeof f.header[0] !== "string"
    ) {
      throw new JmapMethodError(
        "invalidArguments",
        "header filter must be [name] or [name, value].",
      );
    }
    const headerName = f.header[0].trim().toLowerCase();
    const rawVal = f.header.length === 2 ? String(f.header[1]).trim() : null;
    const bareVal = rawVal ? rawVal.replace(/^<+|>+$/g, "").trim() : null;
    const angleVal = bareVal ? `<${bareVal}>` : null;
    switch (headerName) {
      case "message-id":
        if (f.header.length === 1) {
          clauses.push("internet_message_id IS NOT NULL");
        } else if (bareVal && angleVal) {
          clauses.push("(internet_message_id = ? OR internet_message_id = ?)");
          params.push(bareVal, angleVal);
        } else {
          clauses.push("1 = 0");
        }
        break;
      case "in-reply-to":
      case "references":
        if (f.header.length === 1) {
          clauses.push("internet_references IS NOT NULL");
        } else if (bareVal && angleVal) {
          clauses.push(
            "instr(' ' || coalesce(internet_references, '') || ' ', ?) > 0 OR instr(' ' || coalesce(internet_references, '') || ' ', ?) > 0",
          );
          params.push(` ${angleVal} `, ` ${bareVal} `);
        } else {
          clauses.push("1 = 0");
        }
        break;
      default:
        throw new JmapMethodError("unsupportedFilter", `Cannot filter on header: ${f.header[0]}`);
    }
  }

  return clauses.length > 0 ? clauses.join(" AND ") : "1 = 1";
}

async function handleEmailQuery(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const params: (string | number)[] = [accountId];
  const filterSql = buildFilterSql(args.filter, params, accountId);
  const whereSql = `account_id = ? AND (${filterSql})`;

  let orderBy = "date DESC, id DESC";
  if (Array.isArray(args.sort) && args.sort.length > 0) {
    const first = args.sort[0];
    if (first && typeof first === "object") {
      const prop = (first as Record<string, unknown>).property;
      const isAsc = (first as Record<string, unknown>).isAscending === true;
      const dir = isAsc ? "ASC" : "DESC";
      if (prop === "size") orderBy = `size ${dir}, id ${dir}`;
      else if (prop === "receivedAt" || prop === "sentAt") orderBy = `date ${dir}, id ${dir}`;
    }
  }

  const limit =
    typeof args.limit === "number" && args.limit > 0 ? Math.min(Math.floor(args.limit), 100) : 30;
  let position =
    typeof args.position === "number" && args.position >= 0 ? Math.floor(args.position) : 0;

  let cursorClause = "";
  const queryParams = [...params];

  if (typeof args.xBeforeCursor === "string" && args.xBeforeCursor) {
    const [date, id, extra] = args.xBeforeCursor.split("~");
    if (
      extra !== undefined ||
      !id ||
      !/^[a-z0-9-]{1,100}$/.test(id) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date)
    ) {
      throw new JmapMethodError("invalidArguments", "Invalid cursor.");
    }
    cursorClause = " AND (date, id) < (?, ?)";
    queryParams.push(date, id);
    position = 0;
  }

  const state = await getEntityState(env.DB, accountId, "Email");
  const calculateTotal = args.calculateTotal === true;
  const collapseThreads = args.collapseThreads === true;

  if (typeof args.anchor === "string" && args.anchor) {
    const offset =
      typeof args.anchorOffset === "number" && Number.isFinite(args.anchorOffset)
        ? Math.trunc(args.anchorOffset)
        : 0;
    const resolved = await resolveEmailAnchorPosition(env, args.anchor, offset, {
      collapseThreads,
      whereSql,
      cursorClause,
      orderBy,
      queryParams,
    });
    if (resolved === null) {
      throw new JmapMethodError("anchorNotFound", "Anchor email was not found in query results.");
    }
    position = resolved;
  }

  const listQuery = collapseThreads
    ? env.DB.prepare(
        `WITH ranked AS (
           SELECT id, date, size,
                  ROW_NUMBER() OVER (PARTITION BY coalesce(thread_id, 't-' || id) ORDER BY ${orderBy}) AS rn
           FROM mail_messages
           WHERE ${whereSql}
         )
         SELECT id, date FROM ranked WHERE rn = 1${cursorClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      ).bind(...queryParams, limit + 1, position)
    : env.DB.prepare(
        `SELECT id, date FROM mail_messages WHERE ${whereSql}${cursorClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      ).bind(...queryParams, limit + 1, position);

  if (calculateTotal) {
    const countSql = collapseThreads
      ? `SELECT count(DISTINCT coalesce(thread_id, 't-' || id)) AS total,
                count(DISTINCT CASE WHEN unread = 1 THEN coalesce(thread_id, 't-' || id) END) AS unread
         FROM mail_messages WHERE ${whereSql}`
      : `SELECT count(*) AS total, coalesce(sum(unread), 0) AS unread FROM mail_messages WHERE ${whereSql}`;
    const [rowsRes, countRes] = await env.DB.batch([
      listQuery,
      env.DB.prepare(countSql).bind(...params),
    ]);
    const rows = rowsRes.results as Array<{ id: string; date: string }>;
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const last = rows.at(-1);
    const counts = countRes.results[0] as { total: number; unread: number };
    return {
      accountId: accountStr,
      queryState: state,
      canCalculateChanges: false,
      position,
      ids: rows.map((r) => r.id),
      total: counts.total,
      xUnreadCount: counts.unread,
      xHasMore: hasMore,
      xNextCursor: hasMore && last ? `${last.date}~${last.id}` : null,
    };
  }

  const rowsRes = await listQuery.all<{ id: string; date: string }>();
  const rows = rowsRes.results;
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const last = rows.at(-1);
  return {
    accountId: accountStr,
    queryState: state,
    canCalculateChanges: false,
    position,
    ids: rows.map((r) => r.id),
    xHasMore: hasMore,
    xNextCursor: hasMore && last ? `${last.date}~${last.id}` : null,
  };
}

async function handleEmailGet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const state = await getEntityState(env.DB, accountId, "Email");

  const ids = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string")
    : null;

  let rows: MailRow[];
  const notFound: string[] = [];

  if (ids !== null) {
    if (ids.length === 0) {
      return { accountId: accountStr, state, list: [], notFound: [] };
    }
    if (ids.length > 100) {
      throw new JmapMethodError(
        "tooManyChanges",
        "Requested too many Email objects in a single get.",
      );
    }
    const placeholders = ids.map(() => "?").join(", ");
    const res = await env.DB.prepare(`
      SELECT id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
             raw_key, text_body, html_body, body_key, internet_message_id, internet_references,
             list_unsubscribe, thread_id, keywords, size, moved_folder, mailbox
      FROM mail_messages
      WHERE account_id = ? AND id IN (${placeholders})
    `)
      .bind(accountId, ...ids)
      .all<MailRow>();
    const byId = new Map(res.results.map((r) => [r.id, r]));
    rows = [];
    for (const id of ids) {
      const found = byId.get(id);
      if (found) rows.push(found);
      else notFound.push(id);
    }
  } else {
    const res = await env.DB.prepare(`
      SELECT id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
             raw_key, text_body, html_body, body_key, internet_message_id, internet_references,
             list_unsubscribe, thread_id, keywords, size, moved_folder, mailbox
      FROM mail_messages
      WHERE account_id = ?
      ORDER BY date DESC, id DESC
      LIMIT 100
    `)
      .bind(accountId)
      .all<MailRow>();
    rows = res.results;
  }

  const properties = Array.isArray(args.properties)
    ? new Set(args.properties.filter((p): p is string => typeof p === "string"))
    : null;

  const needBody =
    !properties ||
    properties.has("bodyValues") ||
    properties.has("textBody") ||
    properties.has("htmlBody") ||
    args.fetchTextBodyValues === true ||
    args.fetchHTMLBodyValues === true ||
    args.fetchAllBodyValues === true;

  const needAttachments =
    !properties || properties.has("attachments") || properties.has("hasAttachment");
  const needThreadCount = !properties || properties.has("xThreadCount");
  const needDeliveryStatus =
    !properties || properties.has("xDeliveryStatus") || properties.has("xDeliveryDetail");

  const deliveryMap = new Map<string, { status: string | null; detail: string | null }>();
  if (needDeliveryStatus && rows.length > 0) {
    const sentIds = rows.filter((r) => r.folder === "sent").map((r) => r.id);
    if (sentIds.length > 0) {
      const sentPlaceholders = sentIds.map(() => "?").join(", ");
      const dsRes = await env.DB.prepare(
        `SELECT message_id, delivery_status, delivery_detail FROM mail_submissions WHERE account_id = ? AND message_id IN (${sentPlaceholders})`,
      )
        .bind(accountId, ...sentIds)
        .all<{
          message_id: string;
          delivery_status: string | null;
          delivery_detail: string | null;
        }>();
      for (const ds of dsRes.results) {
        deliveryMap.set(ds.message_id, {
          status: ds.delivery_status,
          detail: ds.delivery_detail,
        });
      }
    }
  }

  const threadCountMap = new Map<string, number>();
  if (needThreadCount && rows.length > 0) {
    const tids = [...new Set(rows.map((r) => r.thread_id ?? `t-${r.id}`))];
    const tidPlaceholders = tids.map(() => "?").join(", ");
    const tcRes = await env.DB.prepare(
      `SELECT coalesce(thread_id, 't-' || id) AS tid, count(*) AS cnt
       FROM mail_messages
       WHERE account_id = ? AND coalesce(thread_id, 't-' || id) IN (${tidPlaceholders}) AND mailbox != 'trash'
       GROUP BY tid`,
    )
      .bind(accountId, ...tids)
      .all<{ tid: string; cnt: number }>();
    for (const tc of tcRes.results) {
      threadCountMap.set(tc.tid, tc.cnt);
    }
  }

  const attachmentMap = new Map<string, Attachment[]>();
  if (needAttachments && rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    const attRes = await env.DB.prepare(
      `SELECT message_id, position, name, size, type FROM mail_attachments WHERE message_id IN (${placeholders}) ORDER BY position ASC`,
    )
      .bind(...rows.map((r) => r.id))
      .all<Attachment & { message_id: string }>();
    for (const att of attRes.results) {
      const list = attachmentMap.get(att.message_id) ?? [];
      list.push({ position: att.position, name: att.name, size: att.size, type: att.type });
      attachmentMap.set(att.message_id, list);
    }
  }

  const list = await Promise.all(
    rows.map(async (row) => {
      let body: MailBody | null = null;
      if (needBody) {
        if (row.body_key === null) {
          body = { text: row.text_body ?? "", html: row.html_body ?? "" };
        } else {
          const obj = await env.MAIL.get(row.body_key);
          body = obj ? await obj.json<MailBody>() : { text: "", html: "" };
        }
      }

      const atts = attachmentMap.get(row.id) ?? [];
      const textPartId = "1";
      const htmlPartId = "2";

      const fullObj: Record<string, unknown> = {
        id: row.id,
        blobId: row.raw_key ? `raw:${row.id}` : `body:${row.id}`,
        threadId: row.thread_id ?? `t-${row.id}`,
        mailboxIds: { [row.mailbox]: true },
        keywords: parseKeywords(row.keywords, row.unread),
        size:
          row.size ||
          (body ? encoder.encode(body.text + body.html).byteLength : row.preview.length),
        receivedAt: row.date,
        sentAt: row.date,
        messageId: row.internet_message_id ? [row.internet_message_id.replace(/^<|>$/g, "")] : null,
        inReplyTo: null,
        references: row.internet_references
          ? messageIds(row.internet_references).map((m) => m.replace(/^<|>$/g, ""))
          : null,
        sender: parseEmailAddressList(row.sender),
        from: parseEmailAddressList(row.sender),
        to: parseEmailAddressList(row.recipients),
        cc: row.cc ? parseEmailAddressList(row.cc) : null,
        bcc: row.bcc ? parseEmailAddressList(row.bcc) : null,
        replyTo: null,
        subject: row.subject,
        preview: row.preview,
        hasAttachment: atts.length > 0,
        attachments: atts.map((a) => ({
          partId: `att-${a.position}`,
          blobId: `att:${row.id}:${a.position}`,
          size: a.size,
          name: a.name,
          type: a.type,
          disposition: "attachment",
        })),
        textBody: body
          ? [{ partId: textPartId, type: "text/plain", size: encoder.encode(body.text).byteLength }]
          : [],
        htmlBody: body?.html
          ? [{ partId: htmlPartId, type: "text/html", size: encoder.encode(body.html).byteLength }]
          : [],
        bodyValues: body
          ? {
              ...(args.fetchTextBodyValues ||
              args.fetchAllBodyValues ||
              !properties ||
              properties.has("bodyValues")
                ? {
                    [textPartId]: {
                      value: body.text,
                      isEncodingProblem: false,
                      isTruncated: false,
                    },
                  }
                : {}),
              ...(body.html &&
              (args.fetchHTMLBodyValues ||
                args.fetchAllBodyValues ||
                !properties ||
                properties.has("bodyValues"))
                ? {
                    [htmlPartId]: {
                      value: body.html,
                      isEncodingProblem: false,
                      isTruncated: false,
                    },
                  }
                : {}),
            }
          : {},
        xOriginalFolder: row.folder,
        xAlias: row.alias,
        xHasRaw: row.raw_key !== null,
        xListUnsubscribe: row.list_unsubscribe,
        xThreadCount: Math.max(1, threadCountMap.get(row.thread_id ?? `t-${row.id}`) ?? 1),
        xDeliveryStatus: deliveryMap.get(row.id)?.status ?? null,
        xDeliveryDetail: deliveryMap.get(row.id)?.detail ?? null,
      };

      if (!properties) return fullObj;
      const filtered: Record<string, unknown> = { id: row.id };
      for (const prop of properties) {
        if (prop in fullObj) filtered[prop] = fullObj[prop];
      }
      return filtered;
    }),
  );

  return {
    accountId: accountStr,
    state,
    list,
    notFound,
  };
}

async function handleThreadGet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const state = await getEntityState(env.DB, accountId, "Thread");
  const ids = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string")
    : [];

  if (ids.length === 0) {
    return { accountId: accountStr, state, list: [], notFound: [] };
  }

  const placeholders = ids.map(() => "?").join(", ");
  const res = await env.DB.prepare(`
    SELECT id, coalesce(thread_id, 't-' || id) AS tid
    FROM mail_messages
    WHERE account_id = ? AND coalesce(thread_id, 't-' || id) IN (${placeholders})
    ORDER BY date ASC, id ASC
  `)
    .bind(accountId, ...ids)
    .all<{ id: string; tid: string }>();

  const grouped = new Map<string, string[]>();
  for (const row of res.results) {
    const arr = grouped.get(row.tid) ?? [];
    arr.push(row.id);
    grouped.set(row.tid, arr);
  }

  const list: Array<{ id: string; emailIds: string[] }> = [];
  const notFound: string[] = [];
  for (const id of ids) {
    const emailIds = grouped.get(id);
    if (emailIds && emailIds.length > 0) list.push({ id, emailIds });
    else notFound.push(id);
  }

  return { accountId: accountStr, state, list, notFound };
}

async function applyEmailUpdate(
  env: Env,
  accountId: number,
  id: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const current = await env.DB.prepare(
    "SELECT id, folder, alias, recipients, cc, bcc, subject, preview, text_body, html_body, moved_folder, mailbox, unread, keywords, thread_id FROM mail_messages WHERE id = ? AND account_id = ?",
  )
    .bind(id, accountId)
    .first<{
      id: string;
      folder: OriginalFolder;
      alias: string;
      recipients: string;
      cc: string;
      bcc: string;
      subject: string;
      preview: string;
      text_body: string | null;
      html_body: string | null;
      moved_folder: "archive" | "trash" | null;
      mailbox: MailFolder;
      unread: number;
      keywords: string;
      thread_id: string | null;
    }>();
  if (!current) return false;

  const keywords = parseKeywords(current.keywords, current.unread);
  let targetMoved: "archive" | "trash" | null = current.moved_folder;
  let targetFolder: OriginalFolder = current.folder;
  let targetAlias = current.alias;
  let targetRecipients = current.recipients;
  let targetCc = current.cc;
  let targetBcc = current.bcc;
  let targetSubject = current.subject;
  let targetText = current.text_body ?? "";
  let targetPreview = current.preview;

  for (const [key, val] of Object.entries(patch)) {
    if (key === "keywords" && val && typeof val === "object" && !Array.isArray(val)) {
      for (const k of Object.keys(keywords)) delete keywords[k];
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v === true) keywords[k] = true;
      }
    } else if (key.startsWith("keywords/")) {
      const kw = key.slice("keywords/".length);
      if (val === true) keywords[kw] = true;
      else delete keywords[kw];
    } else if (key === "mailboxIds" && val && typeof val === "object" && !Array.isArray(val)) {
      const boxes = Object.entries(val as Record<string, unknown>)
        .filter(([, enabled]) => enabled === true)
        .map(([box]) => box);
      const box = boxes[0];
      if (box === "archive" || box === "trash") targetMoved = box;
      else if (box === "sent") {
        targetMoved = null;
        targetFolder = "sent";
      } else if (box === "drafts") {
        targetMoved = null;
        targetFolder = "drafts";
      } else if (box === "inbox" || box === "restore") targetMoved = null;
    } else if (key.startsWith("mailboxIds/")) {
      const box = key.slice("mailboxIds/".length);
      if (val === true) {
        if (box === "archive" || box === "trash") targetMoved = box;
        else if (box === "sent") {
          targetMoved = null;
          targetFolder = "sent";
        } else if (box === "drafts") {
          targetMoved = null;
          targetFolder = "drafts";
        } else if (box === "inbox" || box === "restore") targetMoved = null;
      } else if (val === null && current.moved_folder === box) {
        targetMoved = null;
      }
    } else if (current.folder === "drafts") {
      if (key === "from" && Array.isArray(val)) {
        const nextFrom = formatAddressList(val).split(",")[0]?.trim().toLowerCase();
        if (nextFrom) targetAlias = nextFrom;
      } else if (key === "to" && Array.isArray(val)) {
        targetRecipients = formatAddressList(val);
      } else if (key === "cc" && Array.isArray(val)) {
        targetCc = formatAddressList(val);
      } else if (key === "bcc" && Array.isArray(val)) {
        targetBcc = formatAddressList(val);
      } else if (key === "subject" && typeof val === "string") {
        targetSubject = val;
      } else if (key === "bodyValues" && val && typeof val === "object" && !Array.isArray(val)) {
        const firstVal = Object.values(val as Record<string, { value?: unknown }>)[0];
        if (firstVal && typeof firstVal.value === "string") {
          targetText = firstVal.value;
          targetPreview = previewOf({ text: targetText, html: "" });
        }
      }
    }
  }

  if (current.folder === "drafts" && Array.isArray(patch.attachments)) {
    await syncDraftAttachments(env, accountId, id, patch.attachments);
  }

  const { unread, json: keywordsJson } = serializeKeywords(keywords);
  const newMailbox = targetMoved ?? targetFolder;
  const changes: Array<{ entity: "Email" | "Mailbox"; objectId: string; changeType: "updated" }> = [
    { entity: "Email", objectId: id, changeType: "updated" },
  ];
  if (newMailbox !== current.mailbox) {
    changes.push({ entity: "Mailbox", objectId: current.mailbox, changeType: "updated" });
    changes.push({ entity: "Mailbox", objectId: newMailbox, changeType: "updated" });
  } else if (unread !== current.unread) {
    changes.push({ entity: "Mailbox", objectId: current.mailbox, changeType: "updated" });
  }

  await env.DB.batch([
    env.DB.prepare(
      current.folder === "drafts"
        ? "UPDATE mail_messages SET folder = ?, alias = ?, sender = ?, recipients = ?, cc = ?, bcc = ?, subject = ?, preview = ?, text_body = ?, unread = ?, keywords = ?, moved_folder = ? WHERE id = ? AND account_id = ?"
        : "UPDATE mail_messages SET folder = ?, unread = ?, keywords = ?, moved_folder = ? WHERE id = ? AND account_id = ?",
    ).bind(
      ...(current.folder === "drafts"
        ? [
            targetFolder,
            targetAlias,
            targetAlias,
            targetRecipients,
            targetCc,
            targetBcc,
            targetSubject,
            targetPreview,
            targetText,
            unread,
            keywordsJson,
            targetMoved,
            id,
            accountId,
          ]
        : [targetFolder, unread, keywordsJson, targetMoved, id, accountId]),
    ),
    ...jmapChangeStatements(env.DB, accountId, changes),
  ]);
  return true;
}

async function handleEmailSet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
  idempotencyHeader: string | null = null,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const oldState = await getEntityState(env.DB, accountId, "Email");

  const created: Record<string, Record<string, unknown>> = {};
  const notCreated: Record<string, { type: string; description: string }> = {};
  const updated: Record<string, null> = {};
  const notUpdated: Record<string, { type: string; description: string }> = {};
  const destroyed: string[] = [];
  const notDestroyed: Record<string, { type: string; description: string }> = {};

  if (args.create && typeof args.create === "object" && !Array.isArray(args.create)) {
    const createEntries = Object.entries(args.create as Record<string, unknown>);
    if (
      idempotencyHeader &&
      /^[\x21-\x7e]{1,256}$/.test(idempotencyHeader) &&
      createEntries.length === 1
    ) {
      const existingSub = await env.DB.prepare(
        "SELECT message_id FROM mail_submissions WHERE account_id = ? AND idempotency_key = ?",
      )
        .bind(accountId, idempotencyHeader)
        .first<{ message_id: string }>();
      if (existingSub) {
        const existingMsg = await env.DB.prepare(
          "SELECT id, thread_id, size FROM mail_messages WHERE id = ? AND account_id = ?",
        )
          .bind(existingSub.message_id, accountId)
          .first<{ id: string; thread_id: string | null; size: number }>();
        if (existingMsg) {
          const [clientId] = createEntries[0];
          created[clientId] = {
            id: existingMsg.id,
            blobId: `body:${existingMsg.id}`,
            threadId: existingMsg.thread_id ?? `t-${existingMsg.id}`,
            size: existingMsg.size,
          };
          createEntries.length = 0;
        }
      }
    }
    for (const [clientId, rawObj] of createEntries) {
      try {
        if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
          throw new JmapMethodError("invalidProperties", "Invalid Email object.");
        }
        const obj = rawObj as Record<string, unknown>;
        const fromStr = formatAddressList(obj.from);
        const toStr = formatAddressList(obj.to);
        const ccStr = formatAddressList(obj.cc);
        const bccStr = formatAddressList(obj.bcc);
        const subject = typeof obj.subject === "string" ? obj.subject : "";
        if (/[\r\n\x00]/.test(subject) || subject.length > 998) {
          throw new JmapMethodError("invalidProperties", "Invalid subject.");
        }

        let textBody = "";
        let htmlBody = "";
        if (
          obj.bodyValues &&
          typeof obj.bodyValues === "object" &&
          !Array.isArray(obj.bodyValues)
        ) {
          const values = obj.bodyValues as Record<string, { value?: unknown }>;
          const textPart =
            Array.isArray(obj.textBody) && obj.textBody[0] && typeof obj.textBody[0] === "object"
              ? (obj.textBody[0] as { partId?: string }).partId
              : undefined;
          const htmlPart =
            Array.isArray(obj.htmlBody) && obj.htmlBody[0] && typeof obj.htmlBody[0] === "object"
              ? (obj.htmlBody[0] as { partId?: string }).partId
              : undefined;
          if (textPart && typeof values[textPart]?.value === "string")
            textBody = values[textPart].value;
          if (htmlPart && typeof values[htmlPart]?.value === "string")
            htmlBody = values[htmlPart].value;
          if (!textBody && !htmlBody) {
            const firstVal = Object.values(values)[0];
            if (firstVal && typeof firstVal.value === "string") textBody = firstVal.value;
          }
        }
        if (encoder.encode(textBody).byteLength > MAX_SEND_BODY_SIZE) {
          throw new JmapMethodError("tooLarge", "Message text exceeds 1 MiB.");
        }

        // Resolve sender alias
        let alias = fromStr.split(",")[0]?.trim().toLowerCase() ?? "";
        if (!alias) {
          const def = await env.DB.prepare(
            "SELECT address FROM mail_addresses WHERE account_id = ? AND enabled = 1 ORDER BY is_default DESC, address ASC LIMIT 1",
          )
            .bind(accountId)
            .first<{ address: string }>();
          alias = def?.address ?? "";
        }
        const validAlias = await env.DB.prepare(
          "SELECT address FROM mail_addresses WHERE address = ? AND account_id = ? AND enabled = 1",
        )
          .bind(alias, accountId)
          .first<{ address: string }>();
        if (!validAlias) {
          throw new JmapMethodError("invalidProperties", "Select an enabled sender alias.");
        }

        const kwInput =
          obj.keywords && typeof obj.keywords === "object" && !Array.isArray(obj.keywords)
            ? (obj.keywords as Record<string, boolean>)
            : { $seen: true, $draft: true };
        const { unread, json: keywordsJson } = serializeKeywords(kwInput);

        const id = crypto.randomUUID();
        const date = new Date().toISOString();
        const preview = previewOf({ text: textBody, html: htmlBody });

        let inReplyToRefs: string[] = [];
        let replyToMessageId: string | null = null;
        if (typeof obj.xReplyToId === "string" && obj.xReplyToId) {
          const reply = await env.DB.prepare(
            "SELECT internet_message_id, internet_references FROM mail_messages WHERE id = ? AND account_id = ?",
          )
            .bind(obj.xReplyToId, accountId)
            .first<Thread>();
          if (!reply) throw new JmapMethodError("invalidProperties", "Reply message not found.");
          if (reply.internet_message_id) {
            replyToMessageId = reply.internet_message_id;
            inReplyToRefs = [
              ...new Set([
                ...messageIds(reply.internet_references ?? undefined),
                reply.internet_message_id,
              ]),
            ].slice(-50);
          }
        } else if (Array.isArray(obj.inReplyTo) || Array.isArray(obj.references)) {
          const rawRefs = [
            ...(Array.isArray(obj.inReplyTo) ? obj.inReplyTo : []),
            ...(Array.isArray(obj.references) ? obj.references : []),
          ].filter((x): x is string => typeof x === "string");
          inReplyToRefs = rawRefs.map((r) => (r.startsWith("<") ? r : `<${r}>`));
        }
        const threadId = await resolveThreadId(env.DB, accountId, inReplyToRefs, id);

        const uploads = await resolveCreateAttachments(env, accountId, obj.attachments);
        if (uploads.length > 0) {
          await storeAttachments(env, id, uploads);
        }

        const size =
          encoder.encode(textBody + htmlBody).byteLength + uploads.reduce((s, u) => s + u.size, 0);
        const fitsInD1 =
          textBody.length + htmlBody.length <= MAX_D1_BODY_BYTES &&
          encoder.encode(textBody).byteLength + encoder.encode(htmlBody).byteLength <=
            MAX_D1_BODY_BYTES;
        const bodyKey = fitsInD1 ? null : contentKey(id);
        if (bodyKey) {
          await env.MAIL.put(bodyKey, JSON.stringify({ text: textBody, html: htmlBody }));
        }

        const boxObj =
          obj.mailboxIds && typeof obj.mailboxIds === "object"
            ? (obj.mailboxIds as Record<string, boolean>)
            : {};
        const targetFolder: OriginalFolder = boxObj.drafts || kwInput.$draft ? "drafts" : "sent";

        await env.DB.batch([
          env.DB.prepare(`
            INSERT INTO mail_messages (id, account_id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
              internet_message_id, internet_references, thread_id, keywords, size, text_body, html_body, body_key)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            id,
            accountId,
            targetFolder,
            alias,
            alias,
            toStr,
            ccStr,
            bccStr,
            subject,
            preview,
            date,
            unread,
            replyToMessageId,
            inReplyToRefs.join(" ") || null,
            threadId,
            keywordsJson,
            size,
            fitsInD1 ? textBody : null,
            fitsInD1 ? htmlBody : null,
            bodyKey,
          ),
          ...attachmentStatements(env.DB, id, uploads),
          ...jmapChangeStatements(env.DB, accountId, [
            { entity: "Email", objectId: id, changeType: "created" },
            { entity: "Thread", objectId: threadId, changeType: "updated" },
            { entity: "Mailbox", objectId: targetFolder, changeType: "updated" },
          ]),
        ]);

        created[clientId] = {
          id,
          blobId: `body:${id}`,
          threadId,
          size,
        };
      } catch (err) {
        notCreated[clientId] = {
          type:
            err instanceof JmapMethodError || err instanceof DraftAttachmentError
              ? err.type
              : "invalidProperties",
          description: err instanceof Error ? err.message : "Could not create email.",
        };
      }
    }
  }

  if (args.update && typeof args.update === "object" && !Array.isArray(args.update)) {
    for (const [id, patch] of Object.entries(args.update as Record<string, unknown>)) {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        notUpdated[id] = { type: "invalidPatch", description: "Invalid patch object." };
        continue;
      }
      try {
        const ok = await applyEmailUpdate(env, accountId, id, patch as Record<string, unknown>);
        if (ok) updated[id] = null;
        else notUpdated[id] = { type: "notFound", description: "Message not found." };
      } catch (err) {
        notUpdated[id] = {
          type: err instanceof DraftAttachmentError ? err.type : "invalidPatch",
          description: err instanceof Error ? err.message : "Could not update email.",
        };
      }
    }
  }

  if (Array.isArray(args.destroy)) {
    for (const id of args.destroy) {
      if (typeof id !== "string") continue;
      const existing = await env.DB.prepare(
        "SELECT id, mailbox, thread_id, raw_key, body_key FROM mail_messages WHERE id = ? AND account_id = ?",
      )
        .bind(id, accountId)
        .first<{
          id: string;
          mailbox: MailFolder;
          thread_id: string | null;
          raw_key: string | null;
          body_key: string | null;
        }>();
      if (!existing) {
        notDestroyed[id] = { type: "notFound", description: "Message not found." };
        continue;
      }
      await deleteMessageAttachments(env, id);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM mail_messages WHERE id = ? AND account_id = ?").bind(
          id,
          accountId,
        ),
        ...jmapChangeStatements(env.DB, accountId, [
          { entity: "Email", objectId: id, changeType: "destroyed" },
          { entity: "Mailbox", objectId: existing.mailbox, changeType: "updated" },
        ]),
      ]);
      if (existing.raw_key) await env.MAIL.delete(existing.raw_key);
      if (existing.body_key) await env.MAIL.delete(existing.body_key);
      destroyed.push(id);
    }
  }

  const newState = await getEntityState(env.DB, accountId, "Email");
  return {
    accountId: accountStr,
    oldState,
    newState,
    created,
    notCreated,
    updated,
    notUpdated,
    destroyed,
    notDestroyed,
  };
}

async function handleIdentityGet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const db = getDb(env.DB);
  const rows = await db
    .select({
      address: mailAddresses.address,
      isDefault: mailAddresses.isDefault,
      enabled: mailAddresses.enabled,
    })
    .from(mailAddresses)
    .where(and(eq(mailAddresses.accountId, accountId), eq(mailAddresses.enabled, 1)))
    .orderBy(desc(mailAddresses.isDefault), asc(mailAddresses.address));

  const requestedIds = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string")
    : null;
  const byId = new Map(rows.map((r) => [r.address, r]));
  const list: Array<Record<string, unknown>> = [];
  const notFound: string[] = [];

  for (const id of requestedIds ?? rows.map((r) => r.address)) {
    const row = byId.get(id);
    if (!row) {
      notFound.push(id);
      continue;
    }
    list.push({
      id: row.address,
      name: "",
      email: row.address,
      replyTo: null,
      bcc: null,
      textSignature: "",
      htmlSignature: "",
      mayDelete: false,
      xIsDefault: row.isDefault === 1,
    });
  }

  return {
    accountId: accountStr,
    state: await getEntityState(env.DB, accountId, "Identity"),
    list,
    notFound,
  };
}

async function handleEmailSubmissionGet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const state = await getEntityState(env.DB, accountId, "EmailSubmission");
  const ids = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string")
    : [];
  if (!ids.length) return { accountId: accountStr, state, list: [], notFound: [] };

  const placeholders = ids.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT message_id, provider_id FROM mail_submissions WHERE account_id = ? AND message_id IN (${placeholders})`,
  )
    .bind(accountId, ...ids)
    .all<{ message_id: string; provider_id: string | null }>();
  const byId = new Map(results.map((r) => [r.message_id, r]));
  const list: Array<Record<string, unknown>> = [];
  const notFound: string[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      notFound.push(id);
    } else {
      list.push({
        id: row.message_id,
        identityId: "",
        emailId: row.message_id,
        undoStatus: "final",
        deliveryStatus: row.provider_id ? { delivered: "yes" } : undefined,
      });
    }
  }
  return { accountId: accountStr, state, list, notFound };
}

async function handleEmailSubmissionSet(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
  idempotencyHeader: string | null,
  creationIds: Map<string, string>,
): Promise<Record<string, unknown>> {
  const accountStr = requireAccountId(args, accountId);
  const oldState = await getEntityState(env.DB, accountId, "EmailSubmission");
  const created: Record<string, Record<string, unknown>> = {};
  const notCreated: Record<string, { type: string; description: string }> = {};

  if (args.create && typeof args.create === "object" && !Array.isArray(args.create)) {
    for (const [clientId, rawSub] of Object.entries(args.create as Record<string, unknown>)) {
      try {
        if (!rawSub || typeof rawSub !== "object" || Array.isArray(rawSub)) {
          throw new JmapMethodError("invalidProperties", "Invalid EmailSubmission object.");
        }
        const sub = rawSub as Record<string, unknown>;
        const rawEmailId = typeof sub.emailId === "string" ? sub.emailId : "";
        const emailId = rawEmailId.startsWith("#")
          ? (creationIds.get(rawEmailId.slice(1)) ?? "")
          : rawEmailId;
        if (!emailId) throw new JmapMethodError("invalidProperties", "Missing emailId.");

        const emailRow = await env.DB.prepare(`
          SELECT id, alias, sender, recipients, cc, bcc, subject, text_body, html_body, body_key, internet_references, thread_id
          FROM mail_messages WHERE id = ? AND account_id = ?
        `)
          .bind(emailId, accountId)
          .first<{
            id: string;
            alias: string;
            sender: string;
            recipients: string;
            cc: string;
            bcc: string;
            subject: string;
            text_body: string | null;
            html_body: string | null;
            body_key: string | null;
            internet_references: string | null;
            thread_id: string | null;
          }>();
        if (!emailRow) throw new JmapMethodError("notFound", "Email not found.");

        const from = (
          typeof sub.identityId === "string" && sub.identityId ? sub.identityId : emailRow.alias
        )
          .trim()
          .toLowerCase();
        const enabledAlias = await env.DB.prepare(
          "SELECT 1 FROM mail_addresses WHERE address = ? AND account_id = ? AND enabled = 1",
        )
          .bind(from, accountId)
          .first();
        if (!enabledAlias)
          throw new JmapMethodError("invalidProperties", "Select an enabled sender alias.");

        const envelope =
          sub.envelope && typeof sub.envelope === "object"
            ? (sub.envelope as Record<string, unknown>)
            : null;
        const rcptTo =
          envelope && Array.isArray(envelope.rcptTo)
            ? envelope.rcptTo
                .map((r) =>
                  r && typeof r === "object" && "email" in r && typeof r.email === "string"
                    ? r.email.trim()
                    : "",
                )
                .filter(Boolean)
            : emailRow.recipients
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean);
        const ccList = emailRow.cc
          ? emailRow.cc
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean)
          : [];
        const bccList = emailRow.bcc
          ? emailRow.bcc
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean)
          : [];

        if (rcptTo.length === 0 || rcptTo.length > 50 || !rcptTo.every(validMailbox)) {
          throw new JmapMethodError("invalidProperties", "Enter up to 50 valid email addresses.");
        }

        let body: MailBody;
        if (emailRow.body_key === null) {
          body = { text: emailRow.text_body ?? "", html: emailRow.html_body ?? "" };
        } else {
          const obj = await env.MAIL.get(emailRow.body_key);
          body = obj ? await obj.json<MailBody>() : { text: "", html: "" };
        }

        const attRows = await env.DB.prepare(
          "SELECT position, name, size, type FROM mail_attachments WHERE message_id = ? ORDER BY position ASC",
        )
          .bind(emailId)
          .all<Attachment>();

        const files = await Promise.all(
          attRows.results.map(async (att) => {
            const obj = await env.MAIL.get(contentKey(emailId, att.position));
            if (!obj) throw new JmapMethodError("serverFail", "Attachment missing from storage.");
            return { ...att, content: await obj.arrayBuffer() };
          }),
        );

        const idempKey =
          idempotencyHeader && /^[\x21-\x7e]{1,256}$/.test(idempotencyHeader)
            ? idempotencyHeader
            : `jmap:${accountId}:${emailId}`;
        const fileHashes = await Promise.all(
          files.map(async ({ name, type, content }) => [name, type, await sha256(content)]),
        );
        const fingerprint = await sha256(
          JSON.stringify([from, rcptTo, emailRow.subject, body.text, fileHashes]),
        );

        const submission =
          (await env.DB.prepare(`
            INSERT INTO mail_submissions (account_id, idempotency_key, provider_key, message_id, fingerprint)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(account_id, idempotency_key) DO NOTHING
            RETURNING message_id, provider_key, fingerprint, provider_id
          `)
            .bind(accountId, idempKey, `lithemail/${emailId}`, emailId, fingerprint)
            .first<{
              message_id: string;
              provider_key: string;
              fingerprint: string;
              provider_id: string | null;
            }>()) ??
          (await env.DB.prepare(`
            SELECT message_id, provider_key, fingerprint, provider_id
            FROM mail_submissions WHERE account_id = ? AND idempotency_key = ?
          `)
            .bind(accountId, idempKey)
            .first<{
              message_id: string;
              provider_key: string;
              fingerprint: string;
              provider_id: string | null;
            }>());

        if (!submission)
          throw new JmapMethodError("serverFail", "Send submission could not be reserved.");
        if (submission.fingerprint !== fingerprint) {
          throw new JmapMethodError(
            "invalidArguments",
            "This idempotency key belongs to another draft.",
          );
        }

        let providerId = submission.provider_id;
        let outboundMessageId: string | null = null;
        if (!providerId) {
          resolveOutboundProvider(env, from);
          const now = Date.now();
          const perMinuteLimit = parsePositiveInt(env.OUTBOUND_LIMIT_PER_MINUTE, 10);
          const perDayLimit = parsePositiveInt(env.OUTBOUND_LIMIT_PER_DAY, 200);
          const minuteWindowStart = now - 60_000;
          const utcNow = new Date(now);
          const dayWindowStart = Date.UTC(
            utcNow.getUTCFullYear(),
            utcNow.getUTCMonth(),
            utcNow.getUTCDate(),
          );
          const attempt = await env.DB.prepare(`
            UPDATE mail_submissions SET first_attempt_at = COALESCE(first_attempt_at, ?1)
            WHERE account_id = ?2 AND idempotency_key = ?3 AND (
              first_attempt_at IS NOT NULL OR (
                (SELECT COUNT(*) FROM mail_submissions WHERE account_id = ?2 AND first_attempt_at > ?4) < ?5
                AND (SELECT COUNT(*) FROM mail_submissions WHERE account_id = ?2 AND first_attempt_at >= ?6) < ?7
              )
            )
            RETURNING first_attempt_at, provider_id
          `)
            .bind(
              now,
              accountId,
              idempKey,
              minuteWindowStart,
              perMinuteLimit,
              dayWindowStart,
              perDayLimit,
            )
            .first<{ first_attempt_at: number; provider_id: string | null }>();
          if (!attempt) {
            const minuteRow = await env.DB.prepare(
              "SELECT COUNT(*) AS cnt, MIN(first_attempt_at) AS oldest FROM mail_submissions WHERE account_id = ? AND first_attempt_at > ?",
            )
              .bind(accountId, minuteWindowStart)
              .first<{ cnt: number; oldest: number | null }>();
            const hitMinute = (minuteRow?.cnt ?? 0) >= perMinuteLimit;
            const retryAfter = hitMinute
              ? Math.max(1, Math.ceil(((minuteRow?.oldest ?? now) + 60_000 - now) / 1000))
              : Math.max(1, Math.ceil((dayWindowStart + 86_400_000 - now) / 1000));
            throw new HttpError(
              429,
              hitMinute
                ? `Send rate limit reached (${perMinuteLimit}/minute). Try again in ${retryAfter}s.`
                : `Daily send limit reached (${perDayLimit}/day). Try again tomorrow.`,
              { "Retry-After": String(retryAfter) },
            );
          }
          if (attempt.provider_id) {
            providerId = attempt.provider_id;
          } else {
            if (Date.now() - attempt.first_attempt_at >= RESEND_KEY_LIFETIME - RESEND_TIMEOUT) {
              throw new HttpError(
                409,
                "Outbound retry window expired. The previous delivery could not be confirmed.",
              );
            }
            const refs = messageIds(emailRow.internet_references ?? undefined);
            const headers =
              refs.length > 0
                ? { "In-Reply-To": refs[refs.length - 1], References: refs.join(" ") }
                : undefined;
            const mintedId = mintMessageId(from, emailId);
            const sent = await sendOutbound(env, {
              from,
              to: rcptTo,
              cc: ccList.length ? ccList : undefined,
              bcc: bccList.length ? bccList : undefined,
              subject: emailRow.subject,
              text: body.text,
              html: body.html || undefined,
              messageId: mintedId,
              headers,
              attachments: files.length ? files : undefined,
              idempotencyKey: submission.provider_key,
            });
            providerId = sent.providerId;
            outboundMessageId = sent.messageId;
            await env.DB.batch([
              env.DB.prepare(
                "UPDATE mail_submissions SET provider_id = COALESCE(provider_id, ?) WHERE account_id = ? AND idempotency_key = ?",
              ).bind(providerId, accountId, idempKey),
              env.DB.prepare(
                "UPDATE mail_messages SET internet_message_id = ? WHERE id = ? AND account_id = ?",
              ).bind(outboundMessageId, emailId, accountId),
              ...jmapChangeStatements(env.DB, accountId, [
                { entity: "EmailSubmission", objectId: emailId, changeType: "created" },
              ]),
            ]);
          }
        }

        // Apply onSuccessUpdateEmail if provided, and always move draft -> sent
        const onSuccess =
          args.onSuccessUpdateEmail && typeof args.onSuccessUpdateEmail === "object"
            ? ((args.onSuccessUpdateEmail as Record<string, unknown>)[`#${clientId}`] ??
              (args.onSuccessUpdateEmail as Record<string, unknown>)[clientId])
            : undefined;

        const patch: Record<string, unknown> =
          onSuccess && typeof onSuccess === "object" && !Array.isArray(onSuccess)
            ? {
                ...(onSuccess as Record<string, unknown>),
                "mailboxIds/sent": true,
                "keywords/$draft": null,
                "keywords/$seen": true,
              }
            : { "mailboxIds/sent": true, "keywords/$draft": null, "keywords/$seen": true };
        await applyEmailUpdate(env, accountId, emailId, patch);

        created[clientId] = {
          id: emailId,
          threadId: emailRow.thread_id ?? `t-${emailId}`,
          sendAt: new Date().toISOString(),
          undoStatus: "final",
          xProviderId: providerId,
        };
      } catch (err) {
        if (err instanceof HttpError) throw err;
        notCreated[clientId] = {
          type: err instanceof JmapMethodError ? err.type : "invalidProperties",
          description: err instanceof Error ? err.message : "Could not submit email.",
        };
      }
    }
  }

  return {
    accountId: accountStr,
    oldState,
    newState: await getEntityState(env.DB, accountId, "EmailSubmission"),
    created,
    notCreated,
    updated: {},
    notUpdated: {},
    destroyed: [],
    notDestroyed: {},
  };
}

async function buildSessionObject(env: Env, accountId: number, origin: string) {
  const db = getDb(env.DB);
  const [account] = await db
    .select({ email: authAccount.email })
    .from(authAccount)
    .where(eq(authAccount.id, accountId))
    .limit(1);
  const username =
    account?.email ??
    (accountId === 1 ? (env.ADMIN_EMAIL?.trim().toLowerCase() ?? "admin") : `user-${accountId}`);
  const accountStr = String(accountId);
  const states = await getAllStates(env.DB, accountId);
  const state = `${states.Mailbox}-${states.Email}-${states.Identity}`;

  return {
    capabilities: {
      [CORE_CAPABILITY]: {
        maxSizeUpload: MAX_SEND_FILES_SIZE,
        maxConcurrentUpload: 4,
        maxSizeRequest: 10 * 1024 * 1024,
        maxConcurrentRequests: 4,
        maxCallsInRequest: 16,
        maxObjectsInGet: 100,
        maxObjectsInSet: 100,
        collationAlgorithms: ["i;ascii-casemap", "i;unicode-casemap"],
      },
      [MAIL_CAPABILITY]: {
        maxMailboxesPerEmail: 1,
        maxMailboxDepth: 1,
        maxSizeMailboxName: 64,
        maxSizeAttachmentsPerEmail: MAX_SEND_FILES_SIZE,
        emailQuerySortOptions: ["receivedAt", "sentAt", "size"],
        mayCreateTopLevelMailbox: false,
      },
      [SUBMISSION_CAPABILITY]: {
        maxDelayedSend: 0,
        submissionExtensions: {},
      },
    },
    accounts: {
      [accountStr]: {
        name: username,
        isPersonal: true,
        isReadOnly: false,
        accountCapabilities: {
          [CORE_CAPABILITY]: {},
          [MAIL_CAPABILITY]: {},
          [SUBMISSION_CAPABILITY]: {},
        },
      },
    },
    primaryAccounts: {
      [CORE_CAPABILITY]: accountStr,
      [MAIL_CAPABILITY]: accountStr,
      [SUBMISSION_CAPABILITY]: accountStr,
    },
    username,
    apiUrl: `${origin}/jmap/api`,
    downloadUrl: `${origin}/jmap/download/{accountId}/{blobId}/{name}?type={type}`,
    uploadUrl: `${origin}/jmap/upload/{accountId}`,
    eventSourceUrl: `${origin}/jmap/eventsource?types={types}&closeafter={closeafter}&ping={ping}`,
    state,
  };
}

export const jmapRoutes = new Hono<JmapEnv>();

const requireJmapAuth: MiddlewareHandler<JmapEnv> = async (c, next) => {
  const auth = await authenticateJmap(c.req.raw, c.env);
  if (!auth) {
    throw new HttpError(401, "Sign in or provide a valid JMAP app token.", {
      "WWW-Authenticate": 'Basic realm="LitheMail JMAP", charset="UTF-8"',
    });
  }
  if (auth.via === "cookie" && c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = new URL(c.req.url).origin;
    if (c.req.header("origin") !== origin) {
      throw new HttpError(403, "Request origin does not match this mailbox.");
    }
  }
  c.set("accountId", auth.id);
  c.set("isAdmin", auth.isAdmin);
  c.set("authVia", auth.via);
  await next();
};

jmapRoutes.use("*", requireJmapAuth);

jmapRoutes.get("/session", async (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json(await buildSessionObject(c.env, c.get("accountId"), origin));
});

jmapRoutes.post("/api", async (c) => {
  const accountId = c.get("accountId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON request.");
  }
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as Record<string, unknown>).methodCalls)
  ) {
    throw new HttpError(400, "Expected JMAP methodCalls array.");
  }
  const calls = (body as { methodCalls: unknown[] }).methodCalls;
  if (calls.length > 16) {
    throw new HttpError(400, "Exceeded maxCallsInRequest (16).");
  }

  const idempotencyHeader = c.req.header("Idempotency-Key") ?? null;
  const methodResponses: MethodResponse[] = [];
  const creationIds = new Map<string, string>();

  for (const rawCall of calls) {
    if (
      !Array.isArray(rawCall) ||
      rawCall.length !== 3 ||
      typeof rawCall[0] !== "string" ||
      typeof rawCall[2] !== "string"
    ) {
      throw new HttpError(400, "Malformed JMAP methodCall tuple.");
    }
    const [methodName, rawArgs, callId] = rawCall as MethodCall;
    try {
      const resolvedArgs = resolveReferences(
        rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {},
        methodResponses,
      );

      const recordCreated = (created: unknown) => {
        if (!created || typeof created !== "object") return;
        for (const [cid, obj] of Object.entries(created as Record<string, { id?: string }>)) {
          if (obj?.id) creationIds.set(cid, obj.id);
        }
      };

      let result: Record<string, unknown>;
      switch (methodName) {
        case "Core/echo":
          result = resolvedArgs;
          break;
        case "Mailbox/get":
          result = await handleMailboxGet(resolvedArgs, c.env, accountId);
          break;
        case "Mailbox/query": {
          const { ids, position, total } = filterAndSortMailboxes(MAILBOX_DEFS, resolvedArgs);
          result = {
            accountId: requireAccountId(resolvedArgs, accountId),
            queryState: await getEntityState(c.env.DB, accountId, "Mailbox"),
            canCalculateChanges: false,
            position,
            ids,
            ...(resolvedArgs.calculateTotal === true ? { total } : {}),
          };
          break;
        }
        case "Mailbox/set":
          result = handleMailboxSet(
            resolvedArgs,
            requireAccountId(resolvedArgs, accountId),
            await getEntityState(c.env.DB, accountId, "Mailbox"),
            MAILBOX_DEFS,
          );
          break;
        case "Mailbox/changes":
          result = await handleEntityChanges("Mailbox", resolvedArgs, c.env, accountId);
          break;
        case "Thread/get":
          result = await handleThreadGet(resolvedArgs, c.env, accountId);
          break;
        case "Thread/changes":
          result = await handleEntityChanges("Thread", resolvedArgs, c.env, accountId);
          break;
        case "Email/query":
          result = await handleEmailQuery(resolvedArgs, c.env, accountId);
          break;
        case "Email/get":
          result = await handleEmailGet(resolvedArgs, c.env, accountId);
          break;
        case "Email/changes":
          result = await handleEntityChanges("Email", resolvedArgs, c.env, accountId);
          break;
        case "Email/set":
          result = await handleEmailSet(resolvedArgs, c.env, accountId, idempotencyHeader);
          recordCreated(result.created);
          break;
        case "Email/import":
          result = await handleEmailImport(
            resolvedArgs,
            c.env,
            accountId,
            requireAccountId(resolvedArgs, accountId),
            await getEntityState(c.env.DB, accountId, "Email"),
            MAILBOX_DEFS,
            () => getEntityState(c.env.DB, accountId, "Email"),
          );
          recordCreated(result.created);
          break;
        case "Identity/get":
          result = await handleIdentityGet(resolvedArgs, c.env, accountId);
          break;
        case "Identity/changes":
          result = await handleEntityChanges("Identity", resolvedArgs, c.env, accountId);
          break;
        case "EmailSubmission/get":
          result = await handleEmailSubmissionGet(resolvedArgs, c.env, accountId);
          break;
        case "EmailSubmission/set":
          result = await handleEmailSubmissionSet(
            resolvedArgs,
            c.env,
            accountId,
            idempotencyHeader,
            creationIds,
          );
          break;
        case "EmailSubmission/changes":
          result = await handleEntityChanges("EmailSubmission", resolvedArgs, c.env, accountId);
          break;
        default:
          throw new JmapMethodError("unknownMethod", `Unknown method: ${methodName}`);
      }
      methodResponses.push([methodName, result, callId]);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err instanceof JmapMethodError) {
        methodResponses.push(["error", { type: err.type, description: err.message }, callId]);
      } else {
        console.error(`JMAP method ${methodName} failed`, err);
        methodResponses.push([
          "error",
          { type: "serverFail", description: "Internal server error." },
          callId,
        ]);
      }
    }
  }

  const states = await getAllStates(c.env.DB, accountId);
  return c.json({
    methodResponses,
    sessionState: `${states.Mailbox}-${states.Email}-${states.Identity}`,
  });
});

jmapRoutes.post("/upload/:accountId", async (c) => {
  const accountId = c.get("accountId");
  if (c.req.param("accountId") !== String(accountId)) {
    throw new HttpError(403, "Account mismatch.");
  }
  const contentType = c.req.header("Content-Type")?.split(";", 1)[0].trim() || GENERIC_TYPE;
  const buffer = await c.req.arrayBuffer();
  if (buffer.byteLength > MAX_SEND_FILES_SIZE) {
    throw new HttpError(413, "Upload exceeds maxSizeUpload.");
  }
  const blobId = `blob-${crypto.randomUUID()}`;
  const r2Key = `jmap/blobs/${accountId}/${blobId}`;
  await c.env.MAIL.put(r2Key, buffer, { httpMetadata: { contentType } });
  const db = getDb(c.env.DB);
  await db.insert(jmapBlobs).values({
    id: blobId,
    accountId,
    r2Key,
    type: contentType,
    size: buffer.byteLength,
  });
  return c.json(
    {
      accountId: String(accountId),
      blobId,
      type: contentType,
      size: buffer.byteLength,
    },
    201,
  );
});

jmapRoutes.get("/download/:accountId/:blobId/:name", async (c) => {
  const accountId = c.get("accountId");
  if (c.req.param("accountId") !== String(accountId)) {
    throw new HttpError(403, "Account mismatch.");
  }
  const blobId = decodeURIComponent(c.req.param("blobId"));
  const name = decodeURIComponent(c.req.param("name") || "download");
  const queryType = c.req.query("type");

  if (blobId.startsWith("att:")) {
    const [, mailId, pos] = blobId.split(":");
    if (!mailId || !pos || !/^[1-9]\d{0,8}$/.test(pos))
      throw new HttpError(404, "Attachment not found.");
    const db = getDb(c.env.DB);
    const [file] = await db
      .select({ name: mailAttachments.name })
      .from(mailAttachments)
      .innerJoin(mailMessages, eq(mailMessages.id, mailAttachments.messageId))
      .where(
        and(
          eq(mailMessages.id, mailId),
          eq(mailAttachments.position, Number(pos)),
          eq(mailMessages.accountId, accountId),
        ),
      )
      .limit(1);
    if (!file) throw new HttpError(404, "Attachment not found.");
    return download(
      c.env,
      contentKey(mailId, pos),
      name === "file" ? file.name : name || file.name,
      queryType || GENERIC_TYPE,
    );
  }

  if (blobId.startsWith("raw:")) {
    const mailId = blobId.slice(4);
    const db = getDb(c.env.DB);
    const [row] = await db
      .select({ rawKey: mailMessages.rawKey })
      .from(mailMessages)
      .where(and(eq(mailMessages.id, mailId), eq(mailMessages.accountId, accountId)))
      .limit(1);
    if (!row?.rawKey) throw new HttpError(404, "Raw message not found.");
    return download(c.env, row.rawKey, name || "message.eml", queryType || "message/rfc822");
  }

  if (blobId.startsWith("body:")) {
    const mailId = blobId.slice(5);
    const row = await c.env.DB.prepare(
      "SELECT text_body, html_body, body_key FROM mail_messages WHERE id = ? AND account_id = ?",
    )
      .bind(mailId, accountId)
      .first<{ text_body: string | null; html_body: string | null; body_key: string | null }>();
    if (!row) throw new HttpError(404, "Message not found.");
    const text = row.body_key
      ? ((await c.env.MAIL.get(row.body_key).then((o) => o?.json<MailBody>()))?.text ?? "")
      : (row.text_body ?? "");
    return new Response(text, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": queryType || "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const db = getDb(c.env.DB);
  const [blob] = await db
    .select({ r2Key: jmapBlobs.r2Key, type: jmapBlobs.type })
    .from(jmapBlobs)
    .where(and(eq(jmapBlobs.id, blobId), eq(jmapBlobs.accountId, accountId)))
    .limit(1);
  if (!blob) throw new HttpError(404, "Blob not found.");
  return download(c.env, blob.r2Key, name, queryType || blob.type || GENERIC_TYPE);
});

jmapRoutes.get("/eventsource", (c) => {
  return new Response("event: state\ndata: {}\n\n", {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
    },
  });
});
