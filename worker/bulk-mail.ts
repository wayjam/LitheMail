export type HeaderEntry = { key: string; value: string };
export type MailHeadersInput =
  | readonly HeaderEntry[]
  | Record<string, string | undefined | null>
  | undefined
  | null;

export interface BulkMailResult {
  bulk: boolean;
  reasons: string[];
}

const BULK_PRECEDENCE = /^(bulk|list|junk)$/;
const CAMPAIGN_HEADERS = ["x-campaign", "x-campaign-id", "x-campaignid"] as const;

function getHeader(headers: MailHeadersInput, name: string): string {
  if (!headers) return "";
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (entry.key.toLowerCase() === name) {
        return typeof entry.value === "string" ? entry.value.trim() : "";
      }
    }
    return "";
  }
  const map = headers as Record<string, string | undefined | null>;
  for (const key of Object.keys(map)) {
    if (key.toLowerCase() === name) {
      const value = map[key];
      return typeof value === "string" ? value.trim() : "";
    }
  }
  return "";
}

/**
 * Pure-header detector for newsletters, promotions, and mailing-list mail.
 *
 * Signals:
 * - `List-Unsubscribe` (RFC 2369)
 * - `List-Id` (RFC 2919)
 * - `Precedence: bulk | list | junk` (RFC 2076)
 * - `X-Campaign` / `X-Campaign-ID` / `X-CampaignID`
 *
 * `Feedback-ID` and generic ESP trace headers (`X-SES-Outgoing`, `X-SG-EID`, etc.)
 * are intentionally excluded as standalone triggers so transactional receipts and
 * verification codes are not misclassified as bulk mail.
 */
export function isBulkMail(headers: MailHeadersInput): BulkMailResult {
  const reasons: string[] = [];
  if (getHeader(headers, "list-unsubscribe")) reasons.push("list-unsubscribe");
  if (getHeader(headers, "list-id")) reasons.push("list-id");

  const precedence = getHeader(headers, "precedence").toLowerCase();
  if (BULK_PRECEDENCE.test(precedence)) reasons.push(`precedence:${precedence}`);

  for (const name of CAMPAIGN_HEADERS) {
    if (getHeader(headers, name)) reasons.push(name);
  }

  const bulk = reasons.length > 0;
  if (bulk && getHeader(headers, "feedback-id")) reasons.push("feedback-id");
  return { bulk, reasons };
}
