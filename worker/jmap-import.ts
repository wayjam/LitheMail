import { and, eq } from "drizzle-orm";
import PostalMime from "postal-mime";
import { getDb, jmapBlobs } from "./db";
import type { Env } from "./env";
import type { MailboxDef } from "./jmap-query";
import {
  GENERIC_TYPE,
  MAX_D1_BODY_BYTES,
  type MailFolder,
  type OriginalFolder,
  attachmentStatements,
  contentKey,
  jmapChangeStatements,
  messageIds,
  previewOf,
  resolveThreadId,
  storeAttachments,
} from "./mail";

const encoder = new TextEncoder();

export function handleMailboxSet(
  args: Record<string, unknown>,
  accountStr: string,
  state: string,
  mailboxDefs: readonly MailboxDef[],
): Record<string, unknown> {
  const validIds = new Set<string>(mailboxDefs.map((m) => m.id));
  const notCreated: Record<string, { type: string; description: string }> = {};
  const updated: Record<string, null> = {};
  const notUpdated: Record<string, { type: string; description: string }> = {};
  const notDestroyed: Record<string, { type: string; description: string }> = {};

  if (args.create && typeof args.create === "object" && !Array.isArray(args.create)) {
    for (const cid of Object.keys(args.create as Record<string, unknown>)) {
      notCreated[cid] = {
        type: "forbidden",
        description: "System mailboxes are fixed on this server.",
      };
    }
  }

  if (args.update && typeof args.update === "object" && !Array.isArray(args.update)) {
    for (const [id, rawPatch] of Object.entries(args.update as Record<string, unknown>)) {
      if (!validIds.has(id)) {
        notUpdated[id] = { type: "notFound", description: "Mailbox not found." };
        continue;
      }
      const patch =
        rawPatch && typeof rawPatch === "object" && !Array.isArray(rawPatch)
          ? (rawPatch as Record<string, unknown>)
          : {};
      const keys = Object.keys(patch);
      if (
        keys.length === 0 ||
        (keys.length === 1 && keys[0] === "isSubscribed" && patch.isSubscribed === true)
      ) {
        updated[id] = null;
      } else {
        notUpdated[id] = {
          type: "forbidden",
          description: "System mailboxes cannot be modified on this server.",
        };
      }
    }
  }

  if (Array.isArray(args.destroy)) {
    for (const rawId of args.destroy) {
      if (typeof rawId !== "string") continue;
      notDestroyed[rawId] = validIds.has(rawId)
        ? { type: "forbidden", description: "System mailboxes cannot be deleted on this server." }
        : { type: "notFound", description: "Mailbox not found." };
    }
  }

  return {
    accountId: accountStr,
    oldState: state,
    newState: state,
    created: {},
    notCreated,
    updated,
    notUpdated,
    destroyed: [],
    notDestroyed,
  };
}

function serializeImportedKeywords(raw: unknown): { unread: 0 | 1; json: string } {
  const result: Record<string, boolean> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (val === true) result[key] = true;
    }
  }
  return { unread: result.$seen ? 0 : 1, json: JSON.stringify(result) };
}

function formatAddresses(list: Array<{ name?: string; address?: string }> | undefined): string {
  if (!Array.isArray(list)) return "";
  return list
    .map((item) => {
      const addr = item.address?.trim();
      if (!addr) return "";
      const name = item.name?.trim();
      return name ? `${name} <${addr}>` : addr;
    })
    .filter(Boolean)
    .join(", ");
}

