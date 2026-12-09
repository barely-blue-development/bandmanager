ALTER TABLE decision_versions
  ADD COLUMN IF NOT EXISTS drive_file_id    text,
  ADD COLUMN IF NOT EXISTS drive_file_name  text,
  ADD COLUMN IF NOT EXISTS drive_mime_type  text,
  ADD COLUMN IF NOT EXISTS publication_date timestamptz,
  ADD COLUMN IF NOT EXISTS content_urls     jsonb,
  ADD COLUMN IF NOT EXISTS content_text     text,
  ADD COLUMN IF NOT EXISTS music            text,
  ADD COLUMN IF NOT EXISTS tags             text[];
