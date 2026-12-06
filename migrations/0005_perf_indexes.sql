-- Partial index for fast unread-per-alias and unread-per-mailbox aggregation
CREATE INDEX IF NOT EXISTS mail_messages_unread_by_alias
  ON mail_messages (account_id, mailbox, alias)
  WHERE unread = 1;
