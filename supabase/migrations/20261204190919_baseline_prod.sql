-- =============================================================================
-- BAR-70 — Migration de référence (baseline) : schéma de la prod au 04/12/2026
-- =============================================================================
-- Représente l'état de la prod `vxjavwfqbtmaqayukaan` après
-- `20261204190918_bar6_securite_rls` (dernière migration appliquée en prod).
-- Source : catalogue de la prod relevé en lecture seule le 08/12/2026 (document
-- `schema-prod-20261208` de BAR-69) ; la prod n'a reçu aucune migration entre
-- le 04/12 et le 08/12.
--
-- Structure seule : aucune donnée. Les anciennes migrations (00001 → bar6) sont
-- archivées dans `supabase/migrations_archive/` : elles ne se rejouaient pas sur
-- une base vierge et ne décrivaient pas toute la prod (publications, setlists…).
--
-- ⚠️ NE PAS appliquer sur la prod : elle contient déjà ce schéma. Voir la
-- procédure « Historique des migrations » de GUIDE.md (marquer cette version
-- comme appliquée via `supabase migration repair`, avec feu vert humain).
--
-- Parité vérifiée par `supabase/tests/harness/schema_fingerprint.sql`
-- (empreinte identique à la prod) et par src/test/rls/bar70_baseline.test.ts.
-- =============================================================================

-- Extensions déjà présentes sur tout projet Supabase (no-op en prod).
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;

set check_function_bodies = off;

-- ----
create type public.captation_type as enum ('photo', 'video', 'audio');
create type public.comment_element_type as enum ('description', 'hashtags', 'media', 'general');
create type public.concert_income_category as enum ('merch', 'billets', 'bar', 'subvention', 'autre', 'cachet');
create type public.concert_preparation_status as enum ('not_started', 'in_progress', 'completed', 'overdue');
create type public.concert_status as enum ('contacted', 'negotiating', 'accepted', 'refused', 'completed', 'cancelled');
create type public.decision_status as enum ('open', 'closed');
create type public.decision_template_type as enum ('story', 'post', 'reel', 'date', 'binary', 'google_drive');
create type public.decision_vote_value as enum ('approve', 'reject', 'abstain');
create type public.equipment_category as enum ('instrument', 'amplification', 'cable', 'accessoire', 'in-ears', 'technique', 'autre', 'pedale');
create type public.equipment_check_status as enum ('pending', 'ready', 'missing', 'issue');
create type public.equipment_owner_type as enum ('personal', 'shared');
create type public.media_source as enum ('google_drive', 'spotify', 'upload');
create type public.media_type as enum ('photo', 'video', 'audio');
create type public.parking_status as enum ('reserved', 'to_book', 'not_needed', 'free_parking');
create type public.platform_type as enum ('instagram', 'facebook', 'tiktok', 'youtube');
create type public.preparation_status as enum ('not_started', 'in_progress', 'completed', 'overdue');
create type public.publication_status as enum ('draft', 'in_review', 'approved', 'refused', 'published');
create type public.publication_type as enum ('post', 'story', 'reel');
create type public.transaction_party_type as enum ('band', 'member', 'external');
create type public.user_role as enum ('admin', 'member');
create type public.venue_type as enum ('salle', 'festival', 'bar', 'autre', 'restaurant');
create type public.version_status as enum ('in_review', 'approved', 'refused');

