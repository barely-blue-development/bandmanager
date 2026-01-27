-- Seed data for testing
-- This creates initial admin user(s) for the application

-- Insert test users
INSERT INTO app_users (email, name, role, is_active) VALUES
  ('admin@bandmanager.test', 'Admin Test', 'admin', true),
  ('member@bandmanager.test', 'Member Test', 'member', true),
  ('inactive@bandmanager.test', 'Inactive User', 'member', false)
ON CONFLICT (email) DO NOTHING;
