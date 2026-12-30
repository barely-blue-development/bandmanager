-- Seed data for testing
-- This creates initial admin user(s) for the application
-- BAR-1168 : toutes les lignes sont rangées dans le groupe Barely Blue (slug
-- barely-blue, créé par la migration 20261230120000) ; sans JWT, le défaut
-- current_band_id() ne donne aucun groupe.

-- Insert test users
INSERT INTO app_users (band_id, email, name, role, is_active) VALUES
  ((select id from public.bands where slug = 'barely-blue'), 'admin@bandmanager.test', 'Admin Test', 'admin', true),
  ((select id from public.bands where slug = 'barely-blue'), 'member@bandmanager.test', 'Member Test', 'member', true),
  ((select id from public.bands where slug = 'barely-blue'), 'inactive@bandmanager.test', 'Inactive User', 'member', false)
ON CONFLICT (email) DO NOTHING;

-- Phase 2: sample venues/contacts (optional, for local dev)

-- Venues
INSERT INTO venues (band_id, id, name, type, city, country, address, postal_code, lat, lng, notes)
VALUES
  ((select id from public.bands where slug = 'barely-blue'), '11111111-1111-1111-1111-111111111111', 'Le Molodoï', 'salle', 'Strasbourg', 'France', '19 Rue du Ban de la Roche', '67000', 48.5839, 7.7455, 'Salle associative'),
  ((select id from public.bands where slug = 'barely-blue'), '22222222-2222-2222-2222-222222222222', 'Festival des Deux Rivières', 'festival', 'Mulhouse', 'France', null, null, null, null, 'Festival annuel')
ON CONFLICT (id) DO NOTHING;

-- Contacts
INSERT INTO contacts (band_id, id, first_name, last_name, role, email, phone, notes)
VALUES
  ((select id from public.bands where slug = 'barely-blue'), '33333333-3333-3333-3333-333333333333', 'Claire', 'Durand', 'Programmateur', 'claire.durand@example.com', null, null),
  ((select id from public.bands where slug = 'barely-blue'), '44444444-4444-4444-4444-444444444444', 'Marc', 'Petit', 'Organisateur', 'marc.petit@example.com', null, null)
ON CONFLICT (id) DO NOTHING;

-- Associations
INSERT INTO venue_contacts (band_id, venue_id, contact_id, is_primary)
VALUES
  ((select id from public.bands where slug = 'barely-blue'), '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', true),
  ((select id from public.bands where slug = 'barely-blue'), '22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', false)
ON CONFLICT (venue_id, contact_id, band_id) DO NOTHING;
