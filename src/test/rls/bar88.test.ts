// @vitest-environment node
// Tests BAR-88 : purge planifiée du journal d'activité (rétention 12 mois).
// Vrai Postgres (PGlite) : réplique prod + BAR-6 + migration BAR-51, puis le
// script d'exploitation supabase/ops/activity_log_purge_cron.sql.
// pg_cron n'existe pas dans PGlite : on simule cron.job / cron.schedule /
// cron.unschedule et on retire le `create extension` du script, puis on
// exécute la commande planifiée telle qu'elle est enregistrée.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const BASELINE = read('supabase/tests/harness/bar6_prod_baseline.sql')
const BAR6 = read('supabase/migrations_archive/20261204190918_bar6_securite_rls.sql')
const MIGRATION = read('supabase/migrations/20261207171500_activity_log.sql')
const SCRIPT = read('supabase/ops/activity_log_purge_cron.sql').replace(/^create extension .*$/gm, '')
const ROLLBACK = read('supabase/ops/activity_log_purge_cron_rollback.sql')

// Tables métier minimales référencées par les triggers de la migration BAR-51.
const METIER = `
  create table public.venues (id uuid primary key default gen_random_uuid(), name text not null,
    email text, notes text, created_at timestamptz default now(), updated_at timestamptz default now());
  create table public.concerts (id uuid primary key default gen_random_uuid(), venue_id uuid references public.venues(id),
    date_start timestamptz, cachet integer, created_at timestamptz default now(), updated_at timestamptz default now());
  create table public.concert_lineup (id uuid primary key default gen_random_uuid(),
    concert_id uuid not null references public.concerts(id) on delete cascade, band_name text);
  create table public.contacts (id uuid primary key default gen_random_uuid(), first_name text, last_name text, email text);`

const CRON_SIMULE = `
  create schema cron;
  create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text,
    username text default current_user);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as
    $$ with d as (delete from cron.job where jobname = n returning 1) select count(*) > 0 from d $$;`

async function nouvelleBase({ avecCron = true } = {}) {
  const db = new PGlite()
  await db.exec(BASELINE)
  await db.exec(BAR6)
  await db.exec(METIER)
  await db.exec(MIGRATION)
  if (avecCron) await db.exec(CRON_SIMULE)
  return db
}

type Job = { jobname: string; schedule: string; command: string; username: string }
const taches = async (db: PGlite) => (await db.query<Job>('select * from cron.job order by jobid')).rows

// Entrées datées par rapport à now() : bornes de part et d'autre des 12 mois.
async function remplirJournal(db: PGlite) {
  await db.exec(`
    insert into public.activity_log (occurred_at, event_type, module, label) values
      (now() - interval '3 years',             'login',  'auth',   'tres-ancienne'),
      (now() - interval '12 months 1 day',     'create', 'venues', 'ancienne'),
      (now() - interval '12 months' + interval '1 day', 'update', 'venues', 'limite-conservee'),
      (now() - interval '1 month',             'delete', 'venues', 'recente'),
      (now(),                                  'logout', 'auth',   'aujourdhui');`)
}
const libelles = async (db: PGlite) =>
  (await db.query<{ label: string }>('select label from public.activity_log order by occurred_at')).rows.map(
    (r) => r.label
  )

describe('BAR-88 : purge planifiée du journal d’activité', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())
  beforeEach(async () => {
    await db.exec(ROLLBACK)
    await db.exec('truncate public.activity_log')
  })

  it('planifie une seule tâche quotidienne, idempotente, sans secret ni appel HTTP', async () => {
    await db.exec(SCRIPT)
    await db.exec(SCRIPT)
    const jobs = await taches(db)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ jobname: 'activity-log-purge', schedule: '15 3 * * *' })
    expect(jobs[0].command).toBe(`select public.purge_activity_log(interval '12 months')`)
    expect(jobs[0].command).not.toMatch(/net\.|http|vault|secret/i)
  })

  it('la commande planifiée supprime les entrées de plus de 12 mois et garde les récentes', async () => {
    await db.exec(SCRIPT)
    await remplirJournal(db)
    const [job] = await taches(db)
    const res = await db.query<{ purge_activity_log: number }>(job.command)
    expect(Number(res.rows[0].purge_activity_log)).toBe(2)
    expect(await libelles(db)).toEqual(['limite-conservee', 'recente', 'aujourdhui'])
    // Second passage : rien de plus à supprimer.
    const encore = await db.query<{ purge_activity_log: number }>(job.command)
    expect(Number(encore.rows[0].purge_activity_log)).toBe(0)
  })

  it('la commande ne passe pas sous les rôles exposés par l’API', async () => {
    await db.exec(SCRIPT)
    const [job] = await taches(db)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`)
      try {
        await expect(db.query(job.command)).rejects.toThrow(/permission denied/)
      } finally {
        await db.exec('reset role')
      }
    }
  })

  it('retour arrière : retire la tâche, relançable, ne touche pas au journal', async () => {
    await db.exec(SCRIPT)
    await remplirJournal(db)
    await db.exec(ROLLBACK)
    await db.exec(ROLLBACK)
    expect(await taches(db)).toHaveLength(0)
    expect(await libelles(db)).toHaveLength(5)
  })
})

describe('BAR-88 : garde-fous du script', () => {
  it('refuse de planifier si purge_activity_log est absente', async () => {
    const db = new PGlite()
    await db.exec(CRON_SIMULE)
    await expect(db.exec(SCRIPT)).rejects.toThrow(/purge_activity_log\(interval\) absente/)
    expect(await taches(db)).toHaveLength(0)
    await db.close()
  })

  it('retour arrière sans pg_cron installé : sans effet, sans erreur', async () => {
    const db = await nouvelleBase({ avecCron: false })
    await expect(db.exec(ROLLBACK)).resolves.toBeDefined()
    await db.close()
  }, 60_000)
})