-- ----
create table public.app_settings (
  key text not null,
  value text not null,
  updated_at timestamp with time zone default now() not null
);
create table public.app_user_identities (
  auth_uid uuid not null,
  email text not null,
  last_login_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.app_users (
  email text not null,
  name text,
  role user_role default 'member'::user_role,
  is_active boolean default true,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  color text
);
create table public.concert_captation (
  id uuid default uuid_generate_v4() not null,
  concert_id uuid not null,
  type captation_type not null,
  contact_id uuid,
  contact_name text,
  contact_email text,
  contact_phone text,
  is_paid boolean default false,
  amount numeric(10,2),
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text,
  transaction_id uuid
);
create table public.concert_contacts (
  id uuid default gen_random_uuid() not null,
  concert_id uuid not null,
  contact_id uuid not null,
  is_primary boolean default false not null,
  created_at timestamp with time zone default now() not null
);
create table public.concert_equipment (
  id uuid default uuid_generate_v4() not null,
  concert_id uuid not null,
  equipment_id uuid not null,
  is_required boolean default true,
  status equipment_check_status default 'pending'::equipment_check_status,
  checked_by text,
  checked_at timestamp with time zone,
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.concert_incomes (
  id uuid default gen_random_uuid() not null,
  concert_id uuid not null,
  category concert_income_category not null,
  description text,
  amount numeric default 0 not null,
  collected_by text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  created_by uuid
);
create table public.concert_lineup (
  id uuid default uuid_generate_v4() not null,
  concert_id uuid not null,
  artist_name text not null,
  set_start_time time without time zone,
  set_end_time time without time zone,
  set_duration_minutes integer,
  order_index integer not null,
  is_headliner boolean default false,
  is_own_band boolean default false,
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text,
  is_our_band boolean default false not null,
  slot_start time without time zone,
  slot_end time without time zone
);
create table public.concert_parking (
  id uuid default uuid_generate_v4() not null,
  concert_id uuid not null,
  status parking_status default 'to_book'::parking_status,
  address text,
  lat double precision,
  lng double precision,
  google_maps_url text,
  access_code text,
  price numeric(10,2),
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text,
  transaction_id uuid
);
create table public.concert_preparation (
  id uuid default uuid_generate_v4() not null,
  concert_id uuid not null,
  status preparation_status default 'not_started'::preparation_status,
  reminder_sent_3_days boolean default false,
  reminder_sent_1_day boolean default false,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.concert_preparation_member_statuses (
  id uuid default gen_random_uuid() not null,
  concert_id uuid not null,
  member_email text not null,
  completed_at timestamp with time zone,
  reminder_sent_14_days_at timestamp with time zone,
  reminder_sent_7_days_at timestamp with time zone,
  reminder_sent_1_day_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.concert_transactions (
  id uuid default gen_random_uuid() not null,
  concert_id uuid not null,
  payer text not null,
  payer_type transaction_party_type not null,
  beneficiary text not null,
  beneficiary_type transaction_party_type not null,
  amount numeric default 0 not null,
  reimbursable boolean default false not null,
  description text,
  source_table text,
  source_id uuid,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by uuid
);
create table public.concerts (
  id uuid default uuid_generate_v4() not null,
  date_start timestamp with time zone not null,
  date_end timestamp with time zone,
  doors_time time without time zone,
  soundcheck_time time without time zone,
  concert_start_time time without time zone,
  status concert_status default 'contacted'::concert_status,
  venue_id uuid,
  contact_id uuid,
  cachet numeric(10,2),
  expenses numeric(10,2),
  notes text,
  setlist_id uuid,
  gmail_thread_id text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text
);
create table public.contact_roles (
  id uuid default gen_random_uuid() not null,
  label text not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null
);
create table public.contacts (
  id uuid default uuid_generate_v4() not null,
  first_name text,
  last_name text,
  role text,
  email text,
  phone text,
  instagram text,
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text
);
create table public.custom_dictionary (
  user_id text not null,
  word text not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.decision_comments (
  id uuid default gen_random_uuid() not null,
  decision_id uuid not null,
  version_id uuid,
  user_id uuid not null,
  content text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.decision_versions (
  id uuid default gen_random_uuid() not null,
  decision_id uuid not null,
  version_number integer not null,
  title text,
  description text,
  media_url text,
  google_drive_url text,
  date_option timestamp with time zone,
  is_active boolean default false not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  drive_file_id text,
  drive_file_name text,
  drive_mime_type text,
  publication_date timestamp with time zone,
  content_urls jsonb,
  content_text text,
  music text,
  tags text[]
);
create table public.decision_votes (
  id uuid default gen_random_uuid() not null,
  decision_id uuid not null,
  version_id uuid,
  user_id uuid not null,
  vote decision_vote_value not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.decisions (
  id uuid default gen_random_uuid() not null,
  title text not null,
  description text,
  template_type decision_template_type not null,
  status decision_status default 'open'::decision_status not null,
  created_by uuid,
  deadline timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.equipment (
  id uuid default uuid_generate_v4() not null,
  name text not null,
  description text,
  category equipment_category default 'autre'::equipment_category,
  owner_type equipment_owner_type default 'personal'::equipment_owner_type,
  owner_id text,
  stored_at_user_id text,
  photo_url text,
  notes text,
  is_active boolean default true,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text,
  serial_number text,
  sort_order integer
);
create table public.gmail_threads (
  id uuid default uuid_generate_v4() not null,
  thread_id text not null,
  contact_email text,
  subject text,
  snippet text,
  last_message_date timestamp with time zone,
  message_count integer,
  is_processed boolean default false,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.integration_tokens (
  service text not null,
  access_token text,
  refresh_token text,
  expires_at bigint,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);
create table public.publication_comments (
  id uuid default uuid_generate_v4() not null,
  version_id uuid not null,
  element_type comment_element_type not null,
  element_id uuid,
  user_id text not null,
  parent_comment_id uuid,
  comment text not null,
  timestamp_seconds integer,
  is_read boolean default false,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.publication_media (
  id uuid default uuid_generate_v4() not null,
  version_id uuid not null,
  type media_type not null,
  source media_source not null,
  google_drive_id text,
  spotify_track_id text,
  file_url text,
  file_name text,
  mime_type text,
  duration integer,
  order_index integer default 0,
  created_at timestamp with time zone default now()
);
create table public.publication_versions (
  id uuid default uuid_generate_v4() not null,
  publication_id uuid not null,
  version_group_id uuid not null,
  version_number integer not null,
  previous_version_id uuid,
  description text,
  hashtags text[],
  status version_status default 'in_review'::version_status,
  created_at timestamp with time zone default now(),
  created_by text
);
create table public.publication_votes (
  card_id text not null,
  item_id text not null,
  user_id text not null,
  vote smallint,
  comment text,
  updated_at timestamp with time zone default now()
);
create table public.publications (
  id uuid default uuid_generate_v4() not null,
  type publication_type not null,
  platform platform_type not null,
  scheduled_date timestamp with time zone,
  published_date timestamp with time zone,
  status publication_status default 'draft'::publication_status,
  current_version integer default 1,
  author_id text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);
create table public.push_subscriptions (
  id uuid default gen_random_uuid() not null,
  app_user_email text not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  expiration_time timestamp with time zone,
  user_agent text,
  last_success_at timestamp with time zone,
  last_failure_at timestamp with time zone,
  last_failure_reason text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.setlist_songs (
  id uuid default uuid_generate_v4() not null,
  setlist_id uuid not null,
  song_id uuid not null,
  order_index integer not null
);
create table public.setlists (
  id uuid default uuid_generate_v4() not null,
  name text not null,
  duration_minutes integer,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text
);
create table public.songs (
  id uuid default uuid_generate_v4() not null,
  title text not null,
  artist text,
  duration_minutes integer,
  created_at timestamp with time zone default now()
);
create table public.venue_contacts (
  id uuid default uuid_generate_v4() not null,
  venue_id uuid not null,
  contact_id uuid not null,
  is_primary boolean default false,
  created_at timestamp with time zone default now()
);
create table public.venues (
  id uuid default uuid_generate_v4() not null,
  name text not null,
  type venue_type default 'salle'::venue_type,
  address text,
  city text,
  country text,
  postal_code text,
  lat double precision,
  lng double precision,
  capacity integer,
  opening_time time without time zone,
  closing_time time without time zone,
  website text,
  phone text,
  email text,
  instagram text,
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  created_by text
);

-- ----
alter table public.app_settings add constraint app_settings_pkey PRIMARY KEY (key);
alter table public.app_user_identities add constraint app_user_identities_pkey PRIMARY KEY (auth_uid);
alter table public.app_users add constraint app_users_pkey PRIMARY KEY (email);
alter table public.concert_captation add constraint concert_captation_pkey PRIMARY KEY (id);
alter table public.concert_contacts add constraint concert_contacts_pkey PRIMARY KEY (id);
alter table public.concert_equipment add constraint concert_equipment_pkey PRIMARY KEY (id);
alter table public.concert_incomes add constraint concert_incomes_pkey PRIMARY KEY (id);
alter table public.concert_lineup add constraint concert_lineup_pkey PRIMARY KEY (id);
alter table public.concert_parking add constraint concert_parking_pkey PRIMARY KEY (id);
alter table public.concert_preparation add constraint concert_preparation_pkey PRIMARY KEY (id);
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_pkey PRIMARY KEY (id);
alter table public.concert_transactions add constraint concert_transactions_pkey PRIMARY KEY (id);
alter table public.concerts add constraint concerts_pkey PRIMARY KEY (id);
alter table public.contact_roles add constraint contact_roles_pkey PRIMARY KEY (id);
alter table public.contacts add constraint contacts_pkey PRIMARY KEY (id);
alter table public.custom_dictionary add constraint custom_dictionary_pkey PRIMARY KEY (user_id, word);
alter table public.decision_comments add constraint decision_comments_pkey PRIMARY KEY (id);
alter table public.decision_versions add constraint decision_versions_pkey PRIMARY KEY (id);
alter table public.decision_votes add constraint decision_votes_pkey PRIMARY KEY (id);
alter table public.decisions add constraint decisions_pkey PRIMARY KEY (id);
alter table public.equipment add constraint equipment_pkey PRIMARY KEY (id);
alter table public.gmail_threads add constraint gmail_threads_pkey PRIMARY KEY (id);
alter table public.integration_tokens add constraint integration_tokens_pkey PRIMARY KEY (service);
alter table public.publication_comments add constraint publication_comments_pkey PRIMARY KEY (id);
alter table public.publication_media add constraint publication_media_pkey PRIMARY KEY (id);
alter table public.publication_versions add constraint publication_versions_pkey PRIMARY KEY (id);
alter table public.publication_votes add constraint publication_votes_pkey PRIMARY KEY (card_id, item_id, user_id);
alter table public.publications add constraint publications_pkey PRIMARY KEY (id);
alter table public.push_subscriptions add constraint push_subscriptions_pkey PRIMARY KEY (id);
alter table public.setlist_songs add constraint setlist_songs_pkey PRIMARY KEY (id);
alter table public.setlists add constraint setlists_pkey PRIMARY KEY (id);
alter table public.songs add constraint songs_pkey PRIMARY KEY (id);
alter table public.venue_contacts add constraint venue_contacts_pkey PRIMARY KEY (id);
alter table public.venues add constraint venues_pkey PRIMARY KEY (id);
alter table public.app_user_identities add constraint app_user_identities_email_key UNIQUE (email);
alter table public.concert_contacts add constraint concert_contacts_concert_id_contact_id_key UNIQUE (concert_id, contact_id);
alter table public.concert_equipment add constraint concert_equipment_concert_id_equipment_id_key UNIQUE (concert_id, equipment_id);
alter table public.concert_parking add constraint concert_parking_concert_id_key UNIQUE (concert_id);
alter table public.concert_preparation add constraint concert_preparation_concert_id_key UNIQUE (concert_id);
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_concert_member_key UNIQUE (concert_id, member_email);
alter table public.contact_roles add constraint contact_roles_label_key UNIQUE (label);
alter table public.decision_votes add constraint decision_votes_decision_id_user_id_key UNIQUE (decision_id, user_id);
alter table public.gmail_threads add constraint gmail_threads_thread_id_key UNIQUE (thread_id);
alter table public.push_subscriptions add constraint push_subscriptions_user_endpoint_key UNIQUE (app_user_email, endpoint);
alter table public.venue_contacts add constraint venue_contacts_venue_id_contact_id_key UNIQUE (venue_id, contact_id);
alter table public.concert_transactions add constraint concert_transactions_amount_check CHECK ((amount >= (0)::numeric));
alter table public.equipment add constraint equipment_owner_consistency CHECK ((((owner_type = 'personal'::equipment_owner_type) AND (owner_id IS NOT NULL)) OR ((owner_type = 'shared'::equipment_owner_type) AND (owner_id IS NULL))));
alter table public.publication_votes add constraint publication_votes_vote_check CHECK (((vote >= 1) AND (vote <= 5)));
alter table public.app_user_identities add constraint app_user_identities_auth_uid_fkey FOREIGN KEY (auth_uid) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.app_user_identities add constraint app_user_identities_email_fkey FOREIGN KEY (email) REFERENCES app_users(email) ON DELETE CASCADE;
alter table public.concert_captation add constraint concert_captation_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_captation add constraint concert_captation_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
alter table public.concert_captation add constraint concert_captation_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.concert_captation add constraint concert_captation_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES concert_transactions(id) ON DELETE SET NULL;
alter table public.concert_contacts add constraint concert_contacts_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_contacts add constraint concert_contacts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;
alter table public.concert_equipment add constraint concert_equipment_checked_by_fkey FOREIGN KEY (checked_by) REFERENCES app_users(email);
alter table public.concert_equipment add constraint concert_equipment_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_equipment add constraint concert_equipment_equipment_id_fkey FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE CASCADE;
alter table public.concert_incomes add constraint concert_incomes_collected_by_fkey FOREIGN KEY (collected_by) REFERENCES app_users(email) ON DELETE SET NULL;
alter table public.concert_incomes add constraint concert_incomes_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_incomes add constraint concert_incomes_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.concert_lineup add constraint concert_lineup_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_lineup add constraint concert_lineup_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.concert_parking add constraint concert_parking_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_parking add constraint concert_parking_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.concert_parking add constraint concert_parking_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES concert_transactions(id) ON DELETE SET NULL;
alter table public.concert_preparation add constraint concert_preparation_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_member_email_fkey FOREIGN KEY (member_email) REFERENCES app_users(email) ON DELETE CASCADE;
alter table public.concert_transactions add constraint concert_transactions_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES concerts(id) ON DELETE CASCADE;
alter table public.concert_transactions add constraint concert_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);
alter table public.concerts add constraint concerts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
alter table public.concerts add constraint concerts_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.concerts add constraint concerts_setlist_id_fkey FOREIGN KEY (setlist_id) REFERENCES setlists(id) ON DELETE SET NULL;
alter table public.concerts add constraint concerts_venue_id_fkey FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE SET NULL;
alter table public.contacts add constraint contacts_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.custom_dictionary add constraint custom_dictionary_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_users(email) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES decisions(id) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_version_id_fkey FOREIGN KEY (version_id) REFERENCES decision_versions(id) ON DELETE SET NULL;
alter table public.decision_versions add constraint decision_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.decision_versions add constraint decision_versions_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES decisions(id) ON DELETE CASCADE;
alter table public.decision_votes add constraint decision_votes_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES decisions(id) ON DELETE CASCADE;
alter table public.decision_votes add constraint decision_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.decision_votes add constraint decision_votes_version_id_fkey FOREIGN KEY (version_id) REFERENCES decision_versions(id) ON DELETE SET NULL;
alter table public.decisions add constraint decisions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.equipment add constraint equipment_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.equipment add constraint equipment_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES app_users(email);
alter table public.equipment add constraint equipment_stored_at_user_id_fkey FOREIGN KEY (stored_at_user_id) REFERENCES app_users(email);
alter table public.publication_comments add constraint publication_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES publication_comments(id) ON DELETE CASCADE;
alter table public.publication_comments add constraint publication_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_users(email);
alter table public.publication_comments add constraint publication_comments_version_id_fkey FOREIGN KEY (version_id) REFERENCES publication_versions(id) ON DELETE CASCADE;
alter table public.publication_media add constraint publication_media_version_id_fkey FOREIGN KEY (version_id) REFERENCES publication_versions(id) ON DELETE CASCADE;
alter table public.publication_versions add constraint publication_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.publication_versions add constraint publication_versions_previous_version_id_fkey FOREIGN KEY (previous_version_id) REFERENCES publication_versions(id);
alter table public.publication_versions add constraint publication_versions_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES publications(id) ON DELETE CASCADE;
alter table public.publication_votes add constraint publication_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_users(email);
alter table public.publications add constraint publications_author_id_fkey FOREIGN KEY (author_id) REFERENCES app_users(email);
alter table public.push_subscriptions add constraint push_subscriptions_app_user_email_fkey FOREIGN KEY (app_user_email) REFERENCES app_users(email) ON DELETE CASCADE;
alter table public.setlist_songs add constraint setlist_songs_setlist_id_fkey FOREIGN KEY (setlist_id) REFERENCES setlists(id) ON DELETE CASCADE;
alter table public.setlist_songs add constraint setlist_songs_song_id_fkey FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE;
alter table public.setlists add constraint setlists_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);
alter table public.venue_contacts add constraint venue_contacts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;
alter table public.venue_contacts add constraint venue_contacts_venue_id_fkey FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE;
alter table public.venues add constraint venues_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(email);

-- ----
CREATE INDEX idx_app_user_identities_email ON public.app_user_identities USING btree (email);
CREATE INDEX idx_app_users_is_active ON public.app_users USING btree (is_active);
CREATE INDEX idx_app_users_role ON public.app_users USING btree (role);
CREATE INDEX idx_concert_equipment_equipment ON public.concert_equipment USING btree (equipment_id);
CREATE INDEX idx_concert_equipment_status ON public.concert_equipment USING btree (status);
CREATE INDEX idx_concert_equipment_concert ON public.concert_equipment USING btree (concert_id);
CREATE INDEX idx_concert_equipment_concert_id ON public.concert_equipment USING btree (concert_id);
CREATE INDEX idx_concert_incomes_category ON public.concert_incomes USING btree (category);
CREATE INDEX idx_concert_incomes_concert ON public.concert_incomes USING btree (concert_id);
CREATE INDEX idx_concert_preparation_concert ON public.concert_preparation USING btree (concert_id);
CREATE INDEX idx_concert_preparation_status ON public.concert_preparation USING btree (status);
CREATE INDEX idx_preparation_member_statuses_member ON public.concert_preparation_member_statuses USING btree (member_email);
CREATE INDEX idx_preparation_member_statuses_concert ON public.concert_preparation_member_statuses USING btree (concert_id);
CREATE INDEX idx_concert_transactions_concert ON public.concert_transactions USING btree (concert_id);
CREATE UNIQUE INDEX concert_transactions_source_unique ON public.concert_transactions USING btree (concert_id, source_table, source_id) WHERE ((source_table IS NOT NULL) AND (source_id IS NOT NULL));
CREATE INDEX idx_concerts_date_start ON public.concerts USING btree (date_start);
CREATE INDEX idx_concerts_venue_id ON public.concerts USING btree (venue_id);
CREATE INDEX idx_concerts_status ON public.concerts USING btree (status);
CREATE INDEX idx_contacts_email ON public.contacts USING btree (email);
CREATE INDEX idx_equipment_sort_order ON public.equipment USING btree (sort_order);
CREATE INDEX idx_equipment_stored_at_user_id ON public.equipment USING btree (stored_at_user_id);
CREATE INDEX idx_equipment_is_active ON public.equipment USING btree (is_active);
CREATE INDEX idx_equipment_owner_type ON public.equipment USING btree (owner_type);
CREATE INDEX idx_equipment_owner_id ON public.equipment USING btree (owner_id);
CREATE INDEX idx_gmail_threads_contact_email ON public.gmail_threads USING btree (contact_email);
CREATE INDEX idx_gmail_threads_processed ON public.gmail_threads USING btree (is_processed);
CREATE INDEX idx_gmail_threads_last_date ON public.gmail_threads USING btree (last_message_date);
CREATE INDEX idx_publication_versions_publication_id ON public.publication_versions USING btree (publication_id);
CREATE INDEX idx_publications_status ON public.publications USING btree (status);
CREATE INDEX idx_push_subscriptions_user_email ON public.push_subscriptions USING btree (app_user_email);
CREATE INDEX idx_venues_city ON public.venues USING btree (city);

-- ----
CREATE OR REPLACE FUNCTION public.app_user_identities_enforce_auth_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text;
  v_confirmed timestamptz;
begin
  if tg_op = 'UPDATE' and new.auth_uid is distinct from old.auth_uid then
    raise exception 'auth_uid ne peut pas être modifié' using errcode = '42501';
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed
    from auth.users u where u.id = new.auth_uid;
  if v_email is null then
    raise exception 'Aucun compte auth.users avec e-mail pour cette identité' using errcode = '42501';
  end if;

  if v_confirmed is null then
    return null;
  end if;

  new.email := v_email;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.app_users_protect_sensitive_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.get_user_email()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select email
  from public.app_user_identities
  where auth_uid = auth.uid();
$function$
;
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Insert into app_user_identities if not exists
  INSERT INTO public.app_user_identities (auth_uid, email)
  VALUES (NEW.id, NEW.email)
  ON CONFLICT (auth_uid) DO UPDATE SET
    email = EXCLUDED.email,
    updated_at = now();
  
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.is_active_user()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.app_users
    where email = public.get_user_email()
      and is_active = true
  );
$function$
;
CREATE OR REPLACE FUNCTION public.is_admin_user()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.app_users
    where email = public.get_user_email()
      and is_active = true
      and role = 'admin'
  );
$function$
;
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$
;

-- ----
alter table public.app_settings enable row level security;
alter table public.app_user_identities enable row level security;
alter table public.app_users enable row level security;
alter table public.concert_captation enable row level security;
alter table public.concert_contacts enable row level security;
alter table public.concert_equipment enable row level security;
alter table public.concert_incomes enable row level security;
alter table public.concert_lineup enable row level security;
alter table public.concert_parking enable row level security;
alter table public.concert_preparation enable row level security;
alter table public.concert_preparation_member_statuses enable row level security;
alter table public.concert_transactions enable row level security;
alter table public.concerts enable row level security;
alter table public.contact_roles enable row level security;
alter table public.contacts enable row level security;
alter table public.custom_dictionary enable row level security;
alter table public.decision_comments enable row level security;
alter table public.decision_versions enable row level security;
alter table public.decision_votes enable row level security;
alter table public.decisions enable row level security;
alter table public.equipment enable row level security;
alter table public.gmail_threads enable row level security;
alter table public.integration_tokens enable row level security;
alter table public.publication_comments enable row level security;
alter table public.publication_media enable row level security;
alter table public.publication_versions enable row level security;
alter table public.publication_votes enable row level security;
alter table public.publications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.setlist_songs enable row level security;
alter table public.setlists enable row level security;
alter table public.songs enable row level security;
alter table public.venue_contacts enable row level security;
alter table public.venues enable row level security;

-- ----
create policy app_settings_delete on public.app_settings as permissive for delete to public using ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy app_settings_insert on public.app_settings as permissive for insert to public with check ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy app_settings_select on public.app_settings as permissive for select to public using ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true)))));
create policy app_settings_update on public.app_settings as permissive for update to public using ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy app_user_identities_insert_own on public.app_user_identities as permissive for insert to authenticated with check ((auth_uid = ( SELECT auth.uid() AS uid)));
create policy app_user_identities_select_own on public.app_user_identities as permissive for select to authenticated using ((auth_uid = ( SELECT auth.uid() AS uid)));
create policy app_user_identities_update_own on public.app_user_identities as permissive for update to authenticated using ((auth_uid = ( SELECT auth.uid() AS uid))) with check ((auth_uid = ( SELECT auth.uid() AS uid)));
create policy "Admins can manage all users" on public.app_users as permissive for all to public using (is_admin_user());
create policy "Admins can read all users" on public.app_users as permissive for select to authenticated using (is_admin_user());
create policy "Admins can update users" on public.app_users as permissive for update to authenticated using (is_admin_user()) with check (is_admin_user());
create policy "Users can read own profile" on public.app_users as permissive for select to public using ((email = ( SELECT app_user_identities.email
   FROM app_user_identities
  WHERE (app_user_identities.auth_uid = auth.uid()))));
create policy "Users can read own record by email" on public.app_users as permissive for select to public using ((email = get_user_email()));
create policy "Users can update their own profile" on public.app_users as permissive for update to authenticated using ((email = ( SELECT get_user_email() AS get_user_email))) with check ((email = ( SELECT get_user_email() AS get_user_email)));
create policy "Users can view all active users" on public.app_users as permissive for select to public using (is_active_user());
create policy app_users_select_self on public.app_users as permissive for select to authenticated using ((EXISTS ( SELECT 1
   FROM app_user_identities i
  WHERE ((i.auth_uid = auth.uid()) AND (i.email = app_users.email)))));
create policy "Active users can manage captation" on public.concert_captation as permissive for all to public using (is_active_user());
create policy "Active users can delete concert_contacts" on public.concert_contacts as permissive for delete to authenticated using (is_active_user());
create policy "Active users can insert concert_contacts" on public.concert_contacts as permissive for insert to authenticated with check (is_active_user());
create policy "Active users can read concert_contacts" on public.concert_contacts as permissive for select to authenticated using (is_active_user());
create policy "Active users can update concert_contacts" on public.concert_contacts as permissive for update to authenticated using (is_active_user()) with check (is_active_user());
create policy "Active users can read concert_equipment" on public.concert_equipment as permissive for select to authenticated using (is_active_user());
create policy "Authorized users can manage concert_equipment" on public.concert_equipment as permissive for all to authenticated using ((is_active_user() AND (is_admin_user() OR (EXISTS ( SELECT 1
   FROM equipment e
  WHERE ((e.id = concert_equipment.equipment_id) AND (((e.owner_type = 'personal'::equipment_owner_type) AND (e.owner_id = get_user_email())) OR ((e.owner_type = 'shared'::equipment_owner_type) AND (e.stored_at_user_id = get_user_email()))))))))) with check ((is_active_user() AND (is_admin_user() OR (EXISTS ( SELECT 1
   FROM equipment e
  WHERE ((e.id = concert_equipment.equipment_id) AND (((e.owner_type = 'personal'::equipment_owner_type) AND (e.owner_id = get_user_email())) OR ((e.owner_type = 'shared'::equipment_owner_type) AND (e.stored_at_user_id = get_user_email())))))))));
create policy "Active users can delete concert_incomes" on public.concert_incomes as permissive for delete to authenticated using (is_active_user());
create policy "Active users can insert concert_incomes" on public.concert_incomes as permissive for insert to authenticated with check (is_active_user());
create policy "Active users can read concert_incomes" on public.concert_incomes as permissive for select to authenticated using (is_active_user());
create policy "Active users can update concert_incomes" on public.concert_incomes as permissive for update to authenticated using (is_active_user()) with check (is_active_user());
create policy "Active users can manage lineup" on public.concert_lineup as permissive for all to public using (is_active_user());
create policy "Active users can manage parking" on public.concert_parking as permissive for all to public using (is_active_user());
create policy "Active users can manage concert_preparation" on public.concert_preparation as permissive for all to authenticated using (is_active_user()) with check (is_active_user());
create policy "Active users can manage preparation" on public.concert_preparation as permissive for all to public using (is_active_user());
create policy "Active users can read concert_preparation" on public.concert_preparation as permissive for select to authenticated using (is_active_user());
create policy "Active users can read preparation member statuses" on public.concert_preparation_member_statuses as permissive for select to authenticated using (is_active_user());
create policy "Users can manage own preparation member status" on public.concert_preparation_member_statuses as permissive for all to authenticated using ((is_active_user() AND (is_admin_user() OR (member_email = get_user_email())))) with check ((is_active_user() AND (is_admin_user() OR (member_email = get_user_email()))));
create policy "Active users can delete concert_transactions" on public.concert_transactions as permissive for delete to authenticated using (is_active_user());
create policy "Active users can insert concert_transactions" on public.concert_transactions as permissive for insert to authenticated with check (is_active_user());
create policy "Active users can read concert_transactions" on public.concert_transactions as permissive for select to authenticated using (is_active_user());
create policy "Active users can update concert_transactions" on public.concert_transactions as permissive for update to authenticated using (is_active_user()) with check (is_active_user());
create policy "Active users can insert concerts" on public.concerts as permissive for insert to public with check (is_active_user());
create policy "Active users can update concerts" on public.concerts as permissive for update to public using (is_active_user());
create policy "Active users can view concerts" on public.concerts as permissive for select to public using (is_active_user());
create policy "Admins can delete concerts" on public.concerts as permissive for delete to public using (is_admin_user());
create policy contact_roles_delete_admin on public.contact_roles as permissive for delete to public using ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy contact_roles_insert_admin on public.contact_roles as permissive for insert to public with check ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy contact_roles_select on public.contact_roles as permissive for select to public using ((auth.role() = 'authenticated'::text));
create policy contact_roles_update_admin on public.contact_roles as permissive for update to public using ((EXISTS ( SELECT 1
   FROM (app_user_identities ai
     JOIN app_users au ON ((au.email = ai.email)))
  WHERE ((ai.auth_uid = auth.uid()) AND (au.is_active = true) AND (au.role = 'admin'::user_role)))));
create policy "Active users can insert contacts" on public.contacts as permissive for insert to public with check (is_active_user());
create policy "Active users can update contacts" on public.contacts as permissive for update to public using (is_active_user());
create policy "Active users can view contacts" on public.contacts as permissive for select to public using (is_active_user());
create policy "Admins can delete contacts" on public.contacts as permissive for delete to public using (is_admin_user());
create policy "Users can manage their own dictionary" on public.custom_dictionary as permissive for all to public using ((user_id = get_user_email()));
create policy "Active users can read decision_comments" on public.decision_comments as permissive for select to public using (is_active_user());
create policy "Members can delete own decision_comments" on public.decision_comments as permissive for delete to authenticated using ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Members can insert own decision_comments" on public.decision_comments as permissive for insert to authenticated with check ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Members can update own decision_comments" on public.decision_comments as permissive for update to authenticated using ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid)))) with check ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Active users can delete decision_versions" on public.decision_versions as permissive for delete to public using (is_active_user());
create policy "Active users can insert decision_versions" on public.decision_versions as permissive for insert to public with check (is_active_user());
create policy "Active users can read decision_versions" on public.decision_versions as permissive for select to public using (is_active_user());
create policy "Active users can update decision_versions" on public.decision_versions as permissive for update to public using (is_active_user());
create policy "Active users can read decision_votes" on public.decision_votes as permissive for select to public using (is_active_user());
create policy "Members can delete own decision_votes" on public.decision_votes as permissive for delete to authenticated using ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Members can insert own decision_votes" on public.decision_votes as permissive for insert to authenticated with check ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Members can update own decision_votes" on public.decision_votes as permissive for update to authenticated using ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid)))) with check ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));
create policy "Active users can delete decisions" on public.decisions as permissive for delete to public using (is_active_user());
create policy "Active users can insert decisions" on public.decisions as permissive for insert to public with check (is_active_user());
create policy "Active users can read decisions" on public.decisions as permissive for select to public using (is_active_user());
create policy "Active users can update decisions" on public.decisions as permissive for update to public using (is_active_user());
create policy "Active users can read equipment" on public.equipment as permissive for select to authenticated using ((is_active_user() AND ((is_active = true) OR is_admin_user() OR ((owner_type = 'personal'::equipment_owner_type) AND (owner_id = get_user_email())))));
create policy "Admins can delete shared equipment" on public.equipment as permissive for delete to authenticated using ((is_admin_user() AND (owner_type = 'shared'::equipment_owner_type)));
create policy "Admins can insert shared equipment" on public.equipment as permissive for insert to authenticated with check ((is_admin_user() AND (owner_type = 'shared'::equipment_owner_type) AND (owner_id IS NULL)));
create policy "Admins can update shared equipment" on public.equipment as permissive for update to authenticated using ((is_admin_user() AND (owner_type = 'shared'::equipment_owner_type))) with check ((is_admin_user() AND (owner_type = 'shared'::equipment_owner_type)));
create policy "Users can delete own personal equipment" on public.equipment as permissive for delete to authenticated using ((is_active_user() AND (owner_type = 'personal'::equipment_owner_type) AND (owner_id = get_user_email())));
create policy "Users can insert own personal equipment" on public.equipment as permissive for insert to authenticated with check ((is_active_user() AND (owner_type = 'personal'::equipment_owner_type) AND (owner_id = get_user_email())));
create policy "Users can update own personal equipment" on public.equipment as permissive for update to authenticated using ((is_active_user() AND (owner_type = 'personal'::equipment_owner_type) AND (owner_id = get_user_email()))) with check ((is_active_user() AND (owner_type = 'personal'::equipment_owner_type) AND (owner_id = get_user_email())));
create policy "Active users can delete gmail_threads" on public.gmail_threads as permissive for delete to authenticated using (is_active_user());
create policy "Active users can insert gmail_threads" on public.gmail_threads as permissive for insert to authenticated with check (is_active_user());
create policy "Active users can manage gmail_threads" on public.gmail_threads as permissive for all to public using (is_active_user());
create policy "Active users can read gmail_threads" on public.gmail_threads as permissive for select to authenticated using (is_active_user());
create policy "Active users can update gmail_threads" on public.gmail_threads as permissive for update to authenticated using (is_active_user()) with check (is_active_user());
create policy "Service role can manage integration tokens" on public.integration_tokens as permissive for all to public using ((auth.role() = 'service_role'::text)) with check ((auth.role() = 'service_role'::text));
create policy "Active users can manage comments" on public.publication_comments as permissive for all to public using (is_active_user());
create policy "Active users can manage media" on public.publication_media as permissive for all to public using (is_active_user());
create policy "Active users can manage versions" on public.publication_versions as permissive for all to public using (is_active_user());
create policy "Active users can manage votes" on public.publication_votes as permissive for all to public using (is_active_user());
create policy "Active users can insert publications" on public.publications as permissive for insert to public with check (is_active_user());
create policy "Active users can update publications" on public.publications as permissive for update to public using (is_active_user());
create policy "Active users can view publications" on public.publications as permissive for select to public using (is_active_user());
create policy "Authors or admins can delete publications" on public.publications as permissive for delete to public using (((author_id = get_user_email()) OR is_admin_user()));
create policy "Users can manage own push_subscriptions" on public.push_subscriptions as permissive for all to authenticated using ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email())))) with check ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email()))));
create policy "Users can read own push_subscriptions" on public.push_subscriptions as permissive for select to authenticated using ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email()))));
create policy "Active users can manage setlist_songs" on public.setlist_songs as permissive for all to public using (is_active_user());
create policy "Active users can manage setlists" on public.setlists as permissive for all to public using (is_active_user());
create policy "Active users can manage songs" on public.songs as permissive for all to public using (is_active_user());
create policy "Active users can manage venue_contacts" on public.venue_contacts as permissive for all to public using (is_active_user());
create policy "Active users can insert venues" on public.venues as permissive for insert to public with check (is_active_user());
create policy "Active users can update venues" on public.venues as permissive for update to public using (is_active_user());
create policy "Active users can view venues" on public.venues as permissive for select to public using (is_active_user());
create policy "Admins can delete venues" on public.venues as permissive for delete to public using (is_admin_user());

