import type { Env } from "./env";
import type { MailBody, MailFolder } from "./mail";

export function buildIdentityList(
  rows: ReadonlyArray<{ address: string; isDefault: number }>,
  requestedIds: string[] | null,
): { list: Array<Record<string, unknown>>; notFound: string[] } {
  const byId = new Map(rows.map((r) => [encodeIdentityId(r.address), r]));
  const byEmail = new Map(rows.map((r) => [r.address.toLowerCase(), r]));
  const list: Array<Record<string, unknown>> = [];
  const notFound: string[] = [];
  for (const id of requestedIds ?? rows.map((r) => encodeIdentityId(r.address))) {
    const row = byId.get(id) ?? byEmail.get(id.toLowerCase());
    if (!row) {
      notFound.push(id);
      continue;
    }
    list.push({
      id: encodeIdentityId(row.address),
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
  return { list, notFound };
}

export function encodeIdentityId(address: string): string {
  const bytes = new TextEncoder().encode(address.trim().toLowerCase());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `id-${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export function decodeIdentityId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("id-")) return trimmed.toLowerCase();
  try {
    const b64 = trimmed.slice(3).replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes).trim().toLowerCase();
    return decoded.includes("@") ? decoded : trimmed.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export type ParsedBlobRef =
  | { kind: "raw"; mailId: string }
  | { kind: "body"; mailId: string }
  | { kind: "att"; mailId: string; pos: number }
  | null;

export function parseBlobRef(blobId: string): ParsedBlobRef {
  if (blobId.startsWith("att:")) {
    const [, mailId, pos] = blobId.split(":");
    return mailId && pos && /^[1-9]\d{0,8}$/.test(pos)
      ? { kind: "att", mailId, pos: Number(pos) }
      : null;
  }
  if (blobId.startsWith("att-")) {
    const lastDash = blobId.lastIndexOf("-");
    if (lastDash <= 4) return null;
    const mailId = blobId.slice(4, lastDash);
    const pos = blobId.slice(lastDash + 1);
    return mailId && /^[1-9]\d{0,8}$/.test(pos) ? { kind: "att", mailId, pos: Number(pos) } : null;
  }
  if (blobId.startsWith("raw:")) return { kind: "raw", mailId: blobId.slice(4) };
  if (blobId.startsWith("raw-")) return { kind: "raw", mailId: blobId.slice(4) };
  if (blobId.startsWith("body:")) return { kind: "body", mailId: blobId.slice(5) };
  if (blobId.startsWith("body-")) return { kind: "body", mailId: blobId.slice(5) };
  return null;
}

export function buildEmailHeaders(row: {
  sender: string;
  recipients: string;
  cc: string;
  bcc: string;
  subject: string;
  date: string;
  internet_message_id: string | null;
  internet_references: string | null;
  list_unsubscribe: string | null;
}): Array<{ name: string; value: string }> {
  const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
  const headers: Array<{ name: string; value: string }> = [];
  if (row.sender) headers.push({ name: "From", value: ` ${clean(row.sender)}` });
  if (row.recipients) headers.push({ name: "To", value: ` ${clean(row.recipients)}` });
  if (row.cc) headers.push({ name: "Cc", value: ` ${clean(row.cc)}` });
  if (row.bcc) headers.push({ name: "Bcc", value: ` ${clean(row.bcc)}` });
  headers.push({ name: "Subject", value: ` ${clean(row.subject)}` });
  const parsedDate = Date.parse(row.date);
  headers.push({
    name: "Date",
    value: ` ${Number.isFinite(parsedDate) ? new Date(parsedDate).toUTCString() : clean(row.date)}`,
  });
  if (row.internet_message_id) {
    headers.push({ name: "Message-ID", value: ` ${clean(row.internet_message_id)}` });
  }
  if (row.internet_references) {
    headers.push({ name: "References", value: ` ${clean(row.internet_references)}` });
  }
  if (row.list_unsubscribe) {
    headers.push({ name: "List-Unsubscribe", value: ` <${clean(row.list_unsubscribe)}>` });
  }
  return headers;
}

export function buildSyntheticRfc5322(
  row: {
    sender: string;
    recipients: string;
    cc: string;
    bcc: string;
    subject: string;
    date: string;
    internet_message_id: string | null;
    internet_references: string | null;
    list_unsubscribe: string | null;
  },
  body: MailBody,
): string {
  const lines = buildEmailHeaders(row).map((h) => `${h.name}:${h.value}`);
  lines.push("MIME-Version: 1.0");
  if (body.html) {
    const boundary = `lithemail-${crypto.randomUUID().replace(/-/g, "")}`;
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    return `${lines.join("\r\n")}\r\n\r\n--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body.text ?? ""}\r\n--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${body.html}\r\n--${boundary}--\r\n`;
  }
  lines.push("Content-Type: text/plain; charset=utf-8");
  return `${lines.join("\r\n")}\r\n\r\n${body.text ?? ""}`;
}

export type MailboxDef = {
  id: MailFolder;
  name: string;
  role: MailFolder;
  sortOrder: number;
};

export function buildMailboxList(
  defs: readonly MailboxDef[],
  requestedIds: string[] | null,
  byBox: Map<
    MailFolder,
    {
      mailbox: MailFolder;
      total: number;
      unread: number;
      total_threads: number;
      unread_threads: number;
    }
  >,
  unreadByAlias: Record<string, number>,
): { list: Array<Record<string, unknown>>; notFound: string[] } {
  const list: Array<Record<string, unknown>> = [];
  const notFound: string[] = [];
  const targetIds = requestedIds ?? defs.map((m) => m.id);
  for (const id of targetIds) {
    const def = defs.find((m) => m.id === id);
    if (!def) {
      notFound.push(id);
      continue;
    }
    const stats = byBox.get(def.id);
    const entry: Record<string, unknown> = {
      id: def.id,
      name: def.name,
      parentId: null,
      role: def.role,
      sortOrder: def.sortOrder,
      totalEmails: stats?.total ?? 0,
      unreadEmails: stats?.unread ?? 0,
      totalThreads: stats?.total_threads ?? 0,
      unreadThreads: stats?.unread_threads ?? 0,
      myRights: {
        mayReadItems: true,
        mayAddItems: true,
        mayRemoveItems: true,
        maySetSeen: true,
        maySetKeywords: true,
        mayCreateChild: false,
        mayRename: false,
        mayDelete: false,
        maySubmit: true,
      },
      isSubscribed: true,
    };
    if (def.id === "inbox") entry.xUnreadByAlias = unreadByAlias;
    list.push(entry);
  }
  return { list, notFound };
}

export function filterAndSortMailboxes(
  defs: readonly MailboxDef[],
  args: Record<string, unknown>,
): { ids: MailFolder[]; position: number; total: number } {
  const filter =
    args.filter && typeof args.filter === "object" && !Array.isArray(args.filter)
      ? (args.filter as Record<string, unknown>)
      : null;

  let matched = [...defs];
  if (filter) {
    matched = matched.filter((def) => {
      if ("parentId" in filter && filter.parentId !== null) return false;
      if (
        typeof filter.name === "string" &&
        !def.name.toLowerCase().includes(filter.name.toLowerCase())
      ) {
        return false;
      }
      if ("role" in filter) {
        if (filter.role === null) return false;
        if (typeof filter.role === "string" && def.role !== filter.role) return false;
      }
      if (filter.hasAnyRole === false) return false;
      if (filter.isSubscribed === false) return false;
      return true;
    });
  }

  if (Array.isArray(args.sort) && args.sort.length > 0) {
    const first = args.sort[0];
    if (first && typeof first === "object") {
      const prop = (first as Record<string, unknown>).property;
      const dir = (first as Record<string, unknown>).isAscending === false ? -1 : 1;
      if (prop === "name") {
        matched.sort((a, b) => a.name.localeCompare(b.name) * dir);
      } else if (prop === "sortOrder") {
        matched.sort((a, b) => (a.sortOrder - b.sortOrder) * dir);
      }
    }
  } else {
    matched.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const total = matched.length;
  const position =
    typeof args.position === "number" && args.position >= 0 ? Math.floor(args.position) : 0;
  const limit = typeof args.limit === "number" && args.limit > 0 ? Math.floor(args.limit) : total;
  return {
    ids: matched.slice(position, position + limit).map((m) => m.id),
    position,
    total,
  };
}

export async function resolveEmailAnchorPosition(
  env: Env,
  anchor: string,
  anchorOffset: number,
  options: {
    collapseThreads: boolean;
    whereSql: string;
    cursorClause: string;
    orderBy: string;
    queryParams: (string | number)[];
  },
): Promise<number | null> {
  const { collapseThreads, whereSql, cursorClause, orderBy, queryParams } = options;
  const sql = collapseThreads
    ? `WITH ranked AS (
         SELECT id, date, size,
                ROW_NUMBER() OVER (PARTITION BY coalesce(thread_id, 't-' || id) ORDER BY ${orderBy}) AS rn
         FROM mail_messages
         WHERE ${whereSql}
       )
       SELECT id FROM ranked WHERE rn = 1${cursorClause} ORDER BY ${orderBy}`
    : `SELECT id FROM mail_messages WHERE ${whereSql}${cursorClause} ORDER BY ${orderBy}`;
  const res = await env.DB.prepare(sql)
    .bind(...queryParams)
    .all<{ id: string }>();
  const idx = res.results.findIndex((r) => r.id === anchor);
  return idx === -1 ? null : Math.max(0, idx + anchorOffset);
}
