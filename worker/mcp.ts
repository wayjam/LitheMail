import { Hono } from "hono";
import { authenticateJmap } from "./auth";
import { HttpError } from "./http";
import {
  type MailFolder,
  contentKey,
  createAliasForAccount,
  jmapChangeStatements,
  previewOf,
  resolveThreadId,
  setAliasEnabledForAccount,
} from "./mail";
import { notifyAccountRealtime } from "./realtime-notify";
import { resolveSiteName } from "./site";
import type { AppEnv } from "./types";

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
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

function normalizeEmailIds(args: Record<string, unknown>): string[] {
  const raw: string[] = [];
  if (typeof args.id === "string" && args.id.trim()) {
    raw.push(args.id.trim());
  }
  if (Array.isArray(args.ids)) {
    for (const item of args.ids) {
      if (typeof item === "string" && item.trim()) {
        raw.push(item.trim());
      }
    }
  }
  const ids = [...new Set(raw)];
  if (ids.length === 0) {
    throw new Error("Provide an email id or a non-empty ids array.");
  }
  if (ids.length > 50) {
    throw new Error("At most 50 email IDs can be updated per call.");
  }
  return ids;
}

function updateSeenKeyword(rawKeywords: string | null, seen: boolean): string {
  let parsed: Record<string, boolean> = {};
  if (rawKeywords) {
    try {
      const obj = JSON.parse(rawKeywords) as unknown;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsed = { ...(obj as Record<string, boolean>) };
      }
    } catch {
      parsed = {};
    }
  }
  if (seen) {
    return JSON.stringify({ ...parsed, $seen: true });
  }
  const { $seen: _removed, ...rest } = parsed;
  return JSON.stringify(rest);
}

const MCP_TOOLS = [
  {
    name: "list_mailboxes",
    description:
      "List all LitheMail folders (inbox, drafts, sent, archive, trash) with total and unread counts.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "search_emails",
    description: "Full-text search across email subjects, senders, recipients, and message bodies.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search keywords." },
        alias: {
          type: "string",
          description: "Optional recipient alias email address to filter by.",
        },
        folder: {
          type: "string",
          enum: ["inbox", "drafts", "sent", "archive", "trash"],
          description: "Optional folder filter.",
        },
        unreadOnly: { type: "boolean", description: "Only return unread emails." },
        limit: { type: "number", description: "Max results to return (1-50, default 20)." },
      },
    },
  },
  {
    name: "read_email",
    description:
      "Read full headers and plain-text body for a specific email ID. Does not change read/unread status; use mark_email_read to mark as read.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Email ID." },
      },
      required: ["id"],
    },
  },
  {
    name: "mark_email_read",
    description: "Mark one or more emails as read or unread.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Single email ID." },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "List of email IDs (1-50).",
        },
        read: {
          type: "boolean",
          description: "Set true (default) to mark as read, or false to mark as unread.",
        },
      },
    },
  },
  {
    name: "move_email",
    description:
      "Move one or more emails to archive or trash, or restore them to their original folder (inbox/sent/drafts).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Single email ID." },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "List of email IDs (1-50).",
        },
        destination: {
          type: "string",
          enum: ["archive", "trash", "restore"],
          description:
            "Target folder: 'archive', 'trash', or 'restore' (returns to original folder).",
        },
      },
      required: ["destination"],
    },
  },
  {
    name: "delete_email",
    description:
      "Delete one or more emails. Moves to Trash by default; set permanent=true to permanently destroy the email(s) and stored R2 content.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Single email ID." },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "List of email IDs (1-50).",
        },
        permanent: {
          type: "boolean",
          description:
            "Set true to permanently delete (irreversible). Defaults to false (moves to Trash).",
        },
      },
    },
  },
  {
    name: "create_draft",
    description:
      "Save a new email draft or reply draft in the Drafts folder for review before sending.",
    inputSchema: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Optional sender alias; defaults to primary enabled alias.",
        },
        to: { type: "string", description: "Comma-separated recipient email addresses." },
        cc: { type: "string", description: "Optional comma-separated CC addresses." },
        subject: { type: "string", description: "Email subject." },
        text: { type: "string", description: "Plain-text message body." },
      },
      required: ["to", "subject", "text"],
    },
  },
  {
    name: "list_aliases",
    description:
      "List all mailbox aliases (permanent, temporary, and auto-captured) with status, note, and expiry.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_temp_alias",
    description:
      "Create a temporary/disposable email alias. Generates a random address if local is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        local: { type: "string", description: "Optional local part; auto-generated if omitted." },
        domain: { type: "string", description: "Optional configured mail domain." },
        note: { type: "string", description: "Optional purpose label (e.g. site or test name)." },
        ttl_minutes: {
          type: "number",
          description: "Optional lifetime in minutes before auto-disable (e.g. 60, 1440).",
        },
        auto_purge: {
          type: "boolean",
          description: "Optional: automatically purge received messages after expiry grace period.",
        },
      },
    },
  },
  {
    name: "disable_alias",
    description: "Disable (burn) or re-enable an alias so it stops or resumes receiving mail.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Full alias email address to disable or enable." },
        enabled: {
          type: "boolean",
          description: "Set false (default) to burn/disable, or true to re-enable.",
        },
      },
      required: ["address"],
    },
  },
];

