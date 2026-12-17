import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpcMock = vi.hoisted(() => vi.fn())
// Lecture des titres de décisions (BAR-478) : from().select().in(), qu'on peut attendre.
const titles = vi.hoisted(() => ({ current: { data: null as unknown, error: null as unknown } }))
const fromMock = vi.hoisted(() =>
  vi.fn(() => {
    const query = {
      select: vi.fn(() => query),
      in: vi.fn(() => query),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(titles.current).then(resolve, reject),
    }
    return query
  })
)
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: rpcMock, from: fromMock } }))

import {
  activityHistoryTarget,
  ActivityLogAccessDeniedError,
  buildActivityLogArgs,
  countActivityLog,
  dayHeading,
  DEFAULT_ACTIVITY_FILTERS,
  describeActivity,
  fetchActivityDecisionTitles,
  fetchActivityLog,
  filtersFromSearchParams,
  filtersToSearchParams,
  formatActivityDateTime,
  formatActivityTime,
  groupByParisDay,
  parisStartOfDayIso,
  parisYmd,
  participationDecisionIds,
  periodBounds,
  type ActivityFilters,
  type ActivityLogEntry,
} from '../activity-log'

function entry(overrides: Partial<ActivityLogEntry> = {}): ActivityLogEntry {
  return {
    id: 1,
    occurred_at: '2026-12-07T13:32:00Z',
    event_type: 'update',
    module: 'venues',
    entity_type: 'venues',
    entity_id: 'v1',
    label: 'Le Ferrailleur',
    changed_fields: ['name', 'city'],
    is_sensitive: false,
    actor_uid: 'u1',
    actor_email: 'lucas@example.com',
    actor_name: 'Lucas',
    ...overrides,
  }
}

const filters = (patch: Partial<ActivityFilters> = {}): ActivityFilters => ({
  ...DEFAULT_ACTIVITY_FILTERS,
  ...patch,
})

