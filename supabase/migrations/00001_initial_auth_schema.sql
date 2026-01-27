-- BandManager Initial Auth Schema
-- Phase 1: Authentication & User Management

-- Create custom types
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'member', 'viewer');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Table: app_users
-- Authorized application users (band members)
CREATE TABLE IF NOT EXISTS app_users (
  email TEXT PRIMARY KEY,
  name TEXT,
  role user_role DEFAULT 'member' NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Table: app_user_identities  
-- Links Supabase auth to authorized users
CREATE TABLE IF NOT EXISTS app_user_identities (
  auth_uid UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Enable Row Level Security
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_user_identities ENABLE ROW LEVEL SECURITY;

-- RLS Policies for app_users

-- All authenticated users can read their own data
CREATE POLICY "Users can read own profile"
  ON app_users FOR SELECT
  USING (
    email = (
      SELECT email FROM app_user_identities 
      WHERE auth_uid = auth.uid()
    )
  );

-- Admins can read all users
CREATE POLICY "Admins can read all users"
  ON app_users FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM app_users au
      JOIN app_user_identities aui ON au.email = aui.email
      WHERE aui.auth_uid = auth.uid()
      AND au.role = 'admin'
      AND au.is_active = true
    )
  );

-- Admins can update all users
CREATE POLICY "Admins can update users"
  ON app_users FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM app_users au
      JOIN app_user_identities aui ON au.email = aui.email
      WHERE aui.auth_uid = auth.uid()
      AND au.role = 'admin'
      AND au.is_active = true
    )
  );

-- RLS Policies for app_user_identities

-- Users can read their own identity
CREATE POLICY "Users can read own identity"
  ON app_user_identities FOR SELECT
  USING (auth_uid = auth.uid());

-- Users can insert/update their own identity
CREATE POLICY "Users can upsert own identity"
  ON app_user_identities FOR INSERT
  WITH CHECK (auth_uid = auth.uid());

CREATE POLICY "Users can update own identity"
  ON app_user_identities FOR UPDATE
  USING (auth_uid = auth.uid());

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_app_users_role ON app_users(role);
CREATE INDEX IF NOT EXISTS idx_app_users_is_active ON app_users(is_active);
CREATE INDEX IF NOT EXISTS idx_app_user_identities_email ON app_user_identities(email);

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Triggers for updated_at
DROP TRIGGER IF EXISTS update_app_users_updated_at ON app_users;
CREATE TRIGGER update_app_users_updated_at
  BEFORE UPDATE ON app_users
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_app_user_identities_updated_at ON app_user_identities;
CREATE TRIGGER update_app_user_identities_updated_at
  BEFORE UPDATE ON app_user_identities
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
