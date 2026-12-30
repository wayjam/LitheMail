import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { buildDraftAttachmentPayload, mapJmapAttachments } from "./draft-attachments";
import { withBasePath } from "./format";
import type {
  AccountSummary,
  AddressItem,
  AddressesResponse,
  AdminStatusResponse,
  AliasKind,
  AppTokenItem,
  CfDomainStatus,
  DeliveryStatus,
  Folder,
  LoginResponse,
  MailAttachment,
  MailDetail,
  MailListResponse,
  MailMove,
  MailRule,
  MailSummary,
  NotificationDeliveriesResponse,
  NotificationKind,
  NotificationUpdatePayload,
  NotificationsResponse,
  PasskeyItem,
  RuleAction,
  RuleMatchField,
  RuleMatchOperator,
  SessionResponse,
  VerifyResponse,
} from "./types";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;
let cachedJmapAccountId: string | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof data.error === "string"
    ) {
      return data.error;
    }
  } catch {
    // Fall through to status text when response body is not JSON.
  }
  return response.statusText || `Request failed (${response.status})`;
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  options: { notifyUnauthorized?: boolean } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (
    init.body &&
    !(init.body instanceof FormData) &&
    !(init.body instanceof Blob) &&
    !(init.body instanceof ArrayBuffer) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(withBasePath(path), {
      credentials: "same-origin",
      ...init,
      headers,
    });
  } catch {
    throw new ApiError(0, "Network error. Check your connection and try again.");
  }

  if (!response.ok) {
    const message = await parseErrorMessage(response);
    if (response.status === 401 && options.notifyUnauthorized !== false) {
      cachedJmapAccountId = null;
      unauthorizedHandler?.();
    }
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

async function ensureJmapAccountId(): Promise<string> {
  if (cachedJmapAccountId) return cachedJmapAccountId;
  const session = await requestJson<{
    primaryAccounts?: Record<string, string>;
    accounts?: Record<string, unknown>;
  }>("/jmap/session", { method: "GET" });
  const accountId =
    session.primaryAccounts?.["urn:ietf:params:jmap:mail"] ??
    Object.keys(session.accounts ?? {})[0] ??
    "1";
  cachedJmapAccountId = accountId;
  return accountId;
}

interface JmapResponsePayload {
  methodResponses: Array<[string, Record<string, unknown>, string]>;
  sessionState: string;
}

async function jmapCall(
  methodCalls: Array<[string, Record<string, unknown>, string]>,
  headers: Record<string, string> = {},
): Promise<JmapResponsePayload> {
  const payload = await requestJson<JmapResponsePayload>("/jmap/api", {
    method: "POST",
    headers,
    body: JSON.stringify({
      using: [
        "urn:ietf:params:jmap:core",
        "urn:ietf:params:jmap:mail",
        "urn:ietf:params:jmap:submission",
      ],
      methodCalls,
    }),
  });
  for (const [name, args] of payload.methodResponses) {
    if (name === "error") {
      const desc = typeof args.description === "string" ? args.description : "JMAP request failed.";
      const type = typeof args.type === "string" ? args.type : "";
      const status = type === "notFound" ? 404 : type === "tooLarge" ? 413 : 400;
      throw new ApiError(status, desc);
    }
  }
  return payload;
}

export async function getSession(): Promise<SessionResponse> {
  const session = await requestJson<SessionResponse>(
    "/api/auth/session",
    { method: "GET" },
    { notifyUnauthorized: false },
  );
  if (session.authenticated && session.accountId) {
    cachedJmapAccountId = session.accountId;
  } else if (!session.authenticated) {
    cachedJmapAccountId = null;
  }
  return session;
}

export function getAccounts() {
  return requestJson<{ accounts: AccountSummary[] }>("/api/auth/accounts");
}

export function createInvitation(email: string) {
  return requestJson<{ token: string }>("/api/auth/invitations", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function setAccountDisabled(id: number, disabled: boolean) {
  return requestJson(`/api/auth/accounts/${id}`, {
    method: "PUT",
    body: JSON.stringify({ disabled }),
  });
}

export function postLogin(payload: {
  email: string;
  password?: string;
  setupToken?: string;
}): Promise<LoginResponse> {
  return requestJson<LoginResponse>(
    "/api/auth/login",
    { method: "POST", body: JSON.stringify(payload) },
    { notifyUnauthorized: false },
  );
}

export function postVerify(payload: {
  code: string;
  newPassword?: string;
}): Promise<VerifyResponse> {
  cachedJmapAccountId = null;
  return requestJson<VerifyResponse>(
    "/api/auth/verify",
    { method: "POST", body: JSON.stringify(payload) },
    { notifyUnauthorized: false },
  );
}

export function postLogout(): Promise<void> {
  cachedJmapAccountId = null;
  return requestJson<void>("/api/auth/logout", { method: "POST" }, { notifyUnauthorized: false });
}

export function getPasskeys(): Promise<{ passkeys: PasskeyItem[] }> {
  return requestJson<{ passkeys: PasskeyItem[] }>("/api/auth/passkeys", { method: "GET" });
}

export function deletePasskey(id: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function postPasskeyRegisterOptions(): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return requestJson<PublicKeyCredentialCreationOptionsJSON>("/api/auth/passkey/register/options", {
    method: "POST",
  });
}

export function postPasskeyRegisterVerify(payload: {
  response: unknown;
  label?: string;
}): Promise<{ ok: boolean; passkey: PasskeyItem }> {
  return requestJson<{ ok: boolean; passkey: PasskeyItem }>("/api/auth/passkey/register/verify", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function postPasskeyLoginOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return requestJson<PublicKeyCredentialRequestOptionsJSON>(
    "/api/auth/passkey/login/options",
    { method: "POST" },
    { notifyUnauthorized: false },
  );
}

export function postPasskeyLoginVerify(response: unknown): Promise<{ ok: boolean }> {
  cachedJmapAccountId = null;
  return requestJson<{ ok: boolean }>(
    "/api/auth/passkey/login/verify",
    { method: "POST", body: JSON.stringify({ response }) },
    { notifyUnauthorized: false },
  );
}

export function getAppTokens(): Promise<{ tokens: AppTokenItem[] }> {
  return requestJson<{ tokens: AppTokenItem[] }>("/api/auth/app-tokens", { method: "GET" });
}

export function createAppToken(name: string): Promise<{ token: string; item: AppTokenItem }> {
  return requestJson<{ token: string; item: AppTokenItem }>("/api/auth/app-tokens", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function deleteAppToken(id: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/api/auth/app-tokens/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getAddresses(): Promise<AddressesResponse> {
  return requestJson<AddressesResponse>("/api/addresses", { method: "GET" });
}

export function createAddress(
  local: string,
  domain?: string,
  options?: { kind?: AliasKind; note?: string; ttlMinutes?: number | null; autoPurge?: boolean },
): Promise<AddressItem> {
  return requestJson<AddressItem>("/api/addresses", {
    method: "POST",
    body: JSON.stringify({
      local,
      domain,
      ...(options?.kind ? { kind: options.kind } : {}),
      ...(options?.note ? { note: options.note } : {}),
      ...(options?.ttlMinutes !== undefined ? { ttlMinutes: options.ttlMinutes } : {}),
      ...(options?.autoPurge !== undefined ? { autoPurge: options.autoPurge } : {}),
    }),
  });
}

export function setCatchAllEnabled(enabled: boolean): Promise<{ catchAllEnabled: boolean }> {
  return requestJson<{ catchAllEnabled: boolean }>("/api/addresses/catch-all", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

export function setTempPurgePolicy(payload: {
  tempAutoPurge?: boolean;
  tempPurgeGraceSeconds?: number;
}): Promise<{ tempAutoPurge: boolean; tempPurgeGraceSeconds: number }> {
  return requestJson<{ tempAutoPurge: boolean; tempPurgeGraceSeconds: number }>(
    "/api/addresses/temp-policy",
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function updateAddressMeta(
  address: string,
  patch: { note?: string | null; ttlMinutes?: number | null; autoPurge?: boolean },
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/api/addresses/meta", {
    method: "PUT",
    body: JSON.stringify({ address, ...patch }),
  });
}

export function setDefaultAddress(address: string): Promise<void> {
  return requestJson<void>("/api/addresses/default", {
    method: "PUT",
    body: JSON.stringify({ address }),
  });
}

export function setAddressEnabled(address: string, enabled: boolean) {
  return requestJson("/api/addresses/state", {
    method: "PUT",
    body: JSON.stringify({ address, enabled }),
  });
}

export function getCfStatus(): Promise<{
  configured: boolean;
  domains: CfDomainStatus[] | string[];
}> {
  return requestJson("/api/addresses/cf-status", { method: "GET" });
}

export function syncCfDomain(domain: string): Promise<{ ok: boolean; domain: string }> {
  return requestJson("/api/addresses/cf-sync", {
    method: "POST",
    body: JSON.stringify({ domain }),
  });
}

export function getRules(): Promise<{ rules: MailRule[] }> {
  return requestJson<{ rules: MailRule[] }>("/api/rules", { method: "GET" });
}

export function createRule(payload: {
  name: string;
  matchField: RuleMatchField;
  matchOperator: RuleMatchOperator;
  matchValue: string;
  action: RuleAction;
  webhookUrl?: string;
  webhookSecret?: string;
  webhookIncludeBody?: boolean;
}): Promise<{ rule: MailRule }> {
  return requestJson<{ rule: MailRule }>("/api/rules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateRule(
  id: string,
  patch: Partial<Omit<MailRule, "id">> & { webhookSecret?: string },
): Promise<{ rule: MailRule }> {
  return requestJson<{ rule: MailRule }>(`/api/rules/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export function testRuleWebhook(id: string): Promise<{ ok: boolean; status?: number }> {
  return requestJson<{ ok: boolean; status?: number }>(
    `/api/rules/${encodeURIComponent(id)}/test`,
    {
      method: "POST",
    },
  );
}

export function deleteRule(id: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/api/rules/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function importEmlFiles(
  files: readonly File[],
  folder: "inbox" | "archive" = "inbox",
): Promise<{ ok: boolean; imported: number }> {
  const formData = new FormData();
  formData.set("folder", folder);
  for (const file of files) {
    formData.append("files", file, file.name);
  }
  return requestJson<{ ok: boolean; imported: number }>("/api/import/eml", {
    method: "POST",
    body: formData,
  });
}

function formatJmapAddresses(list: unknown): string {
  if (!Array.isArray(list)) return "";
  return list
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const { name, email } = item as { name?: string | null; email?: string };
      if (!email) return "";
      return name ? `${name} <${email}>` : email;
    })
    .filter(Boolean)
    .join(", ");
}

function mapJmapEmailToSummary(email: Record<string, unknown>): MailSummary {
  const mailboxIds = (email.mailboxIds as Record<string, boolean>) ?? {};
  const folder = (Object.keys(mailboxIds).find((k) => mailboxIds[k]) ?? "inbox") as Folder;
  const keywords = (email.keywords as Record<string, boolean>) ?? {};
  const originalFolder =
    (email.xOriginalFolder as "inbox" | "sent" | "drafts") ??
    (folder === "sent" ? "sent" : folder === "drafts" ? "drafts" : "inbox");
  const threadCount =
    typeof email.xThreadCount === "number" && email.xThreadCount > 0
      ? email.xThreadCount
      : undefined;
  const deliveryStatus =
    typeof email.xDeliveryStatus === "string" && email.xDeliveryStatus
      ? (email.xDeliveryStatus as DeliveryStatus)
      : null;
  const deliveryDetail =
    typeof email.xDeliveryDetail === "string" && email.xDeliveryDetail
      ? email.xDeliveryDetail
      : null;
  return {
    id: String(email.id ?? ""),
    threadId: typeof email.threadId === "string" && email.threadId ? email.threadId : undefined,
    threadCount,
    deliveryStatus,
    deliveryDetail,
    alias: typeof email.xAlias === "string" && email.xAlias ? email.xAlias : undefined,
    from: formatJmapAddresses(email.from),
    to: formatJmapAddresses(email.to),
    cc: formatJmapAddresses(email.cc) || undefined,
    bcc: formatJmapAddresses(email.bcc) || undefined,
    subject: String(email.subject ?? ""),
    preview: String(email.preview ?? ""),
    date: String(email.receivedAt ?? ""),
    unread: !keywords.$seen,
    folder,
    originalFolder,
  };
}

function mapJmapEmailToDetail(email: Record<string, unknown>): MailDetail {
  const summary = mapJmapEmailToSummary(email);
  const bodyValues = (email.bodyValues as Record<string, { value?: string }>) ?? {};
  const textPartId =
    Array.isArray(email.textBody) && email.textBody[0]
      ? (email.textBody[0] as { partId?: string }).partId
      : undefined;
  const htmlPartId =
    Array.isArray(email.htmlBody) && email.htmlBody[0]
      ? (email.htmlBody[0] as { partId?: string }).partId
      : undefined;

  const attachments = mapJmapAttachments(email.attachments);

  return {
    ...summary,
    text: textPartId && bodyValues[textPartId] ? String(bodyValues[textPartId].value ?? "") : "",
    html: htmlPartId && bodyValues[htmlPartId] ? String(bodyValues[htmlPartId].value ?? "") : "",
    attachments,
    hasRaw: email.xHasRaw === true,
    listUnsubscribe: typeof email.xListUnsubscribe === "string" ? email.xListUnsubscribe : null,
  };
}

export async function getMailList(params: {
  folder: Folder;
  address?: string;
  query?: string;
  unreadOnly?: boolean;
  collapseThreads?: boolean;
  before?: string | null;
}): Promise<MailListResponse> {
  const accountId = await ensureJmapAccountId();
  const filter: Record<string, unknown> = {
    inMailbox: params.folder,
  };
  if (params.address) filter.alias = params.address;
  if (params.query) filter.text = params.query;
  if (params.unreadOnly) filter.notKeyword = "$seen";

  const res = await jmapCall([
    ["Mailbox/get", { accountId, ids: ["inbox"] }, "mb"],
    [
      "Email/query",
      {
        accountId,
        filter,
        sort: [{ property: "receivedAt", isAscending: false }],
        limit: 30,
        calculateTotal: true,
        ...(params.collapseThreads ? { collapseThreads: true } : {}),
        ...(params.before ? { xBeforeCursor: params.before } : {}),
      },
      "q",
    ],
    [
      "Email/get",
      {
        accountId,
        "#ids": { resultOf: "q", name: "Email/query", path: "/ids" },
        properties: [
          "id",
          "threadId",
          "xThreadCount",
          "xDeliveryStatus",
          "xDeliveryDetail",
          "mailboxIds",
          "keywords",
          "from",
          "to",
          "cc",
          "bcc",
          "subject",
          "preview",
          "receivedAt",
          "xOriginalFolder",
          "xAlias",
        ],
      },
      "g",
    ],
  ]);

  const mbRes = res.methodResponses.find(([, , id]) => id === "mb")?.[1] ?? {};
  const qRes = res.methodResponses.find(([, , id]) => id === "q")?.[1] ?? {};
  const gRes = res.methodResponses.find(([, , id]) => id === "g")?.[1] ?? {};

  const inboxBox = Array.isArray(mbRes.list)
    ? (mbRes.list[0] as Record<string, unknown> | undefined)
    : undefined;
  const inboxUnread = typeof inboxBox?.unreadEmails === "number" ? inboxBox.unreadEmails : 0;
  const unreadByAlias = (inboxBox?.xUnreadByAlias as Record<string, number>) ?? {};

  const emails = Array.isArray(gRes.list) ? (gRes.list as Array<Record<string, unknown>>) : [];
  return {
    messages: emails.map(mapJmapEmailToSummary),
    next: typeof qRes.xNextCursor === "string" ? qRes.xNextCursor : null,
    counts: {
      total: typeof qRes.total === "number" ? qRes.total : emails.length,
      unread: typeof qRes.xUnreadCount === "number" ? qRes.xUnreadCount : 0,
    },
    inboxUnread,
    unreadByAlias,
  };
}

export async function getMailDetail(id: string): Promise<MailDetail> {
  const accountId = await ensureJmapAccountId();
  const res = await jmapCall([
    [
      "Email/get",
      {
        accountId,
        ids: [id],
        fetchTextBodyValues: true,
        fetchHTMLBodyValues: true,
      },
      "d",
    ],
  ]);

  const dRes = res.methodResponses[0]?.[1] ?? {};
  const notFound = Array.isArray(dRes.notFound) ? (dRes.notFound as string[]) : [];
  const list = Array.isArray(dRes.list) ? (dRes.list as Array<Record<string, unknown>>) : [];
  if (notFound.includes(id) || list.length === 0) {
    throw new ApiError(404, "Message not found.");
  }

  return mapJmapEmailToDetail(list[0]);
}

export async function getThreadMessages(threadId: string): Promise<MailDetail[]> {
  if (!threadId) return [];
  const accountId = await ensureJmapAccountId();
  const res = await jmapCall([
    ["Thread/get", { accountId, ids: [threadId] }, "t"],
    [
      "Email/get",
      {
        accountId,
        "#ids": { resultOf: "t", name: "Thread/get", path: "/list/*/emailIds" },
        fetchTextBodyValues: true,
        fetchHTMLBodyValues: true,
      },
      "e",
    ],
  ]);

  const eRes = res.methodResponses.find(([, , cid]) => cid === "e")?.[1] ?? {};
  const list = Array.isArray(eRes.list) ? (eRes.list as Array<Record<string, unknown>>) : [];
  return list
    .map(mapJmapEmailToDetail)
    .filter((item) => item.folder !== "trash")
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function markMailRead(id: string): Promise<void> {
  const accountId = await ensureJmapAccountId();
  await jmapCall([["Email/set", { accountId, update: { [id]: { "keywords/$seen": true } } }, "u"]]);
}

export async function markMailUnread(id: string): Promise<void> {
  const accountId = await ensureJmapAccountId();
  await jmapCall([["Email/set", { accountId, update: { [id]: { "keywords/$seen": null } } }, "u"]]);
}

export async function batchMarkRead(ids: readonly string[], read: boolean): Promise<void> {
  if (!ids.length) return;
  const accountId = await ensureJmapAccountId();
  const update = Object.fromEntries(
    ids.map((id) => [id, { "keywords/$seen": read ? true : null }]),
  );
  await jmapCall([["Email/set", { accountId, update }, "bu"]]);
}

export async function moveMail(id: string, folder: MailMove): Promise<{ folder: Folder }> {
  const accountId = await ensureJmapAccountId();
  const res = await jmapCall([
    ["Email/set", { accountId, update: { [id]: { mailboxIds: { [folder]: true } } } }, "m"],
    ["Email/get", { accountId, ids: [id], properties: ["id", "mailboxIds"] }, "g"],
  ]);

  const mRes = res.methodResponses.find(([, , cid]) => cid === "m")?.[1] ?? {};
  const notUpdated = mRes.notUpdated as Record<string, { description?: string }> | undefined;
  if (notUpdated?.[id]) {
    throw new ApiError(404, notUpdated[id].description || "Message not found.");
  }

  const gRes = res.methodResponses.find(([, , cid]) => cid === "g")?.[1] ?? {};
  const list = Array.isArray(gRes.list) ? (gRes.list as Array<Record<string, unknown>>) : [];
  const mailboxIds = (list[0]?.mailboxIds as Record<string, boolean>) ?? {};
  const resultFolder = (Object.keys(mailboxIds).find((k) => mailboxIds[k]) ?? "inbox") as Folder;
  return { folder: resultFolder };
}

export async function batchMoveMail(ids: readonly string[], folder: MailMove): Promise<void> {
  if (!ids.length) return;
  const accountId = await ensureJmapAccountId();
  const update = Object.fromEntries(ids.map((id) => [id, { mailboxIds: { [folder]: true } }]));
  await jmapCall([["Email/set", { accountId, update }, "bm"]]);
}

export async function destroyEmails(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const accountId = await ensureJmapAccountId();
  await jmapCall([["Email/set", { accountId, destroy: [...ids] }, "d"]]);
}

export function attachmentUrl(mailId: string, attachmentId: string): string {
  const accountId = cachedJmapAccountId ?? "1";
  return withBasePath(
    `/jmap/download/${encodeURIComponent(accountId)}/${encodeURIComponent(`att:${mailId}:${attachmentId}`)}/file`,
  );
}

export function rawMailUrl(mailId: string): string {
  const accountId = cachedJmapAccountId ?? "1";
  return withBasePath(
    `/jmap/download/${encodeURIComponent(accountId)}/${encodeURIComponent(`raw:${mailId}`)}/message.eml`,
  );
}

function parseEmailObjects(raw: string | undefined): Array<{ email: string }> {
  if (!raw) return [];
  return raw
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map((email) => ({ email }));
}

async function uploadJmapFiles(accountId: string, files: readonly File[]) {
  return Promise.all(
    files.map(async (file) => {
      const uploaded = await requestJson<{ blobId: string; type: string; size: number }>(
        `/jmap/upload/${encodeURIComponent(accountId)}`,
        {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        },
      );
      return {
        blobId: uploaded.blobId,
        name: file.name,
        type: file.type || uploaded.type,
        size: file.size,
      };
    }),
  );
}

export async function saveDraft(params: {
  id?: string;
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  replyToId?: string;
  files?: readonly File[];
  keptAttachments?: readonly MailAttachment[];
}): Promise<{ id: string; attachments: MailAttachment[] }> {
  const accountId = await ensureJmapAccountId();
  const uploaded = params.files?.length ? await uploadJmapFiles(accountId, params.files) : [];
  const attachments = buildDraftAttachmentPayload(params.id, params.keptAttachments, uploaded);
  const fields = {
    from: [{ email: params.from }],
    to: parseEmailObjects(params.to),
    cc: parseEmailObjects(params.cc),
    bcc: parseEmailObjects(params.bcc),
    subject: params.subject,
    bodyValues: { "1": { value: params.text } },
    ...(attachments !== undefined ? { attachments } : {}),
  };

  if (params.id) {
    const res = await jmapCall([
      ["Email/set", { accountId, update: { [params.id]: fields } }, "d"],
      ["Email/get", { accountId, ids: [params.id], properties: ["id", "attachments"] }, "g"],
    ]);
    const dRes = res.methodResponses.find(([, , cid]) => cid === "d")?.[1] ?? {};
    const notUpdated = dRes.notUpdated as Record<string, { description?: string }> | undefined;
    if (notUpdated?.[params.id]) {
      throw new ApiError(400, notUpdated[params.id].description || "Could not save draft.");
    }
    const gList =
      (res.methodResponses.find(([, , cid]) => cid === "g")?.[1]?.list as Array<
        Record<string, unknown>
      >) ?? [];
    return { id: params.id, attachments: mapJmapAttachments(gList[0]?.attachments) };
  }

  const res = await jmapCall([
    [
      "Email/set",
      {
        accountId,
        create: {
          draft: {
            ...fields,
            mailboxIds: { drafts: true },
            keywords: { $seen: true, $draft: true },
            textBody: [{ partId: "1", type: "text/plain" }],
            ...(params.replyToId ? { xReplyToId: params.replyToId } : {}),
          },
        },
      },
      "d",
    ],
    [
      "Email/get",
      {
        accountId,
        "#ids": { resultOf: "d", name: "Email/set", path: "/created/draft/id" },
        properties: ["id", "attachments"],
      },
      "g",
    ],
  ]);
  const dRes = res.methodResponses.find(([, , cid]) => cid === "d")?.[1] ?? {};
  const created = (dRes.created as Record<string, { id?: string }>)?.draft;
  if (!created?.id) throw new ApiError(400, "Could not save draft.");
  const gList =
    (res.methodResponses.find(([, , cid]) => cid === "g")?.[1]?.list as Array<
      Record<string, unknown>
    >) ?? [];
  return { id: created.id, attachments: mapJmapAttachments(gList[0]?.attachments) };
}

export async function sendMail(params: {
  draftId?: string;
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  files: readonly File[];
  keptAttachments?: readonly MailAttachment[];
  replyToId?: string;
  idempotencyKey: string;
}): Promise<{ id?: string }> {
  const accountId = await ensureJmapAccountId();
  const uploaded = params.files.length ? await uploadJmapFiles(accountId, params.files) : [];
  const attachments = buildDraftAttachmentPayload(params.draftId, params.keptAttachments, uploaded);
  const fields = {
    from: [{ email: params.from }],
    to: parseEmailObjects(params.to),
    cc: parseEmailObjects(params.cc),
    bcc: parseEmailObjects(params.bcc),
    subject: params.subject,
    bodyValues: { "1": { value: params.text } },
    ...(attachments !== undefined ? { attachments } : {}),
  };
  const submitCall = (emailId: string): [string, Record<string, unknown>, string] => [
    "EmailSubmission/set",
    {
      accountId,
      create: { send: { identityId: params.from, emailId } },
      onSuccessUpdateEmail: {
        "#send": { "mailboxIds/sent": true, "keywords/$draft": null, "keywords/$seen": true },
      },
    },
    "s",
  ];
  const methodCalls: Array<[string, Record<string, unknown>, string]> = params.draftId
    ? [
        ["Email/set", { accountId, update: { [params.draftId]: fields } }, "e"],
        submitCall(params.draftId),
      ]
    : [
        [
          "Email/set",
          {
            accountId,
            create: {
              draft: {
                ...fields,
                keywords: { $seen: true, $draft: true },
                textBody: [{ partId: "1", type: "text/plain" }],
                ...(params.replyToId ? { xReplyToId: params.replyToId } : {}),
              },
            },
          },
          "e",
        ],
        submitCall("#draft"),
      ];

  const res = await jmapCall(methodCalls, { "Idempotency-Key": params.idempotencyKey });

  const eRes = res.methodResponses.find(([, , cid]) => cid === "e")?.[1] ?? {};
  const notCreatedEmail = eRes.notCreated as Record<string, { description?: string }> | undefined;
  if (notCreatedEmail?.draft) {
    throw new ApiError(400, notCreatedEmail.draft.description || "Could not create email.");
  }

  const sRes = res.methodResponses.find(([, , cid]) => cid === "s")?.[1] ?? {};
  const notCreatedSub = sRes.notCreated as Record<string, { description?: string }> | undefined;
  if (notCreatedSub?.send) {
    throw new ApiError(400, notCreatedSub.send.description || "Could not send email.");
  }

  const createdSub = (sRes.created as Record<string, { id?: string }>)?.send;
  return { id: createdSub?.id };
}

function notificationPath(path: string, address: string): string {
  return `/api/notifications${path}${address ? `?${new URLSearchParams({ address })}` : ""}`;
}

export function getNotifications(address: string): Promise<NotificationsResponse> {
  return requestJson<NotificationsResponse>(notificationPath("", address), { method: "GET" });
}

export function updateNotificationChannel(
  kind: NotificationKind,
  payload: NotificationUpdatePayload,
  address: string,
): Promise<void> {
  return requestJson<void>(notificationPath(`/${kind}`, address), {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function testNotificationChannel(
  kind: NotificationKind,
  address: string,
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(notificationPath(`/${kind}/test`, address), {
    method: "POST",
  });
}

export function getNotificationDeliveries(limit = 20): Promise<NotificationDeliveriesResponse> {
  return requestJson<NotificationDeliveriesResponse>(
    `/api/notifications/deliveries?limit=${encodeURIComponent(String(limit))}`,
    { method: "GET" },
  );
}

export function getAdminStatus(): Promise<AdminStatusResponse> {
  return requestJson<AdminStatusResponse>("/api/admin/status", { method: "GET" });
}
