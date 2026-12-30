import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Authentication

export const authAccount = sqliteTable("auth_account", {
  id: integer("id").primaryKey(),
  email: text("email").unique(),
  passwordHash: text("password_hash").notNull(),
  totpSecret: text("totp_secret").notNull(),
  lastTotpStep: integer("last_totp_step").notNull(),
  disabled: integer("disabled").notNull().default(0),
  catchAllEnabled: integer("catch_all_enabled").notNull().default(0),
  tempAutoPurge: integer("temp_auto_purge").notNull().default(0),
  tempPurgeGraceSeconds: integer("temp_purge_grace_seconds").notNull().default(86400),
});

export const authTokens = sqliteTable(
  "auth_tokens",
  {
    tokenHash: text("token_hash").primaryKey().notNull(),
    kind: text("kind", { enum: ["challenge", "session"] }).notNull(),
    expiresAt: integer("expires_at").notNull(),
    setupSecret: text("setup_secret"),
    accountId: integer("account_id"),
    invitationHash: text("invitation_hash"),
  },
  (table) => [
    index("auth_tokens_by_expiry").on(table.expiresAt),
    index("auth_tokens_by_account").on(table.accountId),
  ],
);

export const authRecoveryCodes = sqliteTable(
  "auth_recovery_codes",
  {
    accountId: integer("account_id").notNull(),
    codeHash: text("code_hash").notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.codeHash] })],
);

export const authRateLimits = sqliteTable(
  "auth_rate_limits",
  {
    subject: text("subject").notNull(),
    factor: text("factor", { enum: ["password", "otp"] }).notNull(),
    expiresAt: integer("expires_at").notNull(),
    attempts: integer("attempts").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subject, table.factor] }),
    index("auth_rate_limits_by_expiry").on(table.expiresAt),
  ],
);

export const authInvitations = sqliteTable("auth_invitations", {
  email: text("email").primaryKey().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
});

export const authPasskeys = sqliteTable(
  "auth_passkeys",
  {
    id: text("id").primaryKey().notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull().default(0),
    deviceType: text("device_type").notNull().default("singleDevice"),
    backedUp: integer("backed_up").notNull().default(0),
    transports: text("transports"),
    label: text("label").notNull().default("Passkey"),
    createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
    lastUsedAt: integer("last_used_at"),
  },
  (table) => [index("auth_passkeys_by_account").on(table.accountId, table.createdAt)],
);

export const authWebauthnChallenges = sqliteTable(
  "auth_webauthn_challenges",
  {
    tokenHash: text("token_hash").primaryKey().notNull(),
    kind: text("kind", { enum: ["register", "login"] }).notNull(),
    accountId: integer("account_id").references(() => authAccount.id, { onDelete: "cascade" }),
    challenge: text("challenge").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("auth_webauthn_challenges_by_expiry").on(table.expiresAt)],
);

export const authAppTokens = sqliteTable(
  "auth_app_tokens",
  {
    id: text("id").primaryKey().notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenPrefix: text("token_prefix").notNull(),
    createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
    lastUsedAt: integer("last_used_at"),
  },
  (table) => [index("auth_app_tokens_by_account").on(table.accountId, table.createdAt)],
);

// Mail

export const mailAddresses = sqliteTable(
  "mail_addresses",
  {
    address: text("address").primaryKey().notNull(),
    isDefault: integer("is_default").notNull(),
    accountId: integer("account_id").notNull().default(1),
    enabled: integer("enabled").notNull().default(1),
    kind: text("kind", { enum: ["permanent", "temp", "auto"] })
      .notNull()
      .default("permanent"),
    note: text("note"),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at"),
    autoPurge: integer("auto_purge").notNull().default(0),
    purgedAt: integer("purged_at"),
  },
  (table) => [
    uniqueIndex("mail_addresses_one_default")
      .on(table.accountId)
      .where(sql`${table.isDefault} = 1`),
    index("mail_addresses_account_order").on(table.accountId, table.isDefault, table.address),
  ],
);

export const mailMessages = sqliteTable(
  "mail_messages",
  {
    id: text("id").primaryKey().notNull(),
    folder: text("folder", { enum: ["inbox", "sent", "drafts"] }).notNull(),
    alias: text("alias")
      .notNull()
      .references(() => mailAddresses.address),
    sender: text("sender").notNull(),
    recipients: text("recipients").notNull(),
    cc: text("cc").notNull().default(""),
    bcc: text("bcc").notNull().default(""),
    subject: text("subject").notNull(),
    preview: text("preview").notNull(),
    date: text("date").notNull(),
    unread: integer("unread").notNull(),
    rawKey: text("raw_key"),
    textBody: text("text_body"),
    htmlBody: text("html_body"),
    bodyKey: text("body_key"),
    internetMessageId: text("internet_message_id"),
    internetReferences: text("internet_references"),
    listUnsubscribe: text("list_unsubscribe"),
    threadId: text("thread_id"),
    keywords: text("keywords").notNull().default("{}"),
    size: integer("size").notNull().default(0),
    accountId: integer("account_id").notNull().default(1),
    movedFolder: text("moved_folder", { enum: ["archive", "trash"] }),
    mailbox: text("mailbox").generatedAlwaysAs(
      (): ReturnType<typeof sql> => sql`COALESCE(moved_folder, folder)`,
      { mode: "virtual" },
    ),
  },
  (table) => [
    index("mail_messages_account_folder_date").on(
      table.accountId,
      table.mailbox,
      table.date,
      table.id,
    ),
    index("mail_messages_account_folder_alias_date").on(
      table.accountId,
      table.mailbox,
      table.alias,
      table.date,
      table.id,
    ),
  ],
);

