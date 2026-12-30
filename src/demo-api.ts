import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type {
  AccountSummary,
  AddressItem,
  AddressesResponse,
  AdminStatusResponse,
  AliasKind,
  AppTokenItem,
  CfDomainStatus,
  Folder,
  LoginResponse,
  MailDetail,
  MailListResponse,
  MailMove,
  MailRule,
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

const DEMO_DOMAIN = "example.com";
const DEMO_EMAIL = `demo@${DEMO_DOMAIN}`;

let authenticated = false;
let unauthorizedHandler: (() => void) | null = null;
let catchAllEnabled = true;
let tempAutoPurge = true;
let tempPurgeGraceSeconds = 86400;
let seq = 100;

const now = Date.now();
const isoAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

const demoAddresses: AddressItem[] = [
  {
    address: `hello@${DEMO_DOMAIN}`,
    isDefault: true,
    enabled: true,
    kind: "permanent",
    createdAt: Math.floor((now - 30 * 86_400_000) / 1000),
  },
  {
    address: `work@${DEMO_DOMAIN}`,
    isDefault: false,
    enabled: true,
    kind: "permanent",
    createdAt: Math.floor((now - 14 * 86_400_000) / 1000),
  },
  {
    address: `shop-k8m2@${DEMO_DOMAIN}`,
    isDefault: false,
    enabled: true,
    kind: "temp",
    note: "Shopping trial",
    expiresAt: Math.floor((now + 24 * 3600_000) / 1000),
    createdAt: Math.floor((now - 2 * 3600_000) / 1000),
    autoPurge: true,
  },
  {
    address: `newsletter-auto@${DEMO_DOMAIN}`,
    isDefault: false,
    enabled: true,
    kind: "auto",
    note: "Catch-all captured",
    createdAt: Math.floor((now - 3 * 86_400_000) / 1000),
  },
];

const attachmentContent = new Map<string, { name: string; type: string; body: string }>([
  [
    "demo-att-1",
    {
      name: "usage-august.csv",
      type: "text/csv",
      body: "date,messages,storage_mb\n2026-12-01,42,18.4\n2026-12-10,71,22.6\n",
    },
  ],
]);

const demoMessages: MailDetail[] = [
  {
    id: "demo-1",
    alias: `shop-k8m2@${DEMO_DOMAIN}`,
    from: "GitHub <notifications@github.com>",
    to: `shop-k8m2@${DEMO_DOMAIN}`,
    subject: "Your GitHub verification code: 482910",
    preview: "Use verification code 482910 to complete your sign-in.",
    date: isoAgo(4),
    unread: true,
    folder: "inbox",
    originalFolder: "inbox",
    text: "Use verification code 482910 to complete your sign-in.\n\nIf you did not request this code, you can ignore this email.",
    html: null,
    attachments: [],
    hasRaw: true,
  },
  {
    id: "demo-2",
    alias: `hello@${DEMO_DOMAIN}`,
    from: "LitheMail Team <team@lithemail.dev>",
    to: `hello@${DEMO_DOMAIN}`,
    subject: "Welcome to LitheMail Demo",
    preview: "Sandboxed HTML, instant OTP extraction, temp aliases, and JMAP/MCP in one place.",
    date: isoAgo(28),
    unread: true,
    folder: "inbox",
    originalFolder: "inbox",
    text: "Welcome to the LitheMail interactive demo!\n\nTry clicking the OTP pill in the list, switching to HTML view to test the sandboxed iframe, or creating a 1-click Temp alias in the sidebar.",
    html: '<h2>Welcome to LitheMail</h2><p>This HTML view runs inside a <strong>zero-script sandboxed iframe</strong> with external tracking blocked.</p><p><a href="https://github.com">External links</a> open safely in a new tab.</p>',
    attachments: [],
    hasRaw: true,
  },
  {
    id: "demo-3",
    alias: `newsletter-auto@${DEMO_DOMAIN}`,
    from: "Barista Weekly <news@barista.example>",
    to: `newsletter-auto@${DEMO_DOMAIN}`,
    subject: "Your weekly coffee digest",
    preview: "This week: three single-origin beans worth trying and a brew ratio guide.",
    date: isoAgo(190),
    unread: true,
    folder: "inbox",
    originalFolder: "inbox",
    text: "This week: three single-origin beans worth trying and a new brew ratio calculator.",
    html: null,
    attachments: [],
    hasRaw: true,
    listUnsubscribe: "https://barista.example/unsubscribe?id=demo",
  },
  {
    id: "demo-4",
    alias: `work@${DEMO_DOMAIN}`,
    from: "Analytics Reports <reports@foolabs.dev>",
    to: `work@${DEMO_DOMAIN}`,
    subject: "Monthly usage report",
    preview: "Your monthly usage report is attached as CSV.",
    date: isoAgo(60 * 18),
    unread: false,
    folder: "inbox",
    originalFolder: "inbox",
    text: "Your monthly usage report is attached as CSV.",
    html: null,
    attachments: [{ id: "demo-att-1", name: "usage-august.csv", size: 68, type: "text/csv" }],
    hasRaw: true,
  },
  {
    id: "demo-5",
    alias: `work@${DEMO_DOMAIN}`,
    from: "Stripe <receipts@stripe.com>",
    to: `work@${DEMO_DOMAIN}`,
    subject: "Your invoice for November is ready",
    preview: "Invoice #LM-2048 has been paid. Total: $24.00",
    date: isoAgo(60 * 48),
    unread: false,
    folder: "archive",
    originalFolder: "inbox",
    text: "Invoice #LM-2048 has been paid. Total: $24.00",
    html: null,
    attachments: [],
    hasRaw: true,
  },
  {
    id: "demo-6",
    alias: `hello@${DEMO_DOMAIN}`,
    from: `hello@${DEMO_DOMAIN}`,
    to: "partner@example.org",
    cc: `work@${DEMO_DOMAIN}`,
    subject: "Q4 project proposal (Draft)",
    preview: "Hi team, here is the initial outline for Q4...",
    date: isoAgo(60 * 5),
    unread: false,
    folder: "drafts",
    originalFolder: "drafts",
    text: "Hi team,\n\nHere is the initial outline for Q4...",
    html: null,
    attachments: [],
    hasRaw: false,
  },
  {
    id: "demo-7",
    alias: `hello@${DEMO_DOMAIN}`,
    from: "Notifications <alerts@example.org>",
    to: `hello@${DEMO_DOMAIN}`,
    subject: "Old migration notice",
    preview: "Mailbox migration finished cleanly.",
    date: isoAgo(60 * 96),
    unread: false,
    folder: "trash",
    originalFolder: "inbox",
    text: "Mailbox migration finished cleanly.",
    html: null,
    attachments: [],
    hasRaw: true,
  },
];

const demoRules: MailRule[] = [
  {
    id: "rule-1",
    name: "Auto-archive newsletters",
    enabled: true,
    priority: 10,
    matchField: "is_bulk",
    matchOperator: "equals",
    matchValue: "true",
    action: "archive",
  },
];

const demoChannels: NotificationsResponse["channels"] = [
  { kind: "webhook", mode: "inherit", enabled: false, hasSecret: false },
  { kind: "telegram", mode: "inherit", enabled: false, hasSecret: false },
  { kind: "ntfy", mode: "inherit", enabled: false, hasSecret: false },
  { kind: "bark", mode: "inherit", enabled: false, hasSecret: false },
];

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function requireAuth() {
  if (!authenticated) {
    unauthorizedHandler?.();
    throw new ApiError(401, "Sign in to continue.");
  }
}

export async function getSession(): Promise<SessionResponse> {
  if (!authenticated) {
    return { authenticated: false };
  }
  return {
    authenticated: true,
    accountId: "1",
    isAdmin: true,
    email: DEMO_EMAIL,
    recoveryCodesRemaining: 8,
    realtimeEnabled: false,
  };
}

export async function getAccounts(): Promise<{ accounts: AccountSummary[] }> {
  requireAuth();
  return { accounts: [{ id: 1, email: DEMO_EMAIL, disabled: false }] };
}

export async function createInvitation(_email: string): Promise<{ token: string }> {
  requireAuth();
  return { token: "demo-invite-token-not-active" };
}

export async function setAccountDisabled(_id: number, _disabled: boolean): Promise<void> {
  requireAuth();
}

export async function postLogin(payload: {
  email: string;
  password?: string;
  setupToken?: string;
}): Promise<LoginResponse> {
  const email = payload.email.trim().toLowerCase();
  if ((email === DEMO_EMAIL || email === "demo") && payload.password === "demo") {
    authenticated = true;
    return { step: "done" };
  }
  throw new ApiError(401, `Demo credentials: ${DEMO_EMAIL} / demo`);
}

export async function postVerify(_payload: {
  code: string;
  newPassword?: string;
}): Promise<VerifyResponse> {
  authenticated = true;
  return {};
}

export async function postLogout(): Promise<void> {
  authenticated = false;
}

export async function getPasskeys(): Promise<{ passkeys: PasskeyItem[] }> {
  requireAuth();
  return { passkeys: [] };
}

export async function deletePasskey(_id: string): Promise<{ ok: boolean }> {
  requireAuth();
  return { ok: true };
}

export async function postPasskeyRegisterOptions(): Promise<PublicKeyCredentialCreationOptionsJSON> {
  throw new ApiError(400, "Passkey registration is disabled in static demo mode.");
}

export async function postPasskeyRegisterVerify(_payload: {
  response: unknown;
  label?: string;
}): Promise<{ ok: boolean; passkey: PasskeyItem }> {
  throw new ApiError(400, "Passkey registration is disabled in static demo mode.");
}

export async function postPasskeyLoginOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
  throw new ApiError(400, `Use ${DEMO_EMAIL} / demo to sign in.`);
}

