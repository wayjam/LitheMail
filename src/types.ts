export type Folder = "inbox" | "drafts" | "sent" | "archive" | "trash";
export type MailMove = "archive" | "trash" | "restore";
export type NotificationMode = "inherit" | "override" | "off";

export type NotificationKind = "webhook" | "telegram" | "ntfy" | "bark";

export interface SessionResponse {
  authenticated: boolean;
  accountId?: string;
  isAdmin?: boolean;
  email?: string;
  recoveryCodesRemaining?: number;
  siteName?: string;
  realtimeEnabled?: boolean;
  realtimeTransport?: "ws" | "sse";
}

export type LoginResponse =
  | { step: "verify" }
  | { step: "setup"; secret: string; uri: string }
  | { step: "done" };

export interface VerifyResponse {
  recoveryCodes?: string[];
}

export type AliasKind = "permanent" | "temp" | "auto";

export interface AddressItem {
  address: string;
  isDefault: boolean;
  enabled: boolean;
  kind?: AliasKind;
  note?: string | null;
  expiresAt?: number | null;
  createdAt?: number | null;
  autoPurge?: boolean;
  purgedAt?: number | null;
}

export interface AddressesResponse {
  addresses: AddressItem[];
  domain: string;
  domains?: string[];
  catchAllEnabled?: boolean;
  tempAutoPurge?: boolean;
  tempPurgeGraceSeconds?: number;
}

export type DeliveryStatus = "sent" | "delayed" | "delivered" | "bounced" | "complained" | "failed";

export interface MailSummary {
  id: string;
  threadId?: string;
  threadCount?: number;
  deliveryStatus?: DeliveryStatus | null;
  deliveryDetail?: string | null;
  alias?: string;
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  preview: string;
  date: string;
  unread: boolean;
  folder: Folder;
  originalFolder: "inbox" | "sent" | "drafts";
}

export interface MailListResponse {
  messages: MailSummary[];
  next: string | null;
  counts: { total: number; unread: number };
  inboxUnread: number;
  unreadByAlias: Record<string, number>;
}

export interface MailAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
}

export interface MailDetail extends MailSummary {
  text: string | null;
  html: string | null;
  attachments: MailAttachment[];
  hasRaw: boolean;
  listUnsubscribe?: string | null;
}

export interface AccountSummary {
  id: number;
  email: string;
  disabled: boolean;
}

export interface PasskeyItem {
  id: string;
  label: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface AppTokenItem {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export type RuleMatchField = "from" | "domain" | "subject" | "to" | "is_bulk";
export type RuleMatchOperator = "contains" | "equals" | "ends_with";
export type RuleAction = "skip_notify" | "mark_read" | "archive" | "trash" | "reject" | "webhook";

export interface MailRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  matchField: RuleMatchField;
  matchOperator: RuleMatchOperator;
  matchValue: string;
  action: RuleAction;
  webhookUrl?: string;
  hasWebhookSecret?: boolean;
  webhookIncludeBody?: boolean;
}

export interface CfDomainStatus {
  domain: string;
  found: boolean;
  zoneId?: string;
  emailRoutingEnabled: boolean;
  catchAllActive: boolean;
}

export interface NotificationChannel {
  kind: NotificationKind;
  mode?: NotificationMode;
  source?: "account" | "alias";
  effectiveEnabled?: boolean;
  enabled: boolean;
  url?: string;
  topic?: string;
  chatId?: string;
  hasSecret: boolean;
  lastStatus?: string;
}

export interface NotificationsResponse {
  channels: NotificationChannel[];
}

export type DeliveryOutcome = "sent" | "retrying" | "failed" | "unknown" | "cancelled";

export interface NotificationDelivery {
  id: number;
  kind: NotificationKind;
  alias: string;
  messageId?: string;
  subject?: string;
  attempt: number;
  outcome: DeliveryOutcome;
  reason?: string;
  httpStatus?: number;
  statusLabel: string;
  recordedAt: number;
}

export interface NotificationDeliveriesResponse {
  deliveries: NotificationDelivery[];
}

export interface NotificationUpdatePayload {
  mode?: NotificationMode;
  enabled?: boolean;
  url?: string;
  topic?: string;
  chatId?: string;
  secret?: string;
}

export interface ComposeDraft {
  id?: string;
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  replyToId?: string;
  attachments?: MailAttachment[];
}

export type AuthPhase =
  | { kind: "checking" }
  | { kind: "login"; error: string | null }
  | { kind: "verify"; email: string; error: string | null }
  | { kind: "setup"; email: string; secret: string; uri: string; error: string | null }
  | { kind: "recovery-codes"; codes: string[] }
  | { kind: "authenticated" };

export type SettingsTab =
  | "general"
  | "aliases"
  | "rules"
  | "deliveries"
  | "mcp"
  | "channels"
  | "security"
  | "about";

export interface AdminStatusResponse {
  version: string;
  runtime: "cloudflare" | "node";
  database: {
    ok: boolean;
    latestMigration: string | null;
  };
  storage: {
    ok: boolean;
  };
  outbound: {
    provider: "resend" | "cloudflare" | "none";
    configured: boolean;
    perDomainCount: number;
    webhookConfigured: boolean;
  };
  notifications: {
    secretConfigured: boolean;
  };
  security: {
    publicUrlHttps: boolean | null;
    setupTokenStillSet: boolean;
  };
  realtime: {
    enabled: boolean;
    transport: "ws" | "sse" | "none";
  };
  telemetry?: {
    startedAt: string;
    requestsTotal: number;
    errors4xx: number;
    errors5xx: number;
    avgDurationMs: number;
    maxDurationMs: number;
    recentErrors: {
      ts: string;
      requestId: string;
      method: string;
      path: string;
      status: number;
      message: string;
    }[];
  };
}
