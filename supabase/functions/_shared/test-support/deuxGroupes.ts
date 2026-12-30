// BAR-1172 : jeu de données à deux groupes (A = Barely Blue, B = Démo) pour les
// tests multi-groupe des fonctions edge, avec les contraintes de la base
// (20261230120000_multi_groupe_base.sql) utiles à ces fonctions.
import { FakeDb, type FakeAuthUser, type FakeDbConfig, type Row } from './fakeSupabase'

export const BAND_A = 'b1ae0b1e-0000-4000-8000-000000000001' // barely-blue
export const BAND_B = 'de30de30-0000-4000-8000-00000000000b' // demo

export const ADMIN_A = 'admin@groupe-a.test'
export const MEMBRE_A = 'membre@groupe-a.test'
export const INACTIF_A = 'ancien@groupe-a.test'
export const ADMIN_B = 'admin@groupe-b.test'
export const MEMBRE_B = 'membre@groupe-b.test'

export const CONCERT_A = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'
export const CONCERT_B = '4e3c9d2f-0b5e-4f60-9c7b-2d3e4f5a6b7c'
export const VENUE_A = '5a5a5a5a-0000-4000-8000-00000000000a'
export const VENUE_B = '5b5b5b5b-0000-4000-8000-00000000000b'

export const ENDPOINT_A = 'https://fcm.googleapis.com/fcm/send/membre-a'
export const ENDPOINT_B = 'https://fcm.googleapis.com/fcm/send/membre-b'

/** Jetons de session : token → utilisateur Auth (e-mail confirmé). */
export const USERS: Record<string, FakeAuthUser> = {
  'tok-admin-a': { id: 'uid-admin-a', email: ADMIN_A, email_confirmed_at: '2026-01-01T00:00:00Z' },
  'tok-membre-a': { id: 'uid-membre-a', email: MEMBRE_A, email_confirmed_at: '2026-01-01T00:00:00Z' },
  'tok-inactif-a': { id: 'uid-inactif-a', email: INACTIF_A, email_confirmed_at: '2026-01-01T00:00:00Z' },
  'tok-admin-b': { id: 'uid-admin-b', email: ADMIN_B, email_confirmed_at: '2026-01-01T00:00:00Z' },
  'tok-membre-b': { id: 'uid-membre-b', email: MEMBRE_B, email_confirmed_at: '2026-01-01T00:00:00Z' },
  // Compte Auth confirmé sans fiche app_users.
  'tok-sans-fiche': { id: 'uid-sans-fiche', email: 'inconnu@ailleurs.test', email_confirmed_at: '2026-01-01T00:00:00Z' },
}

export const SCHEMA: FakeDbConfig = {
  tablesWithoutBand: ['bands', 'app_user_identities'],
  uniques: {
    app_users: [['email'], ['email', 'band_id']],
    concerts: [['id'], ['id', 'band_id']],
    venues: [['id'], ['id', 'band_id']],
    push_subscriptions: [['id'], ['app_user_email', 'endpoint', 'band_id']],
    concert_preparation: [['id'], ['concert_id', 'band_id']],
    concert_preparation_member_statuses: [['id'], ['concert_id', 'member_email', 'band_id']],
    integration_tokens: [['band_id', 'service']],
    app_settings: [['band_id', 'key']],
    gmail_threads: [['id'], ['band_id', 'thread_id']],
    drive_file_revisions: [['band_id', 'drive_file_id']],
    band_drive_roots: [['band_id', 'folder_id']],
  },
  foreignKeys: [
    { name: 'concerts_venue_id_fkey', table: 'concerts', cols: ['venue_id', 'band_id'], ref: 'venues', refCols: ['id', 'band_id'] },
    {
      name: 'push_subscriptions_app_user_email_fkey',
      table: 'push_subscriptions',
      cols: ['app_user_email', 'band_id'],
      ref: 'app_users',
      refCols: ['email', 'band_id'],
    },
    { table: 'concert_preparation', cols: ['concert_id', 'band_id'], ref: 'concerts', refCols: ['id', 'band_id'] },
    {
      table: 'concert_preparation_member_statuses',
      cols: ['concert_id', 'band_id'],
      ref: 'concerts',
      refCols: ['id', 'band_id'],
    },
    {
      table: 'concert_preparation_member_statuses',
      cols: ['member_email', 'band_id'],
      ref: 'app_users',
      refCols: ['email', 'band_id'],
    },
  ],
}

function sub(id: string, email: string, endpoint: string, band: string): Row {
  return {
    id,
    app_user_email: email,
    endpoint,
    expiration_time: null,
    p256dh: `B${'Pq3_-x'.repeat(14)}Ab`,
    auth: 'kL9_-mN2pQ4rS6tU8vW0xY',
    band_id: band,
  }
}

/** Données de départ : chaque groupe a ses membres, son concert, ses abonnements et son jeton Gmail. */
export function deuxGroupesTables(): Record<string, Row[]> {
  return {
    bands: [
      { id: BAND_A, slug: 'barely-blue', name: 'Barely Blue' },
      { id: BAND_B, slug: 'demo', name: 'Démo' },
    ],
    app_users: [
      { email: ADMIN_A, name: 'Admin A', role: 'admin', is_active: true, created_at: '1', band_id: BAND_A },
      { email: MEMBRE_A, name: 'Membre A', role: 'member', is_active: true, created_at: '2', band_id: BAND_A },
      { email: INACTIF_A, name: 'Ancien A', role: 'member', is_active: false, created_at: '3', band_id: BAND_A },
      { email: ADMIN_B, name: 'Admin B', role: 'admin', is_active: true, created_at: '4', band_id: BAND_B },
      { email: MEMBRE_B, name: 'Membre B', role: 'member', is_active: true, created_at: '5', band_id: BAND_B },
    ],
    venues: [
      { id: VENUE_A, name: 'Salle A', city: 'Lyon', band_id: BAND_A },
      { id: VENUE_B, name: 'Salle B', city: 'Nantes', band_id: BAND_B },
    ],
    concerts: [
      { id: CONCERT_A, date_start: '2026-12-31T20:00:00Z', status: 'confirmed', venue_id: VENUE_A, band_id: BAND_A },
      { id: CONCERT_B, date_start: '2026-12-31T20:00:00Z', status: 'confirmed', venue_id: VENUE_B, band_id: BAND_B },
    ],
    push_subscriptions: [
      sub('sub-a', MEMBRE_A, ENDPOINT_A, BAND_A),
      sub('sub-b', MEMBRE_B, ENDPOINT_B, BAND_B),
    ],
    concert_preparation: [],
    concert_preparation_member_statuses: [],
    integration_tokens: [
      {
        band_id: BAND_A,
        service: 'gmail',
        access_token: 'jeton-gmail-a',
        refresh_token: 'refresh-a',
        expires_at: 9_999_999_999_999,
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        band_id: BAND_B,
        service: 'gmail',
        access_token: 'jeton-gmail-b',
        refresh_token: 'refresh-b',
        expires_at: 9_999_999_999_999,
        updated_at: '2026-12-02T00:00:00Z',
      },
    ],
    gmail_threads: [],
    app_settings: [],
    drive_file_revisions: [],
    band_drive_roots: [],
  }
}

export function deuxGroupesDb(extra: Partial<FakeDbConfig> = {}): FakeDb {
  return new FakeDb(deuxGroupesTables(), { ...SCHEMA, ...extra })
}

/** Lignes d'une table appartenant à un groupe. */
export function rowsOf(db: FakeDb, table: string, band: string): Row[] {
  return db.rows(table).filter((r) => r.band_id === band)
}
