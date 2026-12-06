-- Temporary / disposable alias metadata and per-account catch-all auto-capture
ALTER TABLE auth_account ADD COLUMN catch_all_enabled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE mail_addresses ADD COLUMN kind TEXT NOT NULL DEFAULT 'permanent';
ALTER TABLE mail_addresses ADD COLUMN note TEXT;
ALTER TABLE mail_addresses ADD COLUMN expires_at INTEGER;
ALTER TABLE mail_addresses ADD COLUMN created_at INTEGER;

CREATE INDEX IF NOT EXISTS mail_addresses_expires_at_idx
  ON mail_addresses (expires_at)
  WHERE enabled = 1 AND expires_at IS NOT NULL;
