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
npm run supabase:migrate  # Push migrations to remote (supabase db push)
npm run supabase:gen-types  # Regenerate src/types/supabase.ts from local schema
```

**Prefer MCP tools over bash for Supabase/GitHub/GCloud operations** (see `GUIDE.md` for the full matrix). Key examples:
- DB migrations: `mcp__supabase-mcp__apply_migration` instead of `supabase migration new`
- SQL queries: `mcp__supabase-mcp__execute_sql`
- TypeScript types: `mcp__supabase-mcp__generate_typescript_types`
- After any schema change: `mcp__supabase-mcp__get_advisors(type: "security")` to check RLS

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
  migrations/   # Sequential SQL migrations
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

### Database

Supabase PostgreSQL with RLS on every table. Migration files in `supabase/migrations/` are applied in order. After any DDL change, regenerate TypeScript types and verify security advisors. Key tables: `app_users`, `app_user_identities`, `venues`, `contacts`, `concerts`, `concert_expenses`, `concert_incomes`, `concert_captation`, `concert_parking`, `concert_lineup`, `equipment`, `concert_equipment`, `concert_preparation`, `decisions`, `gmail_threads`.
