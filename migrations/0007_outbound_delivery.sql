ALTER TABLE mail_submissions ADD COLUMN delivery_status TEXT;
ALTER TABLE mail_submissions ADD COLUMN delivery_detail TEXT;
ALTER TABLE mail_submissions ADD COLUMN delivery_updated_at INTEGER;

CREATE INDEX mail_submissions_provider_id
  ON mail_submissions (provider_id)
  WHERE provider_id IS NOT NULL;
