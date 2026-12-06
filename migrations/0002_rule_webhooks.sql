-- Rule-triggered external webhook callbacks (postReceiveMail hooks)

CREATE TABLE mail_rules_new (
  id TEXT PRIMARY KEY NOT NULL,
  account_id INTEGER NOT NULL REFERENCES auth_account (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  priority INTEGER NOT NULL DEFAULT 0,
  match_field TEXT NOT NULL CHECK (match_field IN ('from', 'domain', 'subject', 'to')),
  match_operator TEXT NOT NULL CHECK (match_operator IN ('contains', 'equals', 'ends_with')),
  match_value TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('skip_notify', 'mark_read', 'archive', 'trash', 'reject', 'webhook')),
  webhook_url TEXT,
  webhook_secret_ciphertext TEXT,
  webhook_include_body INTEGER NOT NULL DEFAULT 1 CHECK (webhook_include_body IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

INSERT INTO mail_rules_new (id, account_id, name, enabled, priority, match_field, match_operator, match_value, action, created_at)
SELECT id, account_id, name, enabled, priority, match_field, match_operator, match_value, action, created_at FROM mail_rules;

DROP TABLE mail_rules;
ALTER TABLE mail_rules_new RENAME TO mail_rules;

CREATE INDEX mail_rules_by_account ON mail_rules (account_id, priority DESC, created_at ASC);

CREATE TABLE mail_hook_deliveries (
  rule_id TEXT NOT NULL REFERENCES mail_rules (id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES mail_messages (id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  due_at INTEGER NOT NULL,
  last_http_status INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (rule_id, message_id)
);

CREATE INDEX mail_hook_deliveries_due ON mail_hook_deliveries (state, due_at) WHERE state IN ('pending', 'sending');