export const mailRules = sqliteTable(
  "mail_rules",
  {
    id: text("id").primaryKey().notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: integer("enabled").notNull().default(1),
    priority: integer("priority").notNull().default(0),
    matchField: text("match_field", {
      enum: ["from", "domain", "subject", "to", "is_bulk"],
    }).notNull(),
    matchOperator: text("match_operator", { enum: ["contains", "equals", "ends_with"] }).notNull(),
    matchValue: text("match_value").notNull(),
    action: text("action", {
      enum: ["skip_notify", "mark_read", "archive", "trash", "reject", "webhook"],
    }).notNull(),
    webhookUrl: text("webhook_url"),
    webhookSecretCiphertext: text("webhook_secret_ciphertext"),
    webhookIncludeBody: integer("webhook_include_body").notNull().default(1),
    createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  },
  (table) => [index("mail_rules_by_account").on(table.accountId, table.priority, table.createdAt)],
);

export const mailHookDeliveries = sqliteTable(
  "mail_hook_deliveries",
  {
    ruleId: text("rule_id")
      .notNull()
      .references(() => mailRules.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    accountId: integer("account_id").notNull(),
    state: text("state", { enum: ["pending", "sending", "sent", "failed", "unknown"] })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    dueAt: integer("due_at").notNull(),
    lastHttpStatus: integer("last_http_status"),
    lastError: text("last_error"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.ruleId, table.messageId] })],
);

export const jmapStates = sqliteTable(
  "jmap_states",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    entity: text("entity", {
      enum: ["Mailbox", "Thread", "Email", "Identity", "EmailSubmission"],
    }).notNull(),
    state: integer("state").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.entity] })],
);

export const jmapChangelog = sqliteTable(
  "jmap_changelog",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    entity: text("entity", {
      enum: ["Mailbox", "Thread", "Email", "Identity", "EmailSubmission"],
    }).notNull(),
    state: integer("state").notNull(),
    objectId: text("object_id").notNull(),
    changeType: text("change_type", { enum: ["created", "updated", "destroyed"] }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.entity, table.state, table.objectId] }),
    index("jmap_changelog_lookup").on(table.accountId, table.entity, table.state),
  ],
);

export const jmapBlobs = sqliteTable(
  "jmap_blobs",
  {
    id: text("id").primaryKey().notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    type: text("type").notNull(),
    size: integer("size").notNull(),
    createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  },
  (table) => [index("jmap_blobs_by_account").on(table.accountId, table.createdAt)],
);

export const mailAttachments = sqliteTable(
  "mail_attachments",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    type: text("type").notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.position] })],
);

export const mailSubmissions = sqliteTable(
  "mail_submissions",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => authAccount.id),
    idempotencyKey: text("idempotency_key").notNull(),
    providerKey: text("provider_key").notNull().unique(),
    messageId: text("message_id").notNull().unique(),
    fingerprint: text("fingerprint").notNull(),
    firstAttemptAt: integer("first_attempt_at"),
    providerId: text("provider_id"),
    deliveryStatus: text("delivery_status"),
    deliveryDetail: text("delivery_detail"),
    deliveryUpdatedAt: integer("delivery_updated_at"),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.idempotencyKey] }),
    index("mail_submissions_provider_id").on(table.providerId),
  ],
);

// Notifications

export const notificationChannels = sqliteTable(
  "notification_channels",
  {
    id: integer("id").primaryKey(),
    accountId: integer("account_id").notNull(),
    address: text("address").references(() => mailAddresses.address),
    kind: text("kind", { enum: ["webhook", "telegram", "ntfy", "bark"] }).notNull(),
    mode: text("mode", { enum: ["inherit", "override", "off"] }).notNull(),
    enabled: integer("enabled").notNull().default(0),
    url: text("url"),
    topic: text("topic"),
    chatId: text("chat_id"),
    secretCiphertext: text("secret_ciphertext"),
    revision: integer("revision").notNull().default(0),
  },
  (table) => [
    uniqueIndex("notification_channels_default")
      .on(table.accountId, table.kind)
      .where(sql`${table.address} IS NULL`),
  ],
);

export const notificationDeliveries = sqliteTable(
  "notification_deliveries",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    channelId: integer("channel_id")
      .notNull()
      .references(() => notificationChannels.id),
    channelRevision: integer("channel_revision").notNull(),
    alias: text("alias").notNull(),
    state: text("state", {
      enum: ["pending", "sending", "sent", "failed", "unknown", "cancelled"],
    })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    dueAt: integer("due_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.kind] })],
);

export const notificationResults = sqliteTable(
  "notification_results",
  {
    id: integer("id").primaryKey(),
    channelId: integer("channel_id")
      .notNull()
      .references(() => notificationChannels.id),
    channelRevision: integer("channel_revision").notNull(),
    alias: text("alias"),
    messageId: text("message_id"),
    attempt: integer("attempt").notNull(),
    outcome: text("outcome", {
      enum: ["sent", "retrying", "failed", "unknown", "cancelled"],
    }).notNull(),
    reason: text("reason"),
    httpStatus: integer("http_status"),
    recordedAt: integer("recorded_at").notNull(),
  },
  (table) => [
    index("notification_results_latest").on(table.channelId, table.channelRevision, table.id),
    index("notification_results_alias_latest").on(
      table.channelId,
      table.channelRevision,
      table.alias,
      table.id,
    ),
  ],
);
