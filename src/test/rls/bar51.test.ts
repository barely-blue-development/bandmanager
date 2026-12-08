// @vitest-environment node
// Tests BAR-51 : journal d'activité (RLS, inaltérabilité, collecte, RPC de lecture).
// Même principe que bar6.test.ts : vrai Postgres (PGlite) avec la réplique de
// l'état prod, la migration BAR-6 puis celle de BAR-51. Ni GoTrue ni PostgREST :
// on rejoue les rôles anon / authenticated / service_role et les claims JWT.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const BASELINE = read('supabase/tests/harness/bar6_prod_baseline.sql')
const BAR6 = read('supabase/migrations_archive/20261204190918_bar6_securite_rls.sql')
const MIGRATION = read('supabase/migrations/20261207171500_activity_log.sql')
const ROLLBACK = read('supabase/rollback/20261207171500_activity_log_rollback.sql')

const U_ADMIN = '00000000-0000-0000-0000-0000000000a1'
const U_MEMBRE = '00000000-0000-0000-0000-0000000000b1'
const U_AUTRE = '00000000-0000-0000-0000-0000000000c1'
const VENUE = '00000000-0000-0000-0000-00000000f001'
const CONCERT = '00000000-0000-0000-0000-00000000c001'

// Tables métier minimales (en prod elles existent déjà) : de quoi tester la
// collecte, les cascades et le libellé court.
const METIER = `
  create table public.venues (id uuid primary key default gen_random_uuid(), name text not null,
    email text, notes text, created_at timestamptz default now(), updated_at timestamptz default now());
  create table public.concerts (id uuid primary key default gen_random_uuid(), venue_id uuid references public.venues(id),
    date_start timestamptz, cachet integer, created_at timestamptz default now(), updated_at timestamptz default now());
  create table public.concert_lineup (id uuid primary key default gen_random_uuid(),
    concert_id uuid not null references public.concerts(id) on delete cascade, band_name text);
  create table public.contacts (id uuid primary key default gen_random_uuid(), first_name text, last_name text, email text);
  do $$ declare t text; begin
    foreach t in array array['venues','concerts','concert_lineup','contacts'] loop
      execute format('alter table public.%I enable row level security', t);
      execute format('grant all on public.%I to anon, authenticated, service_role', t);
      execute format('create policy actifs on public.%I for all to authenticated using (public.is_active_user()) with check (public.is_active_user())', t);
    end loop; end $$;`

type Role = 'anon' | 'authenticated' | 'service_role'

async function as<T>(db: PGlite, role: Role, uid: string | null, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(uid ? { sub: uid, role } : { role }),
  ])
  await db.exec(`set role ${role}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

// Privilèges par défaut du schéma public sur Supabase : tout nouvel objet est
// accessible à anon / authenticated (la migration doit les retirer elle-même).
const PRIVILEGES_SUPABASE = `
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`

async function nouvelleBase({ privilegesSupabase = false } = {}) {
  const db = new PGlite()
  await db.exec(BASELINE)
  await db.exec(BAR6)
  await db.exec(METIER)
  if (privilegesSupabase) await db.exec(PRIVILEGES_SUPABASE)
  await db.exec(MIGRATION)
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('admin@t.test','Alice Admin','admin',true), ('membre@t.test','Marc Membre','member',true),
      ('autre@t.test','Olga Autre','member',true);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_ADMIN}','admin@t.test',now()), ('${U_MEMBRE}','membre@t.test',now()), ('${U_AUTRE}','autre@t.test',now());`)
  return db
}

const journal = async (db: PGlite) =>
  (await db.query<Record<string, unknown>>('select * from public.activity_log order by id')).rows

