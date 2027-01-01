import type { Env } from "./env";
import type { MailFolder } from "./mail";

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