export const mcpRoutes = new Hono<AppEnv>();

mcpRoutes.post("/", async (c) => {
  const auth = await authenticateJmap(c.req.raw, c.env);
  if (!auth) {
    throw new HttpError(401, "Provide a valid Bearer app token to access MCP.");
  }
  const accountId = auth.id;

  let req: JsonRpcRequest;
  try {
    req = await c.req.json<JsonRpcRequest>();
  } catch {
    return c.json(rpcError(null, -32700, "Parse error"), 400);
  }

  const method = req.method ?? "";
  const params = req.params ?? {};

  if (method === "initialize") {
    return c.json(
      rpcResult(req.id, {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: resolveSiteName(c.env), version: "1.0.0" },
      }),
    );
  }

  if (method === "notifications/initialized") {
    return c.body(null, 202);
  }

  if (method === "ping") {
    return c.json(rpcResult(req.id, {}));
  }

  if (method === "tools/list") {
    return c.json(rpcResult(req.id, { tools: MCP_TOOLS }));
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : "";
    const args = (
      params.arguments && typeof params.arguments === "object" ? params.arguments : {}
    ) as Record<string, unknown>;

    try {
      if (toolName === "list_mailboxes") {
        const { results } = await c.env.DB.prepare(`
          SELECT mailbox, count(*) AS total, coalesce(sum(unread), 0) AS unread
          FROM mail_messages
          WHERE account_id = ?
          GROUP BY mailbox
        `)
          .bind(accountId)
          .all<{ mailbox: string; total: number; unread: number }>();
        return c.json(
          rpcResult(req.id, {
            content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
          }),
        );
      }

      if (toolName === "search_emails") {
        const limit =
          typeof args.limit === "number" && args.limit > 0
            ? Math.min(Math.floor(args.limit), 50)
            : 20;
        const clauses: string[] = ["account_id = ?"];
        const bindings: (string | number)[] = [accountId];

        if (typeof args.folder === "string" && args.folder) {
          clauses.push("mailbox = ?");
          bindings.push(args.folder);
        }
        if (typeof args.alias === "string" && args.alias.trim()) {
          clauses.push("alias = ?");
          bindings.push(args.alias.trim().toLowerCase());
        }
        if (args.unreadOnly === true) {
          clauses.push("unread = 1");
        }
        if (typeof args.query === "string" && args.query.trim()) {
          const fts = buildFtsMatch(args.query);
          if (fts) {
            clauses.push(
              "id IN (SELECT id FROM mail_messages_fts WHERE account_id = ? AND mail_messages_fts MATCH ?)",
            );
            bindings.push(accountId, fts);
          }
        }

        const { results } = await c.env.DB.prepare(`
          SELECT id, mailbox AS folder, sender, recipients, subject, preview, date, unread
          FROM mail_messages
          WHERE ${clauses.join(" AND ")}
          ORDER BY date DESC, id DESC
          LIMIT ?
        `)
          .bind(...bindings, limit)
          .all();

        return c.json(
          rpcResult(req.id, {
            content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
          }),
        );
      }

      if (toolName === "read_email") {
        const id = typeof args.id === "string" ? args.id : "";
        if (!id) throw new Error("Missing email id.");
        const row = await c.env.DB.prepare(`
          SELECT id, mailbox AS folder, sender, recipients, cc, subject, date, unread, text_body, html_body, body_key
          FROM mail_messages WHERE id = ? AND account_id = ?
        `)
          .bind(id, accountId)
          .first<{
            id: string;
            folder: string;
            sender: string;
            recipients: string;
            cc: string;
            subject: string;
            date: string;
            unread: number;
            text_body: string | null;
            html_body: string | null;
            body_key: string | null;
          }>();
        if (!row) throw new Error("Email not found.");
        let text = row.text_body ?? "";
        if (row.body_key) {
          const obj = await c.env.MAIL.get(row.body_key);
          if (obj) {
            const parsed = await obj.json<{ text?: string }>();
            text = parsed.text ?? "";
          }
        }
        return c.json(
          rpcResult(req.id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    id: row.id,
                    folder: row.folder,
                    from: row.sender,
                    to: row.recipients,
                    cc: row.cc,
                    subject: row.subject,
                    date: row.date,
                    unread: row.unread === 1,
                    text,
                  },
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }

      if (toolName === "mark_email_read") {
        const ids = normalizeEmailIds(args);
        const read = typeof args.read === "boolean" ? args.read : true;
        const placeholders = ids.map(() => "?").join(", ");
        const { results: existing } = await c.env.DB.prepare(
          `SELECT id, mailbox, keywords FROM mail_messages WHERE account_id = ? AND id IN (${placeholders})`,
        )
          .bind(accountId, ...ids)
          .all<{ id: string; mailbox: MailFolder; keywords: string | null }>();

        const foundSet = new Set(existing.map((r) => r.id));
        const notFound = ids.filter((id) => !foundSet.has(id));
        if (existing.length > 0) {
          const unreadVal = read ? 0 : 1;
          const mailboxes = [...new Set(existing.map((r) => r.mailbox))];
          await c.env.DB.batch([
            ...existing.map((row) =>
              c.env.DB.prepare(
                "UPDATE mail_messages SET unread = ?, keywords = ? WHERE id = ? AND account_id = ?",
              ).bind(unreadVal, updateSeenKeyword(row.keywords, read), row.id, accountId),
            ),
            ...jmapChangeStatements(c.env.DB, accountId, [
              ...existing.map((row) => ({
                entity: "Email" as const,
                objectId: row.id,
                changeType: "updated" as const,
              })),
              ...mailboxes.map((objectId) => ({
                entity: "Mailbox" as const,
                objectId,
                changeType: "updated" as const,
              })),
            ]),
          ]);
          await notifyAccountRealtime(c.env, {
            type: "state.changed",
            accountId,
            timestamp: Date.now(),
          });
        }
        return c.json(
          rpcResult(req.id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { updated: existing.map((r) => r.id), notFound, read },
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }

      if (toolName === "move_email") {
        const ids = normalizeEmailIds(args);
        const destination = typeof args.destination === "string" ? args.destination : "";
        if (destination !== "archive" && destination !== "trash" && destination !== "restore") {
          throw new Error("Invalid destination. Must be 'archive', 'trash', or 'restore'.");
        }
        const movedFolder: "archive" | "trash" | null =
          destination === "restore" ? null : destination;
        const placeholders = ids.map(() => "?").join(", ");
        const { results: existing } = await c.env.DB.prepare(
          `SELECT id, folder, mailbox FROM mail_messages WHERE account_id = ? AND id IN (${placeholders})`,
        )
          .bind(accountId, ...ids)
          .all<{ id: string; folder: MailFolder; mailbox: MailFolder }>();

        const foundSet = new Set(existing.map((r) => r.id));
        const notFound = ids.filter((id) => !foundSet.has(id));
        if (existing.length > 0) {
          const mailboxes = new Set<MailFolder>();
          for (const row of existing) {
            mailboxes.add(row.mailbox);
            mailboxes.add(movedFolder ?? row.folder);
          }
          await c.env.DB.batch([
            ...existing.map((row) =>
              c.env.DB.prepare(
                "UPDATE mail_messages SET moved_folder = ? WHERE id = ? AND account_id = ?",
              ).bind(movedFolder, row.id, accountId),
            ),
            ...jmapChangeStatements(c.env.DB, accountId, [
              ...existing.map((row) => ({
                entity: "Email" as const,
                objectId: row.id,
                changeType: "updated" as const,
              })),
              ...[...mailboxes].map((objectId) => ({
                entity: "Mailbox" as const,
                objectId,
                changeType: "updated" as const,
              })),
            ]),
          ]);
          await notifyAccountRealtime(c.env, {
            type: "state.changed",
            accountId,
            timestamp: Date.now(),
          });
        }
        return c.json(
          rpcResult(req.id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { moved: existing.map((r) => r.id), notFound, destination },
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }

      if (toolName === "delete_email") {
        const ids = normalizeEmailIds(args);
        const permanent = args.permanent === true;
        const placeholders = ids.map(() => "?").join(", ");
        const { results: existing } = await c.env.DB.prepare(
          `SELECT id, mailbox, raw_key, body_key FROM mail_messages WHERE account_id = ? AND id IN (${placeholders})`,
        )
          .bind(accountId, ...ids)
          .all<{
            id: string;
            mailbox: MailFolder;
            raw_key: string | null;
            body_key: string | null;
          }>();

        const foundIds = existing.map((r) => r.id);
        const foundSet = new Set(foundIds);
        const notFound = ids.filter((id) => !foundSet.has(id));

        if (existing.length > 0) {
          if (!permanent) {
            const mailboxes = new Set<MailFolder>(["trash"]);
            for (const row of existing) mailboxes.add(row.mailbox);
            await c.env.DB.batch([
              ...existing.map((row) =>
                c.env.DB.prepare(
                  "UPDATE mail_messages SET moved_folder = 'trash' WHERE id = ? AND account_id = ?",
                ).bind(row.id, accountId),
              ),
              ...jmapChangeStatements(c.env.DB, accountId, [
                ...existing.map((row) => ({
                  entity: "Email" as const,
                  objectId: row.id,
                  changeType: "updated" as const,
                })),
                ...[...mailboxes].map((objectId) => ({
                  entity: "Mailbox" as const,
                  objectId,
                  changeType: "updated" as const,
                })),
              ]),
            ]);
          } else {
            const foundPlaceholders = foundIds.map(() => "?").join(", ");
            const { results: atts } = await c.env.DB.prepare(
              `SELECT message_id, position FROM mail_attachments WHERE message_id IN (${foundPlaceholders})`,
            )
              .bind(...foundIds)
              .all<{ message_id: string; position: number }>();

            const r2Keys: string[] = [];
            for (const row of existing) {
              if (row.raw_key) r2Keys.push(row.raw_key);
              if (row.body_key) r2Keys.push(row.body_key);
            }
            for (const att of atts) {
              r2Keys.push(contentKey(att.message_id, att.position));
            }

            const mailboxes = [...new Set(existing.map((r) => r.mailbox))];
            await c.env.DB.batch([
              ...foundIds.map((id) =>
                c.env.DB.prepare("DELETE FROM mail_messages WHERE id = ? AND account_id = ?").bind(
                  id,
                  accountId,
                ),
              ),
              ...jmapChangeStatements(c.env.DB, accountId, [
                ...foundIds.map((objectId) => ({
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
            ]);
            if (r2Keys.length > 0) {
              await Promise.allSettled(r2Keys.map((key) => c.env.MAIL.delete(key)));
            }
          }
          await notifyAccountRealtime(c.env, {
            type: "state.changed",
            accountId,
            timestamp: Date.now(),
          });
        }
        return c.json(
          rpcResult(req.id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    deleted: foundIds,
                    notFound,
                    permanent,
                    ...(permanent ? {} : { movedTo: "trash" }),
                  },
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }

      if (toolName === "create_draft") {
        const to = typeof args.to === "string" ? args.to.trim() : "";
        const cc = typeof args.cc === "string" ? args.cc.trim() : "";
        const subject = typeof args.subject === "string" ? args.subject.trim() : "";
        const text = typeof args.text === "string" ? args.text : "";
        if (!to || !subject) throw new Error("Missing to or subject.");

        let from = typeof args.from === "string" ? args.from.trim().toLowerCase() : "";
        if (!from) {
          const def = await c.env.DB.prepare(
            "SELECT address FROM mail_addresses WHERE account_id = ? AND enabled = 1 ORDER BY is_default DESC, address ASC LIMIT 1",
          )
            .bind(accountId)
            .first<{ address: string }>();
          from = def?.address ?? "";
        }
        if (!from) throw new Error("No enabled sender alias found.");

        const id = crypto.randomUUID();
        const date = new Date().toISOString();
        const threadId = await resolveThreadId(c.env.DB, accountId, [], id);
        await c.env.DB.batch([
          c.env.DB.prepare(`
            INSERT INTO mail_messages (id, account_id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
              thread_id, keywords, size, text_body, html_body)
            VALUES (?, ?, 'drafts', ?, ?, ?, ?, '', ?, ?, ?, 0, ?, '{"$draft":true}', ?, ?, '')
          `).bind(
            id,
            accountId,
            from,
            from,
            to,
            cc,
            subject,
            previewOf({ text, html: "" }),
            date,
            threadId,
            new TextEncoder().encode(text).byteLength,
            text,
          ),
          ...jmapChangeStatements(c.env.DB, accountId, [
            { entity: "Email", objectId: id, changeType: "created" },
            { entity: "Mailbox", objectId: "drafts", changeType: "updated" },
          ]),
        ]);
        await notifyAccountRealtime(c.env, {
          type: "state.changed",
          accountId,
          timestamp: Date.now(),
        });
        return c.json(
          rpcResult(req.id, {
            content: [
              { type: "text", text: JSON.stringify({ draftId: id, from, to, subject }, null, 2) },
            ],
          }),
        );
      }

      if (toolName === "list_aliases") {
        const { results } = await c.env.DB.prepare(`
          SELECT address, is_default, enabled, kind, note, expires_at, created_at, auto_purge, purged_at
          FROM mail_addresses
          WHERE account_id = ?
          ORDER BY is_default DESC, address ASC
        `)
          .bind(accountId)
          .all<{
            address: string;
            is_default: number;
            enabled: number;
            kind: string;
            note: string | null;
            expires_at: number | null;
            created_at: number | null;
            auto_purge: number;
            purged_at: number | null;
          }>();
        return c.json(
          rpcResult(req.id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  results.map((r) => ({
                    address: r.address,
                    isDefault: r.is_default === 1,
                    enabled: r.enabled === 1,
                    kind: r.kind,
                    note: r.note,
                    expiresAt: r.expires_at,
                    createdAt: r.created_at,
                    autoPurge: r.auto_purge === 1,
                    purgedAt: r.purged_at,
                  })),
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }

      if (toolName === "create_temp_alias") {
        const local = typeof args.local === "string" ? args.local : undefined;
        const domain = typeof args.domain === "string" ? args.domain : undefined;
        const note = typeof args.note === "string" ? args.note : null;
        const ttlMinutes = typeof args.ttl_minutes === "number" ? args.ttl_minutes : null;
        const autoPurge = typeof args.auto_purge === "boolean" ? args.auto_purge : undefined;
        const created = await createAliasForAccount(c.env, accountId, {
          local,
          domain,
          kind: "temp",
          note,
          ttlMinutes,
          autoPurge,
        });
        return c.json(
          rpcResult(req.id, {
            content: [{ type: "text", text: JSON.stringify(created, null, 2) }],
          }),
        );
      }

      if (toolName === "disable_alias") {
        const address = typeof args.address === "string" ? args.address : "";
        if (!address.trim()) throw new Error("Missing address.");
        const enabled = typeof args.enabled === "boolean" ? args.enabled : false;
        const updated = await setAliasEnabledForAccount(c.env, accountId, address, enabled);
        return c.json(
          rpcResult(req.id, {
            content: [{ type: "text", text: JSON.stringify(updated, null, 2) }],
          }),
        );
      }

      return c.json(rpcError(req.id, -32601, `Unknown tool: ${toolName}`));
    } catch (err) {
      return c.json(
        rpcResult(req.id, {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : "Tool error" }],
        }),
      );
    }
  }

  return c.json(rpcError(req.id, -32601, `Method not found: ${method}`));
});
