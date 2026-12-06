-- Optional auto-purge after expiry policy for temporary aliases
ALTER TABLE auth_account ADD COLUMN temp_auto_purge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE auth_account ADD COLUMN temp_purge_grace_seconds INTEGER NOT NULL DEFAULT 86400;

ALTER TABLE mail_addresses ADD COLUMN auto_purge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_addresses ADD COLUMN purged_at INTEGER;

CREATE INDEX IF NOT EXISTS mail_addresses_purge_due_idx
  ON mail_addresses (expires_at)
  WHERE auto_purge = 1 AND purged_at IS NULL AND expires_at IS NOT NULL;
