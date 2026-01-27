-- Seed data for testing
-- This creates initial admin user(s) for the application

-- Insert test users
INSERT INTO app_users (email, name, role, is_active) VALUES
  ('admin@bandmanager.test', 'Admin Test', 'admin', true),
  ('member@bandmanager.test', 'Member Test', 'member', true),
  ('inactive@bandmanager.test', 'Inactive User', 'member', false)
ON CONFLICT (email) DO NOTHING;

-- Phase 2: sample venues/contacts (optional, for local dev)

-- Venues
INSERT INTO venues (id, name, type, city, country, address, postal_code, lat, lng, notes)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'Le Molodoï', 'salle', 'Strasbourg', 'France', '19 Rue du Ban de la Roche', '67000', 48.5839, 7.7455, 'Salle associative'),
  ('22222222-2222-2222-2222-222222222222', 'Festival des Deux Rivières', 'festival', 'Mulhouse', 'France', null, null, null, null, 'Festival annuel')
ON CONFLICT (id) DO NOTHING;

-- Contacts
INSERT INTO contacts (id, first_name, last_name, role, email, phone, notes)
VALUES
  ('33333333-3333-3333-3333-333333333333', 'Claire', 'Durand', 'Programmateur', 'claire.durand@example.com', null, null),
  ('44444444-4444-4444-4444-444444444444', 'Marc', 'Petit', 'Organisateur', 'marc.petit@example.com', null, null)
ON CONFLICT (id) DO NOTHING;

-- Associations
INSERT INTO venue_contacts (venue_id, contact_id, is_primary)
VALUES
  ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', true),
  ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', false)
ON CONFLICT (venue_id, contact_id) DO NOTHING;