export async function handleEmailImport(
  args: Record<string, unknown>,
  env: Env,
  accountId: number,
  accountStr: string,
  oldState: string,
  mailboxDefs: readonly MailboxDef[],
  getEmailState: () => Promise<string>,
): Promise<Record<string, unknown>> {
  const emailsObj =
    args.emails && typeof args.emails === "object" && !Array.isArray(args.emails)
      ? (args.emails as Record<string, unknown>)
      : {};
  const validBoxes = new Set<MailFolder>(mailboxDefs.map((m) => m.id));
  const db = getDb(env.DB);
  const created: Record<string, Record<string, unknown>> = {};
  const notCreated: Record<string, { type: string; description: string }> = {};

  for (const [cid, rawSpec] of Object.entries(emailsObj)) {
    const spec =
      rawSpec && typeof rawSpec === "object" && !Array.isArray(rawSpec)
        ? (rawSpec as Record<string, unknown>)
        : null;
    if (!spec || typeof spec.blobId !== "string" || !spec.blobId) {
      notCreated[cid] = { type: "invalidProperties", description: "Missing blobId." };
      continue;
    }
    const mailboxIdsObj =
      spec.mailboxIds && typeof spec.mailboxIds === "object" && !Array.isArray(spec.mailboxIds)
        ? (spec.mailboxIds as Record<string, unknown>)
        : {};
    const targetMailbox = Object.entries(mailboxIdsObj).find(
      ([box, enabled]) => enabled === true && validBoxes.has(box as MailFolder),
    )?.[0] as MailFolder | undefined;
    if (!targetMailbox) {
      notCreated[cid] = {
        type: "invalidProperties",
        description: "At least one valid mailboxId is required.",
      };
      continue;
    }

    const [blob] = await db
      .select({ r2Key: jmapBlobs.r2Key, size: jmapBlobs.size })
      .from(jmapBlobs)
      .where(and(eq(jmapBlobs.id, spec.blobId), eq(jmapBlobs.accountId, accountId)))
      .limit(1);
    if (!blob) {
      notCreated[cid] = { type: "blobNotFound", description: "Blob not found." };
      continue;
    }

    const obj = await env.MAIL.get(blob.r2Key);
    if (!obj) {
      notCreated[cid] = { type: "blobNotFound", description: "Blob object missing in storage." };
      continue;
    }

    const bytes = new Uint8Array(await obj.arrayBuffer());
    const parsed = await PostalMime.parse(bytes);
    const id = `jm-${crypto.randomUUID()}`;
    const body = { text: parsed.text ?? "", html: parsed.html ?? "" };
    const files = parsed.attachments.map((att, index) => {
      if (typeof att.content === "string") {
        throw new Error("Expected binary MIME attachment content.");
      }
      return {
        position: index + 1,
        name: (att.filename || `attachment-${index + 1}`).slice(0, 255),
        type: att.mimeType || GENERIC_TYPE,
        size: att.content.byteLength,
        content: att.content,
      };
    });

    const fitsInD1 =
      body.text.length + body.html.length <= MAX_D1_BODY_BYTES &&
      encoder.encode(body.text).byteLength + encoder.encode(body.html).byteLength <=
        MAX_D1_BODY_BYTES;
    const textBody = fitsInD1 ? body.text : null;
    const htmlBody = fitsInD1 ? body.html : null;
    const bodyKey = fitsInD1 ? null : contentKey(id);

    await Promise.all([
      storeAttachments(env, id, files),
      bodyKey ? env.MAIL.put(bodyKey, JSON.stringify(body)) : Promise.resolve(),
    ]);

    const sender = formatAddresses(parsed.from ? [parsed.from] : undefined) || "unknown";
    const toStr = formatAddresses(parsed.to);
    const ccStr = formatAddresses(parsed.cc).slice(0, 998);
    const bccStr = formatAddresses(parsed.bcc).slice(0, 998);
    const alias = (
      (targetMailbox === "drafts" || targetMailbox === "sent"
        ? parsed.from?.address
        : parsed.to?.[0]?.address) ||
      env.ADMIN_EMAIL ||
      ""
    )
      .trim()
      .toLowerCase();

    const msgId = messageIds(parsed.messageId)[0] ?? null;
    const refIds = messageIds(parsed.references).slice(-50);
    const inReplyTo = messageIds(parsed.inReplyTo);
    const threadId = await resolveThreadId(
      env.DB,
      accountId,
      [...new Set([...inReplyTo, ...refIds])],
      msgId ?? id,
    );
    const folder: OriginalFolder =
      targetMailbox === "drafts" || targetMailbox === "sent" ? targetMailbox : "inbox";
    const movedFolder: "archive" | "trash" | null =
      targetMailbox === "archive" || targetMailbox === "trash" ? targetMailbox : null;
    const date =
      typeof spec.receivedAt === "string" && spec.receivedAt
        ? spec.receivedAt
        : parsed.date || new Date().toISOString();
    const { unread, json: keywordsJson } = serializeImportedKeywords(spec.keywords);
    const preview = previewOf(body);

    const stmts = [
      env.DB.prepare(`
        INSERT INTO mail_messages (
          id, account_id, folder, alias, sender, recipients, cc, bcc, subject, preview, date, unread,
          raw_key, internet_message_id, internet_references, thread_id, keywords, size,
          text_body, html_body, body_key, moved_folder
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id,
        accountId,
        folder,
        alias,
        sender,
        toStr,
        ccStr,
        bccStr,
        (parsed.subject ?? "").slice(0, 998),
        preview,
        date,
        unread,
        blob.r2Key,
        msgId,
        refIds.join(" ") || null,
        threadId,
        keywordsJson,
        bytes.byteLength,
        textBody,
        htmlBody,
        bodyKey,
        movedFolder,
      ),
      ...attachmentStatements(env.DB, id, files),
      ...jmapChangeStatements(env.DB, accountId, [
        { entity: "Email", objectId: id, changeType: "created" },
      ]),
    ];
    await env.DB.batch(stmts);

    created[cid] = {
      id,
      blobId: spec.blobId,
      threadId,
      size: bytes.byteLength,
    };
  }

  return {
    accountId: accountStr,
    oldState,
    newState: await getEmailState(),
    created,
    notCreated,
  };
}