-- ----
CREATE TRIGGER app_user_identities_enforce_auth_email BEFORE INSERT OR UPDATE ON public.app_user_identities FOR EACH ROW EXECUTE FUNCTION app_user_identities_enforce_auth_email();
CREATE TRIGGER update_app_user_identities_updated_at BEFORE UPDATE ON public.app_user_identities FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER app_users_protect_sensitive_columns BEFORE UPDATE ON public.app_users FOR EACH ROW EXECUTE FUNCTION app_users_protect_sensitive_columns();
CREATE TRIGGER update_app_users_updated_at BEFORE UPDATE ON public.app_users FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_captation_updated_at BEFORE UPDATE ON public.concert_captation FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_equipment_updated_at BEFORE UPDATE ON public.concert_equipment FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_incomes_updated_at BEFORE UPDATE ON public.concert_incomes FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_lineup_updated_at BEFORE UPDATE ON public.concert_lineup FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_parking_updated_at BEFORE UPDATE ON public.concert_parking FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_preparation_updated_at BEFORE UPDATE ON public.concert_preparation FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concert_preparation_member_statuses_updated_at BEFORE UPDATE ON public.concert_preparation_member_statuses FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_concerts_updated_at BEFORE UPDATE ON public.concerts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_contacts_updated_at BEFORE UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_custom_dictionary_updated_at BEFORE UPDATE ON public.custom_dictionary FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER decision_comments_updated_at BEFORE UPDATE ON public.decision_comments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER decision_votes_updated_at BEFORE UPDATE ON public.decision_votes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER decisions_updated_at BEFORE UPDATE ON public.decisions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER update_equipment_updated_at BEFORE UPDATE ON public.equipment FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_gmail_threads_updated_at BEFORE UPDATE ON public.gmail_threads FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_publication_comments_updated_at BEFORE UPDATE ON public.publication_comments FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_publications_updated_at BEFORE UPDATE ON public.publications FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_push_subscriptions_updated_at BEFORE UPDATE ON public.push_subscriptions FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_setlists_updated_at BEFORE UPDATE ON public.setlists FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER on_auth_user_created AFTER INSERT OR UPDATE ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();
CREATE TRIGGER update_venues_updated_at BEFORE UPDATE ON public.venues FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ----
revoke execute on function public.app_user_identities_enforce_auth_email() from public, anon, authenticated;

-- Absent du document schema-prod-20261208 mais présent en prod (BAR-6) et
-- appliqué sur la base de test (bar69_prod_baseline_3_grants) :
-- integration_tokens est réservé à service_role.
revoke all on table public.integration_tokens from anon, authenticated;
