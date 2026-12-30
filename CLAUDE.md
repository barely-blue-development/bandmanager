# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev            # Start dev server (localhost:5173)
npm run build          # TypeScript check + Vite build
npm run lint           # ESLint (0 warnings allowed)
npm run lint:fix       # ESLint with auto-fix
npm run format         # Prettier write
npm run format:check   # Prettier check

npm test               # Run unit tests (Vitest)
npm run test:watch     # Vitest watch mode
npm run test:coverage  # Coverage report (target >80%)
npx vitest run src/lib/__tests__/concerts.test.ts  # Run a single test file

npm run test:e2e       # Playwright E2E (headless)
npm run test:e2e:ui    # Playwright with UI mode
npm run test:e2e:headed  # Playwright headed

# Supabase
npm run supabase:start    # Start local Supabase stack
npm run supabase:stop
npm run supabase:reset    # Reset DB + re-apply all migrations + seed
npm run supabase:migrate  # supabase db push — prod only after --dry-run pasted in the task + Hugo's written decision (see "Migration history" below)
npm run supabase:gen-types  # Regenerate src/types/supabase.ts from local schema
```

**Supabase: MCP tools read-only, every DB change through a CLI migration (BAR-1153).** Applies to the test DB and to prod alike:
- MCP / Composio `execute_sql` is **read-only**: diagnostics, checks, schema fingerprint (`schema_fingerprint.sql`). Read-only MCP tools stay fine: `list_tables`, `list_migrations`, `get_advisors(type: "security")` after any schema change, `generate_typescript_types`, logs, docs.
- **Never use the MCP `apply_migration` tool**, and never change a schema, data or the migration history through `execute_sql`.
- Every DB change = a versioned file in `supabase/migrations/` (created with `supabase migration new <name>` or by hand, unique 14-digit timestamp), reviewed in a PR, then applied with the CLI from a folder linked to the right project: `supabase db push --linked --dry-run` first, then `supabase db push --linked`. Test DB (`fjicharmrcxzngaacgke`) first, then prod (procedure in "Migration history" below).
- A rollback = a **new migration that reverses** the change: move forward, never rewrite history. The scripts in `supabase/rollback/` document the reversal; turn one into a migration if it really has to run. If only the **history** is wrong (e.g. a renumbered version whose SQL did not change), fix it with `supabase migration repair --linked`: allowed on the test DB; in prod only on Hugo's written decision on the task, with `migration list --linked` / `db push --linked --dry-run` pasted before and after.
- **No destructive direct SQL** (`DROP`, `DELETE`, `TRUNCATE`, `UPDATE` without `WHERE` sent through `execute_sql`): Supabase then opens a confirmation card for the user ("Supabase for the organization needs your input") and the work stays blocked. If a case truly can only be done that way, write it on your task with the reason, ask Tom, and group everything into a **single** card, opened only after his answer. A destructive operation on real prod data is reported to Tom on the task **before** it runs.

## Architecture

### Overall structure

```
src/
  app/          # Page-level components, one folder per route segment
  components/
    ui/         # shadcn/ui primitives (Button, Dialog, Select, …)
    features/   # Composite components (Layout, Header, MobileNav, ProtectedRoute, …)
  contexts/     # AuthContext, ThemeContext
  lib/          # Business logic and Supabase queries (one file per entity)
  types/        # supabase.ts (auto-generated — do not edit by hand)
supabase/
  migrations/   # Replayed SQL migrations: baseline 20261204190919 + later ones
  migrations_archive/  # Pre-baseline history (not replayed, kept for reference)
  seed.sql