export async function postPasskeyLoginVerify(_response: unknown): Promise<{ ok: boolean }> {
  throw new ApiError(400, `Use ${DEMO_EMAIL} / demo to sign in.`);
}

export async function getAppTokens(): Promise<{ tokens: AppTokenItem[] }> {
  requireAuth();
  return {
    tokens: [
      {
        id: "demo-tok-1",
        name: "Demo MCP Client",
        tokenPrefix: "lm_demo_8f2a",
        createdAt: Math.floor((now - 86_400_000) / 1000),
        lastUsedAt: null,
      },
    ],
  };
}

export async function createAppToken(name: string): Promise<{ token: string; item: AppTokenItem }> {
  requireAuth();
  const id = `demo-tok-${++seq}`;
  return {
    token: `lm_demo_${id}`,
    item: {
      id,
      name,
      tokenPrefix: "lm_demo_",
      createdAt: Math.floor(Date.now() / 1000),
      lastUsedAt: null,
    },
  };
}

export async function deleteAppToken(_id: string): Promise<{ ok: boolean }> {
  requireAuth();
  return { ok: true };
}

export async function getAddresses(): Promise<AddressesResponse> {
  requireAuth();
  return {
    addresses: [...demoAddresses],
    domain: DEMO_DOMAIN,
    domains: [DEMO_DOMAIN],
    catchAllEnabled,
    tempAutoPurge,
    tempPurgeGraceSeconds,
  };
}

