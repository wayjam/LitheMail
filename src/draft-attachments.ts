import type { MailAttachment } from "./types";

export interface JmapAttachmentInput {
  blobId: string;
  name: string;
  type: string;
  size: number;
}

export function buildDraftAttachmentPayload(
  draftId: string | undefined,
  keptAttachments: readonly MailAttachment[] | undefined,
  uploaded: readonly JmapAttachmentInput[],
): JmapAttachmentInput[] | undefined {
  if (keptAttachments === undefined && uploaded.length === 0) return undefined;
  const kept: JmapAttachmentInput[] =
    draftId && keptAttachments
      ? keptAttachments.map((att) => ({
          blobId: `att:${draftId}:${att.id}`,
          name: att.name,
          type: att.type,
          size: att.size,
        }))
      : [];
  return [...kept, ...uploaded];
}

export function mapJmapAttachments(raw: unknown): MailAttachment[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>).map((att) => {
    const blobId = String(att.blobId ?? "");
    const pos = blobId.startsWith("att:") ? (blobId.split(":")[2] ?? "") : String(att.partId ?? "");
    return {
      id: pos,
      name: String(att.name ?? "attachment"),
      size: typeof att.size === "number" ? att.size : 0,
      type: String(att.type ?? "application/octet-stream"),
    };
  });
}