```

### Routing

`App.tsx` defines the root `BrowserRouter` tree. All authenticated routes are wrapped in `<ProtectedRoute><Layout /></ProtectedRoute>`, which renders `<Outlet />` inside a header + mobile bottom nav shell.

Features with nested routes (concerts, contacts, equipment, decisions, venues) export a sub-router (e.g., `ConcertsRouter`) mounted under a `/*` wildcard:
```tsx
<Route path="concerts/*" element={<ConcertsPage />} />  // ConcertsPage renders ConcertsRouter
```

Admin-only routes are wrapped in a second `<ProtectedRoute requireAdmin>`.

### Authentication

`AuthContext` manages Supabase session + an `appUser` record from the `app_users` table (identified by email). The distinction:
- `user` — Supabase Auth user (id = UUID, managed by Supabase)
- `appUser` — `app_users` row (PK = email, has `role` and `is_active`)

`app_user_identities` bridges the two (auth_uid → email). On every sign-in, `AuthContext` upserts this table so RLS policies can use `auth.uid()` to look up the email.

`ProtectedRoute` redirects to `/login` if unauthenticated, or `/access-denied` if `is_active = false`.

### Supabase client (`src/lib/supabase.ts`)

The client has two important customisations applied to every request:
1. **asyncMutexLock** — serialises concurrent auth operations to prevent GoTrueClient internal state corruption (a known issue with HMR and PWA concurrent refreshes).
2. **deduplicatedFetch + fetchWithTimeout** — collapses identical concurrent GET `/rest/v1/` calls into a single request, with a 20 s hard timeout on every fetch.

In dev, the client is stored on `globalThis` to survive HMR without creating multiple instances.

### Data layer (`src/lib/`)

Each entity has its own file (`concerts.ts`, `venues.ts`, `contacts.ts`, …) that:
- Re-exports `Database['public']['Tables']['foo']['Row']` types as named types
- Provides async CRUD functions that call `supabase.from('...')`
- Has an **E2E branch**: functions check `isE2EMode()` and read/write `localStorage` instead of Supabase when `?__e2e` is present

### E2E testing pattern

E2E tests run against the real dev server with `?__e2e` appended to the URL. This activates a fake auth session (e2e@example.com, admin role) and redirects all data operations to `localStorage`. No real Supabase connection is needed for most tests. `src/lib/e2e.ts` exposes the helpers.

### Zod schemas

All form validation lives in `src/lib/validators.ts`. Forms use `react-hook-form` + `zodResolver` (implicit from usage patterns). Schemas are reused between create and update operations.

### Types

Never edit `src/types/supabase.ts` manually — regenerate with `npm run supabase:gen-types` after schema changes. All entity types in `src/lib/` derive from this generated file.

### UI conventions

- Mobile-first: primary viewport is 375 px. Bottom nav (`MobileNav`) is shown below `md:`, top header + sidebar-style navigation above.
- `components/ui/` contains shadcn/ui wrappers — extend there if primitives need customisation.
- `cn()` from `src/lib/utils.ts` (clsx + tailwind-merge) for conditional class names.
- Form dialogs follow the `*FormDialog.tsx` naming convention and are colocated with their feature page in `src/app/`.
- Fonts: Inter (text) and Outfit (headings) are self-hosted from the `@fontsource-variable/*` packages, declared in `src/fonts.css` (latin + latin-ext subsets only; latin-ext is not precached). Never load fonts or other assets from a third-party CDN such as Google Fonts: every page load would send the member's IP address to that third party (GDPR, BAR-1192).

### Database

Supabase PostgreSQL with RLS on every table. Migration files in `supabase/migrations/` are applied in order. After any DDL change, regenerate TypeScript types and verify security advisors. Key tables: `app_users`, `app_user_identities`, `venues`, `contacts`, `concerts`, `concert_expenses`, `concert_incomes`, `concert_captation`, `concert_parking`, `concert_lineup`, `equipment`, `concert_equipment`, `concert_preparation`, `decisions`, `gmail_threads`.

**Multi-group (BAR-1167 contract, BAR-1170 conditions G1–G25; schema from `20261230120000_multi_groupe_base.sql`).** One account = one group (`app_users.band_id → bands`). Every table that holds data (schemas `public` and `private`) carries `band_id uuid not null` (default `current_band_id()`, FK to `bands` ON DELETE RESTRICT, index), a RESTRICTIVE policy `band_isolation` with exactly `band_id = (select public.current_band_id())`, and the `aa_band_id_immutable` trigger (named to fire before every other BEFORE UPDATE trigger; error `band_id_immutable`, 42501). On `app_users` only, the policy's USING also lets an account read its own row (`email = (select public.get_user_email())`, so a deactivated member sees the access-denied screen); WITH CHECK stays exact (`20261230140000_multi_groupe_conditions_t.sql`). Only `bands` and `app_user_identities` have no `band_id`. A new table, unique key or foreign key that breaks these rules fails the catalog tests (`bar1169_etancheite`, `bar1168_multi_groupe`) and the migration's own final check. When writing SQL or code:
- every unique key / primary key includes `band_id` (except a primary key made of `id` alone, uuid with default or identity `generated always`, and `app_users.email`), so every `ON CONFLICT (…)` / `onConflict` lists `band_id` too;
- every foreign key between `band_id` tables (including references to `app_users(email)` and `voter_email`-like columns) is composite `(…, band_id)`;
- triggers, `security definer` functions and pg_cron write the `band_id` of the source row, never `current_band_id()` (null without a JWT); `security definer` RPCs check that each id they receive belongs to `current_band_id()`;
- `service_role` (edge functions) must always pass `band_id`: `current_band_id()` returns null for it, so an omitted `band_id` fails on `not null` (23502) instead of landing in the wrong group;
- edge functions (BAR-1172, G12–G17) never touch the raw service-role client: `requireMember(req)` returns `{ caller, db }`, where `caller.bandId` comes from the caller's active `app_users` row (found from the JWT, never from the request) and `db = forBand(admin, bandId)` (`supabase/functions/_shared/bandScope.ts`) adds `band_id = <group>` to every select/update/delete, sets `band_id` on every insert/upsert (and rejects a row that brings its own), requires `band_id` in every `onConflict`, refuses `bands` / `app_user_identities`, and only calls the RPCs listed in `BAND_RPCS` (it sets `p_band_id` itself). Scheduled functions use `listBandsForSchedule()` (`_shared/scheduler.ts`) and process groups one by one; the Slack webhook is for `barely-blue` only. `_shared/edge-band-scope.test.ts` fails if `createClient` / the service-role key appear outside `auth.ts` and `scheduler.ts`, or if a query bypasses `db`. Gmail: one token per group in `integration_tokens (band_id, 'gmail')`, OAuth `state` signed with the group (`b`) and checked on exchange. Drive: a file is served only if it sits under a root folder of the caller's group (`public.band_drive_roots`, registered in SQL with `supabase/ops/bar1172_drive_racine.sql`, never from the app) and under no root of another group; out of scope = same answer as an unshared file;
- legacy single-group tests run `supabase/tests/harness/un_groupe.sql` after the replay (fixtures default to Barely Blue); never use it in a test that checks isolation.

### Migration history (BAR-70)

`supabase/migrations/` starts with **`20261204190919_baseline_prod.sql`**: the prod schema as of 04/12/2026 (after `bar6_securite_rls`), read from the prod catalogue. The 21 older files (`00001` → `20261204190918_bar6_securite_rls`) are in `supabase/migrations_archive/`: they did not replay on an empty database (`uuid = text` in `20260127_0001`, `get_user_email()` used before being defined…) and missed prod objects (`publications*`, `setlists`, `songs`, `custom_dictionary`, `app_settings`, `contact_roles`, `app_users.color`…).

Rules:
- New migration = `supabase/migrations/YYYYMMDDHHMMSS_name.sql`, unique 14-digit version, later than every existing one. Never edit the baseline; never add files to the archive.
- Replay check (no Docker needed): `node supabase/tests/harness/replay-migrations.mjs` replays the folder on PGlite and prints the schema fingerprint (`supabase/tests/harness/schema_fingerprint.sql`, read-only catalogue query, also runnable on any Supabase project via `execute_sql`). `src/test/rls/bar70_baseline.test.ts` pins the prod fingerprint (baseline) and the test-DB fingerprint (full folder): when a new migration changes the schema, update `BASE_TEST_08_12` with the fingerprint taken on the test DB after applying it there.
- Apply on the test DB (`fjicharmrcxzngaacgke`) with the CLI only, so the recorded version is the file name: `supabase link --project-ref fjicharmrcxzngaacgke`, `supabase db push --linked --dry-run`, then `supabase db push --linked`. Never the MCP `apply_migration` tool (it records its own version and breaks the history) nor `execute_sql` for DDL/DML (BAR-1153).

**Prod history repaired on 09/12/2026 (BAR-81)**: prod `supabase_migrations.schema_migrations` now holds only `20261204190919` (`baseline_prod`). The 12 legacy rows (`00001`, truncated `20260127` … `20260608`, `20261204190918`) were removed with `supabase migration repair --status reverted`, then the baseline was recorded with `--status applied 20261204190919`. Only the history table changed: the schema fingerprint was `f65599f54f5f2ce111d30af7ef591e3d` before and after.

Deploying pending migrations to prod (`supabase db push --linked`) is no longer forbidden, but always:

```sh
# 0. Test DB first: the same migrations (same versions) are applied on fjicharmrcxzngaacgke and checked there.
supabase link --project-ref vxjavwfqbtmaqayukaan
supabase migration list --linked            # Local and Remote identical up to the last applied version, no row present only on Remote (otherwise stop)
# Fingerprint check: run supabase/tests/harness/schema_fingerprint.sql on prod (execute_sql, read-only)
# and compare with the last known prod fingerprint (latest value recorded in this section). Mismatch = stop, investigate.
supabase db push --linked --dry-run         # paste the list of migrations it would apply in the task
# then, ONLY after Hugo's written decision on that task (review circuit passed, see the rules below):
supabase db push --linked
# Re-run the fingerprint on prod and record the new value here (date + task) as the last known prod fingerprint.
```

Last known prod fingerprint: `f91d27022d3f870ec8c9c4235c8dd6b1` (1139 objects, 30/12/2026, BAR-877, decisions lot 6): prod history ends at `20261225020200`, same value as the PGlite replay of `dev` and as `BASE_TEST_08_12` on all 8 components. Rollback target: `6bcd64d341455e522a2e4f88003added` (1132 objects): identical to the previous prod fingerprint `7f914bf0ccc1efd73594710c9a71d9fe` except the `types` component, because Postgres cannot drop the enum values `majority_judgment`, `ranking` and `elimination` (unused after the rollback). Reached with a **single new migration** built from the three scripts `supabase/rollback/20261225020200_decisions_lot6_anonyme_rollback.sql`, `…020100_decisions_lot6_nominatif_rollback.sql` and `…020000_decisions_lot6_types_rollback.sql`, in that order, without their `begin;`/`commit;` lines, and pushed with the CLI; it stops without changing anything if a Mentions, Classer or Élimination decision exists. The history keeps `20261225020000` to `20261225020200` and gains the new version (BAR-1153: no history row deletion).

Rules for a prod deploy (since 24/12/2026):
- Covers: merging to `main`, `supabase db push` on prod, edge function deploys, Auth settings, non-secret Vercel variables.
- Hugo decides alone, in writing on the task, once the circuit has passed: Victor's review, Rached's validation, + Charles for auth, RLS, secrets, edge functions or personal data, and the 4 required checks green (`npm run lint`, `npx tsc --noEmit`, `npm test -- --run`, `npm run build`). No human go-ahead card; Tom is informed afterwards. Hugo may lighten the circuit (e.g. a few-line fix); he says so on the task.
- Hugo is read-only on Supabase (BAR-423): the push is run by Karim (migrations) or Jerome (releases), on Hugo's written decision.
- Never use `--include-all`. `migration repair` in prod only to fix a wrong **history** (the SQL did not change), on Hugo's written decision on the task, with `migration list --linked` and `db push --linked --dry-run` pasted before and after; anything else (schema or data) goes through a new migration (BAR-1153).
- Schema and data changes go only through `supabase db push --linked`: no MCP `apply_migration`, no writing `execute_sql`, no destructive direct SQL (see the Supabase rules at the top of this file).
- Secrets (creation, rotation, deletion) stay with the user, who enters them in the Supabase dashboard or Paperclip Secrets: never in a task, PR, commit or log. Confirmation cards imposed by the platform (e.g. Supabase before destructive SQL) are answered by the user only.
- After the push: regenerate `src/types/supabase.ts`, run the Supabase security and performance advisors.
- If prod breaks: fix forward or roll back immediately (rollback fingerprints above), then report to Tom.

### Anonymous votes — operating rules (C11, BAR-411)

Lot 5 anonymous votes promise members that nobody sees their choice **in the app**, admins included. People with technical access to the prod database could still break that promise, so these rules bind every agent (full team version: `GUIDE.md`, « Vote anonyme : règles d'exploitation »; technical limits and the prod access list: internal document `acces-prod-vote-anonyme` on task BAR-411, never in the repo):

- **Never copy real vote data out of prod** (`vxjavwfqbtmaqayukaan`), nominative or anonymous, to the test DB, a Supabase branch or a local machine: no `db dump` with data (`--data-only`, `pg_dump` without `--schema-only`), no dashboard CSV export, no seed built from prod, no query results pasted into a task or PR. Schema-only reads stay allowed (`migration list`, `supabase db dump` without `--data-only` — it dumps the schema only by default, `schema_fingerprint.sql`, advisors). Test data is always synthetic (`@bandmanager.test`).
- **Never read the anonymous-vote counter tables in prod** (non-exposed schema created by the lot 5 migration), whether the vote is open or closed, by any route: `execute_sql` (MCP or Composio), SQL editor, Table Editor, the Supabase dashboard AI assistant, psql, `pageinspect`, the planner statistics on that schema (`pg_stats`, `pg_statistic`, `pg_stats_ext`, `pg_statistic_ext_data`), which hold sample column values after an `ANALYZE`, and the cumulative statistics on that schema (`pg_stat_*_tables`, `pg_statio_*_tables`); the result published by the app (participant count only under the 3-voter threshold) is the only legitimate output. Catalogue queries (grants, triggers, `pg_publication_tables`, fingerprint — never `pg_stats`, `pg_statistic`, `pg_stats_ext`, `pg_statistic_ext_data`, `pg_stat_*_tables` or `pg_statio_*_tables` on that schema), participations and RPC error logs stay allowed; requirement for the vote RPCs (BAR-410, checked at review): no vote RPC may write a ballot value into an error message or a log. Post-deploy checks go through the UI, never through counter reads.
- **Installing the `pg_graphql` extension**, on the test DB or in prod, requires replaying lot 5 attack A2 (`POST /graphql/v1`, BAR-412 test plan) and getting Charles's sign-off **before** the extension is left enabled in prod. It is absent from both DBs (17/12). The real protection remains the C2 `REVOKE` on the counter tables, never the absence of the extension.
- If an incident seems to require touching those tables: stop and report it on the task: it needs Charles's review and Hugo's written decision.
- Never change the member-facing anonymous-vote text (BAR-407, A7) without Charles.
- When the prod access list changes (new agent, new connection, Supabase org member, plan change), tell Tom: the internal document `acces-prod-vote-anonyme` (BAR-411) must be updated. The list and the limits never go back into the repo.
- Postgres logging settings and the Data API roles' timeouts: no change without a security review.