export async function createAddress(
  local: string,
  domain?: string,
  options?: { kind?: AliasKind; note?: string; ttlMinutes?: number | null; autoPurge?: boolean },
): Promise<AddressItem> {
  requireAuth();
  const cleanLocal = local.trim() || `tmp-${Math.random().toString(36).slice(2, 6)}`;
  const targetDomain = domain || DEMO_DOMAIN;
  const address = `${cleanLocal}@${targetDomain}`;
  if (demoAddresses.some((item) => item.address === address)) {
    throw new ApiError(409, "Address already exists.");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const created: AddressItem = {
    address,
    isDefault: false,
    enabled: true,
    kind: options?.kind ?? "permanent",
    note: options?.note ?? null,
    expiresAt:
      options?.ttlMinutes && options.ttlMinutes > 0 ? nowSec + options.ttlMinutes * 60 : null,
    createdAt: nowSec,
    autoPurge: options?.autoPurge ?? tempAutoPurge,
  };
  demoAddresses.unshift(created);
  return created;
}

export async function setCatchAllEnabled(enabled: boolean): Promise<{ catchAllEnabled: boolean }> {
  requireAuth();
  catchAllEnabled = enabled;
  return { catchAllEnabled };
}

export async function setTempPurgePolicy(payload: {
  tempAutoPurge?: boolean;
  tempPurgeGraceSeconds?: number;
}): Promise<{ tempAutoPurge: boolean; tempPurgeGraceSeconds: number }> {
  requireAuth();
  if (typeof payload.tempAutoPurge === "boolean") tempAutoPurge = payload.tempAutoPurge;
  if (typeof payload.tempPurgeGraceSeconds === "number") {
    tempPurgeGraceSeconds = payload.tempPurgeGraceSeconds;
  }
  return { tempAutoPurge, tempPurgeGraceSeconds };
}

export async function updateAddressMeta(
  address: string,
  patch: { note?: string | null; ttlMinutes?: number | null; autoPurge?: boolean },
): Promise<{ ok: boolean }> {
  requireAuth();
  const target = demoAddresses.find((item) => item.address === address);
  if (!target) throw new ApiError(404, "Address not found.");
  if (patch.note !== undefined) target.note = patch.note;
  if (patch.autoPurge !== undefined) target.autoPurge = patch.autoPurge;
  if (patch.ttlMinutes !== undefined) {
    target.expiresAt =
      patch.ttlMinutes && patch.ttlMinutes > 0
        ? Math.floor(Date.now() / 1000) + patch.ttlMinutes * 60
        : null;
  }
  return { ok: true };
}

export async function setDefaultAddress(address: string): Promise<void> {
  requireAuth();
  for (const item of demoAddresses) {
    item.isDefault = item.address === address;
  }
}

export async function setAddressEnabled(address: string, enabled: boolean): Promise<void> {
  requireAuth();
  const target = demoAddresses.find((item) => item.address === address);
  if (target) target.enabled = enabled;
}

export async function getCfStatus(): Promise<{
  configured: boolean;
  domains: CfDomainStatus[] | string[];
}> {
  requireAuth();
  return { configured: false, domains: [DEMO_DOMAIN] };
}

export async function syncCfDomain(domain: string): Promise<{ ok: boolean; domain: string }> {
  requireAuth();
  return { ok: true, domain };
}

export async function getRules(): Promise<{ rules: MailRule[] }> {
  requireAuth();
  return { rules: [...demoRules] };
}

export async function createRule(payload: {
  name: string;
  matchField: RuleMatchField;
  matchOperator: RuleMatchOperator;
  matchValue: string;
  action: RuleAction;
  webhookUrl?: string;
  webhookSecret?: string;
  webhookIncludeBody?: boolean;
}): Promise<{ rule: MailRule }> {
  requireAuth();
  const rule: MailRule = {
    id: `rule-${++seq}`,
    name: payload.name,
    enabled: true,
    priority: 100,
    matchField: payload.matchField,
    matchOperator: payload.matchOperator,
    matchValue: payload.matchValue,
    action: payload.action,
    webhookUrl: payload.webhookUrl,
    hasWebhookSecret: Boolean(payload.webhookSecret),
    webhookIncludeBody: payload.webhookIncludeBody,
  };
  demoRules.push(rule);
  return { rule };
}

export async function updateRule(
  id: string,
  patch: Partial<Omit<MailRule, "id">> & { webhookSecret?: string },
): Promise<{ rule: MailRule }> {
  requireAuth();
  const target = demoRules.find((r) => r.id === id);
  if (!target) throw new ApiError(404, "Rule not found.");
  Object.assign(target, patch);
  return { rule: { ...target } };
}

export async function testRuleWebhook(_id: string): Promise<{ ok: boolean; status?: number }> {
  requireAuth();
  return { ok: true, status: 200 };
}

export async function deleteRule(id: string): Promise<{ ok: boolean }> {
  requireAuth();
  const idx = demoRules.findIndex((r) => r.id === id);
  if (idx >= 0) demoRules.splice(idx, 1);
  return { ok: true };
}

export async function importEmlFiles(
  files: readonly File[],
  folder: "inbox" | "archive" = "inbox",
): Promise<{ ok: boolean; imported: number }> {
  requireAuth();
  for (const file of files) {
    demoMessages.unshift({
      id: `demo-${++seq}`,
      alias: `hello@${DEMO_DOMAIN}`,
      from: "Imported Message <import@example.org>",
      to: `hello@${DEMO_DOMAIN}`,
      subject: file.name.replace(/\.eml$/i, ""),
      preview: "Imported from local .eml file in demo mode.",
      date: new Date().toISOString(),
      unread: true,
      folder,
      originalFolder: "inbox",
      text: await file.text(),
      html: null,
      attachments: [],
      hasRaw: true,
    });
  }
  return { ok: true, imported: files.length };
}

export async function getMailList(params: {
  folder: Folder;
  address?: string;
  query?: string;
  unreadOnly?: boolean;
  collapseThreads?: boolean;
  before?: string | null;
}): Promise<MailListResponse> {
  requireAuth();
  const q = params.query?.trim().toLowerCase() ?? "";
  let filtered = demoMessages.filter((msg) => {
    if (msg.folder !== params.folder) return false;
    if (params.address && !msg.to.toLowerCase().includes(params.address.toLowerCase()))
      return false;
    if (params.unreadOnly && !msg.unread) return false;
    if (q) {
      const hay = `${msg.from} ${msg.to} ${msg.subject} ${msg.preview}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const threadCounts = new Map<string, number>();
  for (const msg of demoMessages) {
    if (msg.folder === "trash") continue;
    const tid = msg.threadId ?? `t-${msg.id}`;
    threadCounts.set(tid, (threadCounts.get(tid) ?? 0) + 1);
  }

  if (params.collapseThreads) {
    const seenThreads = new Set<string>();
    filtered = filtered.filter((msg) => {
      const tid = msg.threadId ?? `t-${msg.id}`;
      if (seenThreads.has(tid)) return false;
      seenThreads.add(tid);
      return true;
    });
  }

  const unreadByAlias: Record<string, number> = {};
  let inboxUnread = 0;
  for (const msg of demoMessages) {
    if (msg.folder === "inbox" && msg.unread) {
      inboxUnread += 1;
      const addr = msg.to.toLowerCase();
      unreadByAlias[addr] = (unreadByAlias[addr] ?? 0) + 1;
    }
  }

  return {
    messages: filtered.map(({ text: _t, html: _h, attachments: _a, hasRaw: _r, ...sum }) => {
      const tid = sum.threadId ?? `t-${sum.id}`;
      return {
        ...sum,
        threadId: tid,
        threadCount: threadCounts.get(tid) ?? 1,
      };
    }),
    next: null,
    counts: {
      total: filtered.length,
      unread: filtered.filter((m) => m.unread).length,
    },
    inboxUnread,
    unreadByAlias,
  };
}

export async function getMailDetail(id: string): Promise<MailDetail> {
  requireAuth();
  const found = demoMessages.find((m) => m.id === id);
  if (!found) throw new ApiError(404, "Message not found.");
  const tid = found.threadId ?? `t-${found.id}`;
  const threadCount = demoMessages.filter(
    (m) => m.folder !== "trash" && (m.threadId ?? `t-${m.id}`) === tid,
  ).length;
  return { ...found, threadId: tid, threadCount };
}

export async function getThreadMessages(threadId: string): Promise<MailDetail[]> {
  requireAuth();
  if (!threadId) return [];
  return demoMessages
    .filter((m) => m.folder !== "trash" && (m.threadId ?? `t-${m.id}`) === threadId)
    .map((m) => ({ ...m, threadId }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function markMailRead(id: string): Promise<void> {
  requireAuth();
  const found = demoMessages.find((m) => m.id === id);
  if (found) found.unread = false;
}

export async function markMailUnread(id: string): Promise<void> {
  requireAuth();
  const found = demoMessages.find((m) => m.id === id);
  if (found) found.unread = true;
}

export async function batchMarkRead(ids: readonly string[], read: boolean): Promise<void> {
  requireAuth();
  for (const msg of demoMessages) {
    if (ids.includes(msg.id)) msg.unread = !read;
  }
}

export async function moveMail(id: string, folder: MailMove): Promise<{ folder: Folder }> {
  requireAuth();
  const found = demoMessages.find((m) => m.id === id);
  if (!found) throw new ApiError(404, "Message not found.");
  found.folder = folder === "restore" ? found.originalFolder : folder;
  return { folder: found.folder };
}

export async function batchMoveMail(ids: readonly string[], folder: MailMove): Promise<void> {
  requireAuth();
  for (const msg of demoMessages) {
    if (ids.includes(msg.id)) {
      msg.folder = folder === "restore" ? msg.originalFolder : folder;
    }
  }
}

export async function destroyEmails(ids: readonly string[]): Promise<void> {
  requireAuth();
  for (let i = demoMessages.length - 1; i >= 0; i -= 1) {
    if (ids.includes(demoMessages[i].id)) demoMessages.splice(i, 1);
  }
}

export function attachmentUrl(_mailId: string, attachmentId: string): string {
  const item = attachmentContent.get(attachmentId);
  const text = item?.body ?? "Demo attachment content";
  const type = item?.type ?? "text/plain";
  return `data:${type};charset=utf-8,${encodeURIComponent(text)}`;
}

export function rawMailUrl(mailId: string): string {
  const msg = demoMessages.find((m) => m.id === mailId);
  const raw = msg
    ? `From: ${msg.from}\r\nTo: ${msg.to}\r\nSubject: ${msg.subject}\r\nDate: ${msg.date}\r\n\r\n${msg.text ?? ""}`
    : "LitheMail Demo";
  return `data:message/rfc822;charset=utf-8,${encodeURIComponent(raw)}`;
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
}): Promise<{ id: string }> {
  requireAuth();
  if (params.id) {
    const existing = demoMessages.find((m) => m.id === params.id);
    if (existing) {
      existing.alias = params.from;
      existing.from = params.from;
      existing.to = params.to;
      existing.cc = params.cc;
      existing.bcc = params.bcc;
      existing.subject = params.subject;
      existing.text = params.text;
      existing.preview = params.text.slice(0, 120);
      return { id: existing.id };
    }
  }
  const id = `demo-draft-${++seq}`;
  demoMessages.unshift({
    id,
    alias: params.from,
    from: params.from,
    to: params.to,
    cc: params.cc,
    bcc: params.bcc,
    subject: params.subject,
    preview: params.text.slice(0, 120),
    date: new Date().toISOString(),
    unread: false,
    folder: "drafts",
    originalFolder: "drafts",
    text: params.text,
    html: null,
    attachments: [],
    hasRaw: false,
  });
  return { id };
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
  replyToId?: string;
  idempotencyKey: string;
}): Promise<{ id?: string }> {
  requireAuth();
  const id = params.draftId || `demo-sent-${++seq}`;
  if (params.draftId) {
    const existing = demoMessages.find((m) => m.id === params.draftId);
    if (existing) {
      existing.folder = "sent";
      existing.originalFolder = "sent";
      existing.alias = params.from;
      existing.from = params.from;
      existing.to = params.to;
      existing.subject = params.subject;
      existing.text = params.text;
      existing.preview = params.text.slice(0, 120);
      return { id };
    }
  }
  demoMessages.unshift({
    id,
    alias: params.from,
    from: params.from,
    to: params.to,
    cc: params.cc,
    bcc: params.bcc,
    subject: params.subject,
    preview: params.text.slice(0, 120),
    date: new Date().toISOString(),
    unread: false,
    folder: "sent",
    originalFolder: "sent",
    text: params.text,
    html: null,
    attachments: [],
    hasRaw: false,
  });
  return { id };
}

export async function getNotifications(_address: string): Promise<NotificationsResponse> {
  requireAuth();
  return { channels: demoChannels.map((c) => ({ ...c })) };
}

export async function updateNotificationChannel(
  kind: NotificationKind,
  payload: NotificationUpdatePayload,
  _address: string,
): Promise<void> {
  requireAuth();
  const ch = demoChannels.find((c) => c.kind === kind);
  if (ch) Object.assign(ch, payload);
}

export async function testNotificationChannel(
  _kind: NotificationKind,
  _address: string,
): Promise<{ ok: boolean }> {
  requireAuth();
  return { ok: true };
}

export async function getNotificationDeliveries(
  _limit = 20,
): Promise<NotificationDeliveriesResponse> {
  requireAuth();
  return { deliveries: [] };
}

export async function getAdminStatus(): Promise<AdminStatusResponse> {
  requireAuth();
  return {
    version: "0.1.0",
    runtime: "cloudflare",
    database: { ok: true, latestMigration: "0007_outbound_delivery.sql" },
    storage: { ok: true },
    outbound: {
      provider: "resend",
      configured: true,
      perDomainCount: 1,
      webhookConfigured: true,
    },
    notifications: { secretConfigured: true },
    security: { publicUrlHttps: true, setupTokenStillSet: false },
    realtime: { enabled: false, transport: "none" },
  };
}
