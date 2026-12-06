-- Authentication

CREATE TABLE auth_account (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  totp_secret TEXT NOT NULL,
  last_totp_step INTEGER NOT NULL CHECK (last_totp_step >= 0),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  CHECK ((id = 1) = (email IS NULL))
);

CREATE TABLE auth_tokens (
  token_hash TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('challenge', 'session')),
  expires_at INTEGER NOT NULL,
  setup_secret TEXT,
  account_id INTEGER,
  invitation_hash TEXT,
  CHECK ((account_id IS NULL) <> (invitation_hash IS NULL)),
  CHECK (invitation_hash IS NULL OR setup_secret IS NOT NULL),
  CHECK (kind = 'challenge' OR setup_secret IS NULL)
);

CREATE INDEX auth_tokens_by_expiry ON auth_tokens (expires_at);
CREATE INDEX auth_tokens_by_account ON auth_tokens (account_id);
CREATE INDEX auth_tokens_by_invitation ON auth_tokens (invitation_hash) WHERE invitation_hash IS NOT NULL;

CREATE TABLE auth_recovery_codes (
  account_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  PRIMARY KEY (account_id, code_hash)
);

CREATE TABLE auth_rate_limits (
  subject TEXT NOT NULL,
  factor TEXT NOT NULL CHECK (factor IN ('password', 'otp')),
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (subject, factor)
);

CREATE INDEX auth_rate_limits_by_expiry ON auth_rate_limits (expires_at);

CREATE TABLE auth_invitations (
  email TEXT NOT NULL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE auth_passkeys (
  id TEXT PRIMARY KEY NOT NULL,
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0 CHECK (counter >= 0),
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up INTEGER NOT NULL DEFAULT 0 CHECK (backed_up IN (0, 1)),
  transports TEXT,
  label TEXT NOT NULL DEFAULT 'Passkey',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_used_at INTEGER
);

CREATE INDEX auth_passkeys_by_account ON auth_passkeys (account_id, created_at DESC);

CREATE TABLE auth_webauthn_challenges (
  token_hash TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  account_id INTEGER REFERENCES auth_account (id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (kind = 'login' OR account_id IS NOT NULL)
);

CREATE INDEX auth_webauthn_challenges_by_expiry ON auth_webauthn_challenges (expires_at);

CREATE TABLE auth_app_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_used_at INTEGER
);

CREATE INDEX auth_app_tokens_by_account ON auth_app_tokens (account_id, created_at DESC);

-- Mail

CREATE TABLE mail_addresses (
  address TEXT PRIMARY KEY NOT NULL,
  is_default INTEGER NOT NULL CHECK (is_default IN (0, 1)),
  account_id INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1) AND (enabled = 1 OR is_default = 0))
);

CREATE UNIQUE INDEX mail_addresses_one_default ON mail_addresses (account_id) WHERE is_default = 1;
CREATE INDEX mail_addresses_account_order ON mail_addresses (account_id, is_default DESC, address);

CREATE TABLE mail_messages (
  id TEXT PRIMARY KEY NOT NULL,
  folder TEXT NOT NULL CHECK (folder IN ('inbox', 'sent', 'drafts')),
  alias TEXT NOT NULL REFERENCES mail_addresses (address),
  sender TEXT NOT NULL,
  recipients TEXT NOT NULL,
  cc TEXT NOT NULL DEFAULT '',
  bcc TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  preview TEXT NOT NULL,
  date TEXT NOT NULL,
  unread INTEGER NOT NULL CHECK (unread IN (0, 1)),
  raw_key TEXT,
  text_body TEXT,
  html_body TEXT,
  body_key TEXT,
  internet_message_id TEXT,
  internet_references TEXT,
  list_unsubscribe TEXT,
  thread_id TEXT,
  keywords TEXT NOT NULL DEFAULT '{}',
  size INTEGER NOT NULL DEFAULT 0,
  account_id INTEGER NOT NULL DEFAULT 1,
  moved_folder TEXT CHECK (moved_folder IN ('archive', 'trash')),
  mailbox TEXT GENERATED ALWAYS AS (COALESCE(moved_folder, folder)) VIRTUAL,
  CHECK (
    (body_key IS NULL AND text_body IS NOT NULL AND html_body IS NOT NULL)
    OR (body_key IS NOT NULL AND text_body IS NULL AND html_body IS NULL)
  )
);

CREATE INDEX mail_messages_account_folder_date ON mail_messages (account_id, mailbox, date DESC, id DESC);
CREATE INDEX mail_messages_account_folder_alias_date ON mail_messages (account_id, mailbox, alias, date DESC, id DESC);
CREATE INDEX mail_messages_unread_inbox ON mail_messages (account_id, alias) WHERE mailbox = 'inbox' AND unread = 1;
CREATE INDEX mail_messages_thread ON mail_messages (account_id, thread_id) WHERE thread_id IS NOT NULL;

CREATE VIRTUAL TABLE mail_messages_fts USING fts5(
  id UNINDEXED,
  account_id UNINDEXED,
  subject,
  sender,
  recipients,
  text_body
);

CREATE TRIGGER mail_messages_fts_ai AFTER INSERT ON mail_messages BEGIN
  INSERT INTO mail_messages_fts (id, account_id, subject, sender, recipients, text_body)
  VALUES (new.id, new.account_id, new.subject, new.sender, new.recipients || ' ' || new.cc, COALESCE(new.text_body, ''));
END;

CREATE TRIGGER mail_messages_fts_ad AFTER DELETE ON mail_messages BEGIN
  DELETE FROM mail_messages_fts WHERE id = old.id;
END;