describe('dates calendaires Europe/Paris', () => {
  it('calcule minuit de Paris en heure d’hiver et d’été', () => {
    expect(parisStartOfDayIso('2026-12-07')).toBe('2026-12-07T00:00:00+01:00')
    expect(parisStartOfDayIso('2026-07-14')).toBe('2026-07-14T00:00:00+02:00')
    // Jours de changement d'heure : minuit est encore à l'ancien décalage.
    expect(parisStartOfDayIso('2026-03-29')).toBe('2026-03-29T00:00:00+01:00')
    expect(parisStartOfDayIso('2026-10-25')).toBe('2026-10-25T00:00:00+02:00')
  })

  it('prend le jour de Paris, pas le jour UTC', () => {
    // 23h30 UTC le 7 = 00h30 le 8 à Paris.
    expect(parisYmd(new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
  })

  it('borne les périodes sur des jours de Paris (to exclu → lendemain)', () => {
    const now = new Date('2026-12-07T23:30:00Z') // 8 déc. à Paris
    expect(periodBounds({ period: 'today', from: '', to: '' }, now)).toEqual({
      from: '2026-12-08T00:00:00+01:00',
    })
    expect(periodBounds({ period: '7d', from: '', to: '' }, now)).toEqual({
      from: '2026-12-02T00:00:00+01:00',
    })
    expect(periodBounds({ period: '30d', from: '', to: '' }, now)).toEqual({
      from: '2026-11-09T00:00:00+01:00',
    })
    expect(periodBounds({ period: 'all', from: '', to: '' }, now)).toEqual({})
    expect(periodBounds({ period: 'custom', from: '2026-10-24', to: '2026-10-25' }, now)).toEqual({
      from: '2026-10-24T00:00:00+02:00',
      to: '2026-10-26T00:00:00+01:00',
    })
    expect(periodBounds({ period: 'custom', from: 'n’importe quoi', to: '' }, now)).toEqual({})
  })

  it('affiche l’heure de Paris et les en-têtes de jour', () => {
    expect(formatActivityTime('2026-12-07T13:32:00Z')).toBe('14:32')
    const now = new Date('2026-12-07T10:00:00Z')
    expect(dayHeading('2026-12-07', now)).toBe("Aujourd'hui")
    expect(dayHeading('2026-12-06', now)).toBe('Hier')
    expect(dayHeading('2026-11-30', now)).toBe('lun. 30 nov.')
  })

  it('indique le décalage dans le détail pour lever l’ambiguïté du changement d’heure', () => {
    const first = formatActivityDateTime('2026-10-25T00:30:00Z')
    const second = formatActivityDateTime('2026-10-25T01:30:00Z')
    expect(first).toContain('02:30:00 UTC+2')
    expect(second).toContain('02:30:00 UTC+1')
  })

  it('regroupe par jour de Paris', () => {
    const groups = groupByParisDay([
      entry({ id: 3, occurred_at: '2026-12-07T23:30:00Z' }),
      entry({ id: 2, occurred_at: '2026-12-07T10:00:00Z' }),
      entry({ id: 1, occurred_at: '2026-12-06T23:01:00Z' }), // 00h01 le 7 à Paris,
    ])
    expect(groups.map((g) => [g.day, g.entries.map((e) => e.id)])).toEqual([
      ['2026-12-08', [3]],
      ['2026-12-07', [2, 1]],
    ])
  })
})

describe('filtres ⇄ URL', () => {
  it('fait l’aller-retour et ignore les valeurs inconnues', () => {
    const f = filters({
      search: 'Ferrailleur',
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-07',
      eventTypes: ['update', 'delete'],
      modules: ['venues'],
      users: ['lucas@example.com'],
      sensitiveOnly: true,
      entityType: 'venues',
      entityId: 'v1',
    })
    expect(filtersFromSearchParams(filtersToSearchParams(f))).toEqual(f)
    expect(filtersFromSearchParams(new URLSearchParams('type=update,hack&module=x&period=zzz'))).toEqual(
      filters({ eventTypes: ['update'] })
    )
  })

  it('garde une URL vide pour les filtres par défaut', () => {
    expect(filtersToSearchParams(DEFAULT_ACTIVITY_FILTERS).toString()).toBe('')
  })
})

describe('paramètres RPC', () => {
  const now = new Date('2026-12-07T10:00:00Z')

  it('n’envoie que les filtres renseignés', () => {
    expect(buildActivityLogArgs(filters({ period: 'all' }), now)).toEqual({})
    expect(
      buildActivityLogArgs(
        filters({
          search: '  salle ',
          eventTypes: ['delete'],
          modules: ['venues', 'concerts'],
          users: ['a@b.c'],
          sensitiveOnly: true,
          entityType: 'venues',
          entityId: 'v1',
        }),
        now
      )
    ).toEqual({
      p_search: 'salle',
      p_event_types: ['delete'],
      p_modules: ['venues', 'concerts'],
      p_actor_emails: ['a@b.c'],
      p_sensitive_only: true,
      p_entity_type: 'venues',
      p_entity_id: 'v1',
      p_from: '2026-12-01T00:00:00+01:00',
    })
  })

  beforeEach(() => rpcMock.mockReset())

  it('passe le curseur et la limite à get_activity_log', async () => {
    rpcMock.mockResolvedValue({ data: [entry()], error: null })
    const rows = await fetchActivityLog(filters({ period: 'all' }), {
      cursor: { occurredAt: '2026-12-07T13:32:00Z', id: 42 },
    })
    expect(rows).toHaveLength(1)
    expect(rpcMock).toHaveBeenCalledWith('get_activity_log', {
      p_limit: 50,
      p_before_occurred_at: '2026-12-07T13:32:00Z',
      p_before_id: 42,
    })
  })

  it('traduit 42501 en accès refusé', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    await expect(fetchActivityLog(filters())).rejects.toBeInstanceOf(ActivityLogAccessDeniedError)
    await expect(countActivityLog(filters())).rejects.toBeInstanceOf(ActivityLogAccessDeniedError)
  })

  it('compte avec count_activity_log sans curseur ni limite', async () => {
    rpcMock.mockResolvedValue({ data: 12, error: null })
    await expect(countActivityLog(filters({ period: 'all', modules: ['venues'] }))).resolves.toBe(12)
    expect(rpcMock).toHaveBeenCalledWith('count_activity_log', { p_modules: ['venues'] })
  })
})

describe('phrases', () => {
  it('écrit en langage naturel, sans code technique', () => {
    expect(describeActivity(entry())).toBe('Lucas a modifié la salle « Le Ferrailleur »')
    expect(describeActivity(entry({ event_type: 'delete', entity_type: 'contacts', label: null }))).toBe(
      'Lucas a supprimé un contact'
    )
    expect(describeActivity(entry({ event_type: 'login', actor_name: null, actor_email: null }))).toBe(
      'Compte supprimé s’est connecté·e'
    )
  })
})

describe('participation à un vote anonyme (BAR-478, phrase validée par Charles, BAR-479 §3.1)', () => {
  // Ligne telle que l'écrit `activity_log_capture` : `entity_id` = la décision, ni libellé ni champ.
  const participation = (patch: Partial<ActivityLogEntry> = {}) =>
    entry({
      event_type: 'create',
      module: 'decisions',
      entity_type: 'decision_participations',
      entity_id: 'd1',
      label: null,
      changed_fields: null,
      actor_name: 'Léo',
      actor_email: 'leo@example.com',
      ...patch,
    })
  const TITRES = new Map([['d1', 'On change de batteur ?']])

  it('l’auteur et le titre de la décision, résolu depuis `entity_id`', () => {
    expect(describeActivity(participation(), TITRES)).toBe('Léo a participé au vote anonyme « On change de batteur ? »')
  })

  it('sans titre lisible (décision supprimée, lecture en échec) : la phrase s’affiche sans titre', () => {
    expect(describeActivity(participation())).toBe('Léo a participé au vote anonyme')
    expect(describeActivity(participation({ entity_id: 'autre' }), TITRES)).toBe('Léo a participé au vote anonyme')
    expect(describeActivity(participation({ entity_id: null }), TITRES)).toBe('Léo a participé au vote anonyme')
  })

  it('rien d’autre que l’auteur et le titre : ni libellé, ni champ, jamais « a voté »', () => {
    const phrase = describeActivity(participation({ label: 'Pour', changed_fields: ['vote'] }), TITRES)
    expect(phrase).toBe('Léo a participé au vote anonyme « On change de batteur ? »')
    expect(phrase).not.toMatch(/a voté|Pour/)
  })

  it('décisions à lire : une fois chacune, seulement pour les participations', () => {
    const rows = [
      participation({ id: 1 }),
      participation({ id: 2, entity_id: 'd2' }),
      participation({ id: 3 }),
      entry({ id: 4, entity_type: 'decisions', entity_id: 'd3' }),
      participation({ id: 5, entity_id: null }),
    ]
    expect(participationDecisionIds(rows)).toEqual(['d1', 'd2'])
  })

  it('« Voir l’historique de cet objet » : la décision pour une participation, l’objet lui-même sinon', () => {
    expect(activityHistoryTarget(participation())).toEqual({ entityType: 'decisions', entityId: 'd1' })
    expect(activityHistoryTarget(entry())).toEqual({ entityType: 'venues', entityId: 'v1' })
    expect(activityHistoryTarget(participation({ entity_id: null }))).toBeNull()
    expect(activityHistoryTarget(entry({ entity_type: null }))).toBeNull()
  })

  it('lit seulement l’identifiant et le titre des décisions demandées', async () => {
    fromMock.mockClear()
    titles.current = { data: [{ id: 'd1', title: 'On change de batteur ?' }], error: null }
    const map = await fetchActivityDecisionTitles(['d1', 'd2'])
    expect(map).toEqual(new Map([['d1', 'On change de batteur ?']]))
    expect(fromMock).toHaveBeenCalledWith('decisions')
    const query = fromMock.mock.results[0].value as { select: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn> }
    expect(query.select).toHaveBeenCalledWith('id, title')
    expect(query.in).toHaveBeenCalledWith('id', ['d1', 'd2'])
  })

  it('aucune lecture sans décision à résoudre ; une erreur remonte à l’appelant', async () => {
    fromMock.mockClear()
    await expect(fetchActivityDecisionTitles([])).resolves.toEqual(new Map())
    expect(fromMock).not.toHaveBeenCalled()
    titles.current = { data: null, error: { code: '42501', message: 'denied' } }
    await expect(fetchActivityDecisionTitles(['d1'])).rejects.toMatchObject({ code: '42501' })
  })
})