describe('BAR-51 : journal d’activité', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())
  beforeEach(async () => {
    await db.exec('truncate public.activity_log')
  })

  // ------------------------------------------------------------------ lecture
  describe('lecture réservée à l’admin', () => {
    beforeEach(async () => {
      await as(db, 'authenticated', U_MEMBRE, () =>
        db.query(`insert into public.venues (id, name) values ($1, 'Le Ferrailleur')`, [VENUE])
      )
      await db.exec('delete from public.venues')
    })

    it('admin : lit la table et la RPC', async () => {
      const t = await as(db, 'authenticated', U_ADMIN, () => db.query('select * from public.activity_log'))
      expect(t.rows).toHaveLength(1)
      const r = await as(db, 'authenticated', U_ADMIN, () =>
        db.query<{ actor_email: string; actor_name: string; label: string }>(
          'select * from public.get_activity_log()'
        )
      )
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0]).toMatchObject({
        actor_email: 'membre@t.test',
        actor_name: 'Marc Membre',
        label: 'Le Ferrailleur',
      })
    })

    it('membre : ne lit rien (table vide pour lui, RPC refusée)', async () => {
      const t = await as(db, 'authenticated', U_MEMBRE, () => db.query('select * from public.activity_log'))
      expect(t.rows).toHaveLength(0)
      await expect(
        as(db, 'authenticated', U_MEMBRE, () => db.query('select * from public.get_activity_log()'))
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        as(db, 'authenticated', U_MEMBRE, () => db.query('select public.count_activity_log()'))
      ).rejects.toMatchObject({ code: '42501' })
    })

    it('admin désactivé : ne lit plus rien', async () => {
      await db.exec(`update public.app_users set is_active = false where email = 'admin@t.test'`)
      try {
        const t = await as(db, 'authenticated', U_ADMIN, () => db.query('select * from public.activity_log'))
        expect(t.rows).toHaveLength(0)
        await expect(
          as(db, 'authenticated', U_ADMIN, () => db.query('select * from public.get_activity_log()'))
        ).rejects.toMatchObject({ code: '42501' })
      } finally {
        await db.exec(`update public.app_users set is_active = true where email = 'admin@t.test'`)
      }
    })

    it('anonyme : aucun accès', async () => {
      await expect(as(db, 'anon', null, () => db.query('select * from public.activity_log'))).rejects.toThrow(
        /permission denied/
      )
      await expect(
        as(db, 'anon', null, () => db.query('select * from public.get_activity_log()'))
      ).rejects.toThrow(/permission denied/)
    })

    it('la fonction interne de filtrage n’est pas exposée', async () => {
      await expect(
        as(db, 'authenticated', U_ADMIN, () =>
          db.query(
            'select * from public._activity_log_filtered(null,null,null,null,null,null,null,null,false)'
          )
        )
      ).rejects.toThrow(/permission denied/)
    })
  })

  // -------------------------------------------------------------- inaltérable
  describe('journal inaltérable et non forgeable', () => {
    beforeEach(async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.query(`insert into public.venues (id, name) values ($1, 'Salle A')`, [VENUE])
      )
      await db.exec('delete from public.venues')
    })

    for (const [qui, uid] of [
      ['membre', U_MEMBRE],
      ['admin', U_ADMIN],
    ] as const) {
      it(`${qui} : ni UPDATE ni DELETE`, async () => {
        await expect(
          as(db, 'authenticated', uid, () =>
            db.query(`update public.activity_log set actor_uid = $1`, [U_MEMBRE])
          )
        ).rejects.toThrow(/permission denied/)
        await expect(
          as(db, 'authenticated', uid, () => db.query('delete from public.activity_log'))
        ).rejects.toThrow(/permission denied/)
        await expect(
          as(db, 'authenticated', uid, () => db.query('truncate public.activity_log'))
        ).rejects.toThrow(/permission denied/)
        expect(await journal(db)).toHaveLength(1)
      })

      it(`${qui} : ne peut pas forger une entrée (INSERT direct refusé)`, async () => {
        await expect(
          as(db, 'authenticated', uid, () =>
            db.query(
              `insert into public.activity_log (event_type, module, actor_uid) values ('login','auth',$1)`,
              [U_AUTRE]
            )
          )
        ).rejects.toThrow(/permission denied/)
      })
    }

    it('membre : ne peut pas appeler directement les fonctions de collecte ni la purge', async () => {
      await expect(
        as(db, 'authenticated', U_MEMBRE, () => db.query("select public.purge_activity_log('1 month')"))
      ).rejects.toThrow(/permission denied/)
      expect(await journal(db)).toHaveLength(1)
    })

    it('log_sign_out : l’auteur est toujours l’appelant', async () => {
      await as(db, 'authenticated', U_MEMBRE, () => db.query('select public.log_sign_out()'))
      const rows = await journal(db)
      expect(rows.at(-1)).toMatchObject({ event_type: 'logout', module: 'auth', actor_uid: U_MEMBRE })
      await expect(as(db, 'anon', null, () => db.query('select public.log_sign_out()'))).rejects.toThrow(
        /permission denied/
      )
    })

    it('purge : service_role uniquement, garde-fou sur la durée', async () => {
      await db.exec(`update public.activity_log set occurred_at = now() - interval '13 months'`)
      const n = await as(db, 'service_role', null, () =>
        db.query<{ n: number }>('select public.purge_activity_log() as n')
      )
      expect(Number(n.rows[0].n)).toBe(1)
      await expect(
        as(db, 'service_role', null, () => db.query(`select public.purge_activity_log('1 day')`))
      ).rejects.toMatchObject({ code: '22023' })
    })
  })

  // ---------------------------------------------------------------- collecte
  describe('collecte', () => {
    afterAll(async () => {
      await db.exec('delete from public.concerts; delete from public.venues; delete from public.contacts')
    })

    it('création / modification / suppression d’une salle, avec libellé court et champs modifiés', async () => {
      await as(db, 'authenticated', U_MEMBRE, async () => {
        await db.query(
          `insert into public.venues (id, name, email) values ($1, 'Le Ferrailleur', 'prog@salle.test')`,
          [VENUE]
        )
        await db.query(`update public.venues set notes = 'secret', email = 'x@y.test' where id = $1`, [VENUE])
        await db.query(`update public.venues set updated_at = now() where id = $1`, [VENUE]) // non significatif
        await db.query(`delete from public.venues where id = $1`, [VENUE])
      })
      const rows = await journal(db)
      expect(rows.map((r) => r.event_type)).toEqual(['create', 'update', 'delete'])
      expect(rows[0]).toMatchObject({
        module: 'venues',
        entity_type: 'venues',
        entity_id: VENUE,
        label: 'Le Ferrailleur',
        actor_uid: U_MEMBRE,
        is_sensitive: false,
      })
      expect(rows[1].changed_fields).toEqual(['email', 'notes'])
      expect(rows[2].is_sensitive).toBe(true)
      // Minimisation : aucune valeur de la ligne n'est recopiée.
      expect(JSON.stringify(rows)).not.toMatch(/secret|x@y\.test|prog@salle/)
    })

    it('contacts : pas de libellé (données personnelles)', async () => {
      await as(db, 'authenticated', U_MEMBRE, () =>
        db.query(
          `insert into public.contacts (first_name, last_name, email) values ('Jean','Dupont','jd@t.test')`
        )
      )
      const [r] = await journal(db)
      expect(r).toMatchObject({ module: 'contacts', event_type: 'create', label: null })
      expect(JSON.stringify(r)).not.toMatch(/Jean|Dupont|jd@/)
    })

    it('suppression en cascade : seule l’action directe est journalisée', async () => {
      await db.exec(`insert into public.concerts (id, date_start) values ('${CONCERT}', '2026-12-12 20:00+01');
        insert into public.concert_lineup (concert_id, band_name) values ('${CONCERT}','A'), ('${CONCERT}','B');`)
      await as(db, 'authenticated', U_MEMBRE, () =>
        db.query(`delete from public.concerts where id = $1`, [CONCERT])
      )
      const rows = await journal(db)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ entity_type: 'concerts', event_type: 'delete', module: 'concerts' })
      expect(String(rows[0].label)).toMatch(/^2026-12-1[12]$/)
    })

    it('écritures du service_role (fonctions edge, cron) : non journalisées', async () => {
      await as(db, 'service_role', null, () => db.query(`insert into public.venues (name) values ('Sync')`))
      expect(await journal(db)).toHaveLength(0)
    })

    it('changement de rôle par l’admin : événement sensible sur le module users', async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.query(`update public.app_users set role = 'admin' where email = 'autre@t.test'`)
      )
      await db.exec(`update public.app_users set role = 'member' where email = 'autre@t.test'`)
      const rows = await journal(db)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        module: 'users',
        entity_id: 'autre@t.test',
        changed_fields: ['role'],
        is_sensitive: true,
        actor_uid: U_ADMIN,
      })
    })

    it('action refusée (membre qui tente de changer son rôle) : aucune entrée', async () => {
      await expect(
        as(db, 'authenticated', U_MEMBRE, () =>
          db.query(`update public.app_users set role = 'admin' where email = 'membre@t.test'`)
        )
      ).rejects.toMatchObject({ code: '42501' })
      // RLS : la ligne d'un autre membre est invisible, donc rien n'est modifié ni journalisé
      await as(db, 'authenticated', U_MEMBRE, () =>
        db.query(`delete from public.app_users where email = 'autre@t.test'`)
      )
      expect(await journal(db)).toHaveLength(0)
    })

    it('connexion : journalisée quand last_sign_in_at change, pas sur une autre mise à jour du compte', async () => {
      await db.exec(`update auth.users set last_sign_in_at = now() where id = '${U_AUTRE}'`)
      await db.exec(`update auth.users set email_confirmed_at = now() where id = '${U_AUTRE}'`)
      const rows = await journal(db)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        event_type: 'login',
        module: 'auth',
        actor_uid: U_AUTRE,
        entity_type: null,
      })
    })
  })

  // ------------------------------------------- robustesse de la connexion
  it('connexion : un échec du journal ne bloque jamais la connexion (fail-open)', async () => {
    await db.exec(`alter table public.activity_log add constraint ko check (false) not valid`)
    try {
      const r = await db.query<{ ok: boolean }>(
        `update auth.users set last_sign_in_at = now() + interval '1 minute' where id = $1
         returning last_sign_in_at is not null as ok`,
        [U_MEMBRE]
      )
      expect(r.rows).toEqual([{ ok: true }])
      expect(await journal(db)).toHaveLength(0)
    } finally {
      await db.exec('alter table public.activity_log drop constraint ko')
    }
  })

  it('action métier : un échec du journal refuse l’action (fail-closed)', async () => {
    await db.exec(`alter table public.activity_log add constraint ko check (false) not valid`)
    try {
      await expect(
        as(db, 'authenticated', U_MEMBRE, () => db.query(`insert into public.venues (name) values ('Refusée')`))
      ).rejects.toThrow(/ko/)
      expect((await db.query(`select 1 from public.venues where name = 'Refusée'`)).rows).toHaveLength(0)
    } finally {
      await db.exec('alter table public.activity_log drop constraint ko')
    }
  })

  // ------------------------------------------------------------ RPC filtres
  describe('RPC get_activity_log / count_activity_log', () => {
    beforeEach(async () => {
      await db.exec(`
        insert into public.activity_log (occurred_at, event_type, module, entity_type, entity_id, label, is_sensitive, actor_uid) values
          ('2026-12-01 10:00+00','login','auth',null,null,null,false,'${U_MEMBRE}'),
          ('2026-12-02 10:00+00','create','venues','venues','v1','Le Ferrailleur',false,'${U_MEMBRE}'),
          ('2026-12-03 10:00+00','update','venues','venues','v1','Le Ferrailleur',false,'${U_AUTRE}'),
          ('2026-12-04 10:00+00','delete','equipment','equipment','e1','Ampli 100%',true,'${U_AUTRE}'),
          ('2026-12-05 10:00+00','login','auth',null,null,null,false,'${U_ADMIN}');`)
    })
    const rpc = (sql: string, params: unknown[] = []) =>
      as(db, 'authenticated', U_ADMIN, () => db.query<Record<string, unknown>>(sql, params)).then(
        (r) => r.rows
      )

    it('ordre antéchronologique et pagination par curseur (occurred_at, id)', async () => {
      const p1 = await rpc('select * from public.get_activity_log(p_limit => 2)')
      expect(p1.map((r) => r.label ?? r.event_type)).toEqual(['login', 'Ampli 100%'])
      const last = p1.at(-1)!
      const p2 = await rpc(
        'select * from public.get_activity_log(p_before_occurred_at => $1, p_before_id => $2, p_limit => 2)',
        [last.occurred_at, last.id]
      )
      expect(p2.map((r) => r.event_type)).toEqual(['update', 'create'])
    })

    it('filtres : utilisateur (e-mail), type, module, entité, dates, recherche, sensibles', async () => {
      expect(
        await rpc(`select id from public.get_activity_log(p_actor_emails => array['AUTRE@t.test'])`)
      ).toHaveLength(2)
      expect(
        await rpc(`select id from public.get_activity_log(p_event_types => array['login'])`)
      ).toHaveLength(2)
      expect(
        await rpc(`select id from public.get_activity_log(p_modules => array['venues','equipment'])`)
      ).toHaveLength(3)
      expect(
        await rpc(`select id from public.get_activity_log(p_entity_type => 'venues', p_entity_id => 'v1')`)
      ).toHaveLength(2)
      expect(
        await rpc(`select id from public.get_activity_log(p_from => '2026-12-02', p_to => '2026-12-04')`)
      ).toHaveLength(2)
      expect(await rpc(`select id from public.get_activity_log(p_search => 'ferrAILLEUR')`)).toHaveLength(2)
      // % et _ sont pris littéralement
      expect(await rpc(`select id from public.get_activity_log(p_search => '100%')`)).toHaveLength(1)
      expect(await rpc(`select id from public.get_activity_log(p_search => '%')`)).toHaveLength(1)
      expect(await rpc(`select id from public.get_activity_log(p_sensitive_only => true)`)).toHaveLength(1)
      const [{ n }] = await rpc(
        `select public.count_activity_log(p_actor_emails => array['membre@t.test']) as n`
      )
      expect(Number(n)).toBe(2)
    })

    it('limite plafonnée à 200, minimum 1', async () => {
      expect(await rpc('select id from public.get_activity_log(p_limit => 0)')).toHaveLength(1)
      expect(await rpc('select id from public.get_activity_log(p_limit => 100000)')).toHaveLength(5)
    })
  })
})

