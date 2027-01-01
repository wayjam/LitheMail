import type { Env } from "./env";
import {
  type Attachment,
  MAX_SEND_FILES_SIZE,
  type Upload,
  attachmentInfo,
  attachmentStatements,
  contentKey,
  storeAttachments,
} from "./mail";

export class DraftAttachmentError extends Error {
  readonly type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

export async function resolveCreateAttachments(
  env: Env,
  accountId: number,
  rawAttachments: unknown,
): Promise<Upload[]> {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) return [];
  const uploads: Upload[] = [];
  let totalBytes = 0;
  let pos = 1;
  for (const att of rawAttachments) {
    if (!att || typeof att !== "object") continue;
    const a = att as Record<string, unknown>;
    const blobId = typeof a.blobId === "string" ? a.blobId : "";
    const blob = await env.DB.prepare(
      "SELECT r2_key, type, size FROM jmap_blobs WHERE id = ? AND account_id = ?",
    )
      .bind(blobId, accountId)
      .first<{ r2_key: string; type: string; size: number }>();
    if (!blob) throw new DraftAttachmentError("blobNotFound", `Blob ${blobId} not found.`);
    totalBytes += blob.size;
    if (totalBytes > MAX_SEND_FILES_SIZE || pos > 100) {
      throw new DraftAttachmentError("tooLarge", "Attach up to 100 files totaling at most 20 MiB.");
    }
    const r2Obj = await env.MAIL.get(blob.r2_key);
    if (!r2Obj)
      throw new DraftAttachmentError("blobNotFound", `Blob ${blobId} missing from storage.`);
    const content = await r2Obj.arrayBuffer();
    uploads.push({
      ...attachmentInfo(
        pos,
        typeof a.name === "string" ? a.name : `attachment-${pos}`,
        typeof a.type === "string" ? a.type : blob.type,
        content.byteLength,
      ),
      content,
    });
    pos += 1;
  }
  return uploads;
}

export async function syncDraftAttachments(
  env: Env,
  accountId: number,
  messageId: string,
  rawAttachments: unknown[],
): Promise<{ attachments: Attachment[]; totalBytes: number }> {
  const existingRows = await env.DB.prepare(
    "SELECT position, name, size, type FROM mail_attachments WHERE message_id = ? ORDER BY position ASC",
  )
    .bind(messageId)
    .all<Attachment>();
  const existingByPos = new Map(existingRows.results.map((row) => [row.position, row]));

  const uploads: Upload[] = [];
  const consumedBlobs: Array<{ id: string; r2Key: string }> = [];
  let totalBytes = 0;
  let pos = 1;

  for (const att of rawAttachments) {
    if (!att || typeof att !== "object") continue;
    const a = att as Record<string, unknown>;
    const blobId = typeof a.blobId === "string" ? a.blobId : "";
    if (!blobId) continue;

    const legacyPrefix = `att:${messageId}:`;
    const rfcPrefix = `att-${messageId}-`;
    if (blobId.startsWith(rfcPrefix) || blobId.startsWith(legacyPrefix)) {
      const oldPos = Number(
        blobId.startsWith(rfcPrefix)
          ? blobId.slice(rfcPrefix.length)
          : blobId.slice(legacyPrefix.length),
      );
      const meta = existingByPos.get(oldPos);
      if (!meta) throw new DraftAttachmentError("blobNotFound", `Attachment ${blobId} not found.`);
      totalBytes += meta.size;
      if (totalBytes > MAX_SEND_FILES_SIZE || pos > 100) {
        throw new DraftAttachmentError(
          "tooLarge",
          "Attach up to 100 files totaling at most 20 MiB.",
        );
      }
      const r2Obj = await env.MAIL.get(contentKey(messageId, oldPos));
      if (!r2Obj) {
        throw new DraftAttachmentError(
          "blobNotFound",
          `Attachment ${blobId} missing from storage.`,
        );
      }
      const content = await r2Obj.arrayBuffer();
      uploads.push({
        ...attachmentInfo(
          pos,
          typeof a.name === "string" && a.name ? a.name : meta.name,
          typeof a.type === "string" && a.type ? a.type : meta.type,
          content.byteLength,
        ),
        content,
      });
      pos += 1;
      continue;
    }

    const blob = await env.DB.prepare(
      "SELECT r2_key, type, size FROM jmap_blobs WHERE id = ? AND account_id = ?",
    )
      .bind(blobId, accountId)
      .first<{ r2_key: string; type: string; size: number }>();
    if (!blob) throw new DraftAttachmentError("blobNotFound", `Blob ${blobId} not found.`);
    totalBytes += blob.size;
    if (totalBytes > MAX_SEND_FILES_SIZE || pos > 100) {
      throw new DraftAttachmentError("tooLarge", "Attach up to 100 files totaling at most 20 MiB.");
    }
    const r2Obj = await env.MAIL.get(blob.r2_key);
    if (!r2Obj) {
      throw new DraftAttachmentError("blobNotFound", `Blob ${blobId} missing from storage.`);
    }
    const content = await r2Obj.arrayBuffer();
    uploads.push({
      ...attachmentInfo(
        pos,
        typeof a.name === "string" && a.name ? a.name : `attachment-${pos}`,
        typeof a.type === "string" && a.type ? a.type : blob.type,
        content.byteLength,
      ),
      content,
    });
    consumedBlobs.push({ id: blobId, r2Key: blob.r2_key });
    pos += 1;
  }

  if (uploads.length > 0) {
    await storeAttachments(env, messageId, uploads);
  }

  await env.DB.batch([
    env.DB.prepare("DELETE FROM mail_attachments WHERE message_id = ?").bind(messageId),
    ...attachmentStatements(env.DB, messageId, uploads),
    ...consumedBlobs.map((b) =>
      env.DB.prepare("DELETE FROM jmap_blobs WHERE id = ? AND account_id = ?").bind(
        b.id,
        accountId,
      ),
    ),
  ]);

  // Clean up removed trailing attachment positions and consumed staging blobs in R2
  const staleDeletes: Promise<unknown>[] = [];
  for (const row of existingRows.results) {
    if (row.position > uploads.length) {
      staleDeletes.push(env.MAIL.delete(contentKey(messageId, row.position)));
    }
  }
  for (const b of consumedBlobs) {
    staleDeletes.push(env.MAIL.delete(b.r2Key));
  }
  if (staleDeletes.length > 0) {
    await Promise.allSettled(staleDeletes);
  }

  return {
    attachments: uploads.map(({ position, name, size, type }) => ({ position, name, size, type })),
    totalBytes,
  };
}

export async function deleteMessageAttachments(env: Env, messageId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    "SELECT position FROM mail_attachments WHERE message_id = ?",
  )
    .bind(messageId)
    .all<{ position: number }>();
  if (results.length === 0) return;
  await Promise.allSettled(results.map((r) => env.MAIL.delete(contentKey(messageId, r.position))));
}
