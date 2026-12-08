-- Create gmail_threads table
CREATE TABLE IF NOT EXISTS gmail_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id TEXT NOT NULL UNIQUE,
  contact_email TEXT,
  subject TEXT,
  snippet TEXT,
  last_message_date TIMESTAMPTZ,
  message_count INTEGER DEFAULT 1,
  is_processed BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Enable RLS
ALTER TABLE gmail_threads ENABLE ROW LEVEL SECURITY;

-- Policies
CREATE POLICY "Users can view all gmail threads"
  ON gmail_threads FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM app_users
    WHERE email = auth.jwt() ->> 'email'
    AND is_active = true
  ));

CREATE POLICY "Users can insert gmail threads"
  ON gmail_threads FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM app_users
    WHERE email = auth.jwt() ->> 'email'
    AND is_active = true
  ));

CREATE POLICY "Users can update gmail threads"
  ON gmail_threads FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM app_users
    WHERE email = auth.jwt() ->> 'email'
    AND is_active = true
  ));

CREATE POLICY "Users can delete gmail threads"
  ON gmail_threads FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM app_users
    WHERE email = auth.jwt() ->> 'email'
    AND is_active = true
  ));

-- Indexes
CREATE INDEX IF NOT EXISTS idx_gmail_threads_thread_id ON gmail_threads(thread_id);
CREATE INDEX IF NOT EXISTS idx_gmail_threads_contact_email ON gmail_threads(contact_email);
CREATE INDEX IF NOT EXISTS idx_gmail_threads_last_message_date ON gmail_threads(last_message_date);
CREATE INDEX IF NOT EXISTS idx_gmail_threads_is_processed ON gmail_threads(is_processed);

-- Trigger for updated_at
DROP TRIGGER IF EXISTS update_gmail_threads_updated_at ON gmail_threads;
CREATE TRIGGER update_gmail_threads_updated_at
  BEFORE UPDATE ON gmail_threads
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