CREATE TRIGGER mail_messages_fts_au AFTER UPDATE OF subject, sender, recipients, cc, text_body ON mail_messages BEGIN
  DELETE FROM mail_messages_fts WHERE id = old.id;
  INSERT INTO mail_messages_fts (id, account_id, subject, sender, recipients, text_body)
  VALUES (new.id, new.account_id, new.subject, new.sender, new.recipients || ' ' || new.cc, COALESCE(new.text_body, ''));
END;

CREATE TABLE mail_rules (
  id TEXT PRIMARY KEY NOT NULL,
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  priority INTEGER NOT NULL DEFAULT 0,
  match_field TEXT NOT NULL CHECK (match_field IN ('from', 'domain', 'subject', 'to')),
  match_operator TEXT NOT NULL CHECK (match_operator IN ('contains', 'equals', 'ends_with')),
  match_value TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('skip_notify', 'mark_read', 'archive', 'trash', 'reject')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX mail_rules_by_account ON mail_rules (account_id, priority DESC, created_at ASC);

CREATE TABLE jmap_states (
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('Mailbox', 'Thread', 'Email', 'Identity', 'EmailSubmission')),
  state INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, entity)
);

CREATE TABLE jmap_changelog (
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('Mailbox', 'Thread', 'Email', 'Identity', 'EmailSubmission')),
  state INTEGER NOT NULL,
  object_id TEXT NOT NULL,
  change_type TEXT NOT NULL CHECK (change_type IN ('created', 'updated', 'destroyed')),
  PRIMARY KEY (account_id, entity, state, object_id)
);

CREATE INDEX jmap_changelog_lookup ON jmap_changelog (account_id, entity, state);

CREATE TABLE jmap_blobs (
  id TEXT PRIMARY KEY NOT NULL,
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX jmap_blobs_by_account ON jmap_blobs (account_id, created_at DESC);

CREATE TABLE mail_attachments (
  message_id TEXT NOT NULL REFERENCES mail_messages (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  type TEXT NOT NULL,
  PRIMARY KEY (message_id, position)
);

CREATE TABLE mail_submissions (
  account_id INTEGER NOT NULL REFERENCES auth_account (id),
  idempotency_key TEXT NOT NULL,
  provider_key TEXT NOT NULL UNIQUE,
  message_id TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  first_attempt_at INTEGER,
  provider_id TEXT,
  PRIMARY KEY (account_id, idempotency_key)
);

CREATE INDEX mail_submissions_account_attempt ON mail_submissions (account_id, first_attempt_at) WHERE first_attempt_at IS NOT NULL;

-- Notifications

CREATE TABLE notification_channels (
  id INTEGER PRIMARY KEY,
  -- Account 1 can be initialized after migrations on a fresh install.
  account_id INTEGER NOT NULL CHECK (account_id > 0),
  address TEXT REFERENCES mail_addresses (address),
  kind TEXT NOT NULL CHECK (kind IN ('webhook', 'telegram', 'ntfy', 'bark')),
  mode TEXT NOT NULL CHECK (mode IN ('inherit', 'override', 'off')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  url TEXT,
  topic TEXT,
  chat_id TEXT,
  secret_ciphertext TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  CHECK (address IS NOT NULL OR mode = 'override'),
  UNIQUE (account_id, address, kind)
);

CREATE UNIQUE INDEX notification_channels_default ON notification_channels (account_id, kind) WHERE address IS NULL;

INSERT INTO notification_channels (account_id, kind, mode)
VALUES
  (1, 'webhook', 'override'),
  (1, 'telegram', 'override'),
  (1, 'ntfy', 'override'),
  (1, 'bark', 'override');

CREATE TABLE notification_deliveries (
  message_id TEXT NOT NULL REFERENCES mail_messages (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  channel_id INTEGER NOT NULL REFERENCES notification_channels (id),
  channel_revision INTEGER NOT NULL,
  alias TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  due_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, kind)
);

CREATE INDEX notification_deliveries_due ON notification_deliveries (state, due_at) WHERE state IN ('pending', 'sending');

CREATE TABLE notification_results (
  id INTEGER PRIMARY KEY,
  channel_id INTEGER NOT NULL REFERENCES notification_channels (id),
  channel_revision INTEGER NOT NULL,
  alias TEXT,
  message_id TEXT,
  attempt INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'retrying', 'failed', 'unknown', 'cancelled')),
  reason TEXT,
  http_status INTEGER,
  recorded_at INTEGER NOT NULL
);

CREATE INDEX notification_results_latest ON notification_results (channel_id, channel_revision, id DESC);
CREATE INDEX notification_results_alias_latest ON notification_results (channel_id, channel_revision, alias, id DESC);

CREATE VIEW notification_channel_selection AS
WITH kinds(kind) AS (VALUES ('webhook'), ('telegram'), ('ntfy'), ('bark')),
scopes(account_id, address, active) AS (
  SELECT id, NULL, disabled = 0 FROM auth_account
  UNION ALL
  SELECT m.account_id, m.address, a.disabled = 0 AND m.enabled = 1
  FROM mail_addresses m JOIN auth_account a ON a.id = m.account_id
)
SELECT s.account_id, s.address, s.active, k.kind,
       CASE WHEN s.address IS NULL THEN 'override' ELSE COALESCE(local.mode, 'inherit') END AS mode,
       CASE WHEN local.mode IN ('override', 'off') THEN local.id ELSE base.id END AS channel_id,
       CASE WHEN s.address IS NULL THEN base.id ELSE local.id END AS local_id
FROM scopes s CROSS JOIN kinds k
LEFT JOIN notification_channels base ON base.account_id = s.account_id AND base.address IS NULL AND base.kind = k.kind
LEFT JOIN notification_channels local ON local.account_id = s.account_id AND local.address = s.address AND local.kind = k.kind;