describe('BAR-51 : retour arrière', () => {
  it('le script de rollback supprime proprement le journal et ses triggers', async () => {
    const db = await nouvelleBase()
    await db.exec(ROLLBACK)
    const r = await db.query(
      `select (select count(*) from pg_trigger where tgname in ('activity_log_capture_ins','zz_activity_log_capture_mod','activity_log_sign_in'))::int as trig,
              to_regclass('public.activity_log') is null as table_absente`
    )
    expect(r.rows[0]).toEqual({ trig: 0, table_absente: true })
    // l'application reste fonctionnelle
    await as(db, 'authenticated', U_MEMBRE, () => db.query(`insert into public.venues (name) values ('X')`))
    await db.exec(`update auth.users set last_sign_in_at = now()`)
    await db.close()
  }, 60_000)
})

describe('BAR-51 : privilèges par défaut de Supabase', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase({ privilegesSupabase: true })
  }, 60_000)
  afterAll(() => db.close())

  for (const role of ['authenticated', 'anon'] as const) {
    it(`${role} : ni nextval ni setval sur la séquence du journal`, async () => {
      const uid = role === 'anon' ? null : U_MEMBRE
      await expect(
        as(db, role, uid, () => db.query(`select nextval('public.activity_log_id_seq')`))
      ).rejects.toThrow(/permission denied/)
      await expect(
        as(db, role, uid, () => db.query(`select setval('public.activity_log_id_seq', 1, false)`))
      ).rejects.toThrow(/permission denied/)
    })
  }

  it('la table, la purge et la fonction interne restent fermées malgré les droits par défaut', async () => {
    await expect(
      as(db, 'authenticated', U_MEMBRE, () =>
        db.query(`insert into public.activity_log (event_type, module) values ('login','auth')`)
      )
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(db, 'authenticated', U_ADMIN, () => db.query('delete from public.activity_log'))
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(db, 'authenticated', U_MEMBRE, () => db.query(`select public.purge_activity_log('1 month')`))
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(db, 'authenticated', U_ADMIN, () =>
        db.query('select * from public._activity_log_filtered(null,null,null,null,null,null,null,null,false)')
      )
    ).rejects.toThrow(/permission denied/)
  })

  it('la journalisation fonctionne toujours (insert via trigger security definer)', async () => {
    await as(db, 'authenticated', U_MEMBRE, () => db.query(`insert into public.venues (name) values ('Y')`))
    await db.exec(`update auth.users set last_sign_in_at = now() where id = '${U_MEMBRE}'`)
    expect((await journal(db)).map((r) => r.event_type)).toEqual(['create', 'login'])
  })
})
