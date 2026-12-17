import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsActivityPage } from '../SettingsActivityPage'
import type { ActivityLogEntry } from '@/lib/activity-log'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  // Titres des décisions (BAR-478) : from('decisions').select('id, title').in('id', ids).
  titles: vi.fn(),
  listAppUsers: vi.fn(),
  auth: { isAdmin: true },
}))
const from = vi.hoisted(() =>
  vi.fn((table: string) => {
    const query = {
      select: vi.fn(() => query),
      in: vi.fn((_col: string, ids: string[]) => mocks.titles(table, ids)),
    }
    return query
  })
)

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc, from } }))
vi.mock('@/lib/app-users', () => ({ listAppUsers: mocks.listAppUsers }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }))

function row(id: number, overrides: Partial<ActivityLogEntry> = {}): ActivityLogEntry {
  return {
    id,
    occurred_at: '2026-12-07T13:32:00Z',
    event_type: 'update',
    module: 'venues',
    entity_type: 'venues',
    entity_id: `v${id}`,
    label: `Salle ${id}`,
    changed_fields: ['name'],
    is_sensitive: false,
    actor_uid: 'u1',
    actor_email: 'lucas@example.com',
    actor_name: 'Lucas',
    ...overrides,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings" element={<p>Accueil paramètres</p>} />
        <Route path="/settings/activity" element={<SettingsActivityPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  )
}

function getLogCalls() {
  return mocks.rpc.mock.calls.filter(([name]) => name === 'get_activity_log').map(([, args]) => args)
}

describe('SettingsActivityPage', () => {
  beforeEach(() => {
    mocks.auth.isAdmin = true
    from.mockClear()
    mocks.titles.mockReset().mockResolvedValue({ data: [], error: null })
    mocks.rpc.mockReset()
    mocks.rpc.mockImplementation((name: string) =>
      Promise.resolve(name === 'count_activity_log' ? { data: 3, error: null } : { data: [], error: null })
    )
    mocks.listAppUsers.mockResolvedValue([
      { email: 'lucas@example.com', name: 'Lucas' },
      { email: 'marie@example.com', name: 'Marie' },
    ])
  })

  it('redirige un non-admin vers /settings sans appeler la RPC', () => {
    mocks.auth.isAdmin = false
    renderAt('/settings/activity')
    expect(screen.getByText('Accueil paramètres')).toBeInTheDocument()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('redirige vers /settings si la RPC refuse l’accès (42501)', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    renderAt('/settings/activity')
    expect(await screen.findByText('Accueil paramètres')).toBeInTheDocument()
  })

  it('affiche des filtres étiquetés et la période par défaut (7 jours)', async () => {
    renderAt('/settings/activity')
    expect(screen.getByLabelText('Rechercher dans le journal')).toBeInTheDocument()
    const period = screen.getByRole('group', { name: 'Période' })
    expect(within(period).getByRole('button', { name: '7 jours' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Filtres' })).toBeInTheDocument()
    expect(await screen.findByText(/Aucune activité enregistrée/)).toBeInTheDocument()
    expect(getLogCalls()[0]).toEqual({ p_limit: 50, p_from: expect.stringMatching(/T00:00:00\+0[12]:00$/) })
  })

  it('transmet à la RPC les filtres lus dans l’URL', async () => {
    renderAt(
      '/settings/activity?period=custom&from=2026-12-01&to=2026-12-07&type=delete&module=venues&user=lucas@example.com&sensitive=1&q=Ferrailleur'
    )
    await waitFor(() => expect(getLogCalls()).toHaveLength(1))
    expect(getLogCalls()[0]).toEqual({
      p_search: 'Ferrailleur',
      p_event_types: ['delete'],
      p_modules: ['venues'],
      p_actor_emails: ['lucas@example.com'],
      p_sensitive_only: true,
      p_from: '2026-12-01T00:00:00+01:00',
      p_to: '2026-12-08T00:00:00+01:00',
      p_limit: 50,
    })
    expect(screen.getByLabelText('Du')).toHaveValue('2026-12-01')
    expect(screen.getByLabelText('Au (inclus)')).toHaveValue('2026-12-07')
    expect(screen.getByRole('button', { name: 'Filtres, 4 actifs' })).toBeInTheDocument()
    expect(await screen.findByText('Aucun événement ne correspond à ces filtres.')).toBeInTheDocument()
  })

  it('applique les filtres de la feuille, les reflète dans l’URL et relance la RPC', async () => {
    const user = userEvent.setup()
    renderAt('/settings/activity?period=all')
    await waitFor(() => expect(getLogCalls()).toHaveLength(1))

    await user.click(screen.getByRole('button', { name: 'Filtres' }))
    const dialog = await screen.findByRole('dialog', { name: 'Filtres' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Marie' }))
    await user.click(within(dialog).getByRole('checkbox', { name: 'Suppression' }))
    await user.click(within(dialog).getByRole('checkbox', { name: 'Salles' }))
    await user.click(within(dialog).getByRole('switch', { name: 'Événements sensibles uniquement' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Afficher 3 résultats' }))

    await waitFor(() => expect(getLogCalls()).toHaveLength(2))
    expect(getLogCalls()[1]).toEqual({
      p_actor_emails: ['marie@example.com'],
      p_event_types: ['delete'],
      p_modules: ['venues'],
      p_sensitive_only: true,
      p_limit: 50,
    })
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings/activity?period=all&type=delete&module=venues&user=marie%40example.com&sensitive=1'
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filtres, 4 actifs' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Retirer le filtre Marie' }))
    await waitFor(() => expect(getLogCalls()).toHaveLength(3))
    expect(getLogCalls()[2]).not.toHaveProperty('p_actor_emails')
  })

  it('affiche les lignes, charge la suite avec le curseur et annonce la fin', async () => {
    const user = userEvent.setup()
    const firstBatch = Array.from({ length: 50 }, (_, i) => row(100 - i))
    mocks.rpc
      .mockResolvedValueOnce({ data: firstBatch, error: null })
      .mockResolvedValueOnce({ data: [row(1, { event_type: 'delete', is_sensitive: true })], error: null })
    renderAt('/settings/activity?period=all')

    expect(
      await screen.findByRole('button', { name: /Lucas a modifié la salle « Salle 100 »/ })
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Charger plus' }))

    expect(
      await screen.findByRole('button', { name: /Lucas a supprimé la salle « Salle 1 » \(sensible\)/ })
    ).toBeInTheDocument()
    expect(getLogCalls()[1]).toEqual({
      p_limit: 50,
      p_before_occurred_at: '2026-12-07T13:32:00Z',
      p_before_id: 51,
    })
    expect(screen.getByText('Début du journal atteint.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Charger plus' })).not.toBeInTheDocument()
  })

  it('ouvre le détail d’une ligne et filtre sur l’historique de l’objet', async () => {
    const user = userEvent.setup()
    mocks.rpc.mockResolvedValueOnce({ data: [row(7)], error: null })
    renderAt('/settings/activity')

    const line = await screen.findByRole('button', { name: /Salle 7/ })
    expect(line).toHaveAttribute('aria-expanded', 'false')
    await user.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Voir l’historique de cet objet' }))

    await waitFor(() => expect(getLogCalls()).toHaveLength(2))
    expect(getLogCalls()[1]).toEqual({ p_entity_type: 'venues', p_entity_id: 'v7', p_limit: 50 })
  })

  it('reflète la recherche saisie dans l’URL après le délai', async () => {
    const user = userEvent.setup()
    renderAt('/settings/activity?period=all')
    await user.type(await screen.findByLabelText('Rechercher dans le journal'), 'Salle')
    await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('q=Salle'))
    expect(screen.getByTestId('location').textContent).toContain('period=all')
    expect((screen.getByLabelText('Rechercher dans le journal') as HTMLInputElement).value).toBe('Salle')
  })

  // Recette BAR-61 : la recherche ne doit pas être réappliquée après un raccourci de la ligne dépliée.
  it('« Voir toute l’activité » efface la recherche', async () => {
    mocks.rpc.mockImplementation((name: string) =>
      Promise.resolve(name === 'count_activity_log' ? { data: 1, error: null } : { data: [row(1)], error: null })
    )
    renderAt('/settings/activity?q=Salle')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Lucas a modifié/ }))
    await user.click(await screen.findByRole('button', { name: /Voir toute l’activité de Lucas/ }))
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.getByTestId('location').textContent).not.toContain('q=')
    expect((screen.getByLabelText('Rechercher dans le journal') as HTMLInputElement).value).toBe('')
  })

  it('« Voir l’historique de cet objet » efface la recherche', async () => {
    mocks.rpc.mockImplementation((name: string) =>
      Promise.resolve(name === 'count_activity_log' ? { data: 1, error: null } : { data: [row(1)], error: null })
    )
    renderAt('/settings/activity?q=Salle')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Lucas a modifié/ }))
    await user.click(await screen.findByRole('button', { name: 'Voir l’historique de cet objet' }))
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.getByTestId('location').textContent).not.toContain('q=')
    expect((screen.getByLabelText('Rechercher dans le journal') as HTMLInputElement).value).toBe('')
    expect(getLogCalls().at(-1)).not.toHaveProperty('p_search')
  })

  it('affiche une erreur avec « Réessayer »', async () => {
    const user = userEvent.setup()
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '500', message: 'boom' } })
    renderAt('/settings/activity')

    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible de charger le journal.')
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText(/Aucune activité enregistrée/)).toBeInTheDocument()
  })
  describe('participation à un vote anonyme (BAR-478)', () => {
    // Ligne écrite par `activity_log_capture` : `entity_id` = la décision, ni libellé ni champ.
    const participation = (id: number, decisionId: string) =>
      row(id, {
        event_type: 'create',
        module: 'decisions',
        entity_type: 'decision_participations',
        entity_id: decisionId,
        label: null,
        changed_fields: null,
        actor_name: 'Léo',
        actor_email: 'leo@example.com',
      })

    it('« Léo a participé au vote anonyme « … » » : titre lu une fois par décision', async () => {
      mocks.rpc.mockImplementation((name: string) =>
        Promise.resolve(
          name === 'count_activity_log'
            ? { data: 3, error: null }
            : { data: [participation(3, 'd1'), participation(2, 'd1'), participation(1, 'd-supprimee')], error: null }
        )
      )
      mocks.titles.mockResolvedValue({ data: [{ id: 'd1', title: 'On change de batteur ?' }], error: null })
      renderAt('/settings/activity')

      expect(
        await screen.findAllByRole('button', { name: /^Léo a participé au vote anonyme « On change de batteur \? »,/ })
      ).toHaveLength(2)
      // Décision supprimée : la phrase s'arrête, sans titre.
      expect(screen.getByRole('button', { name: /^Léo a participé au vote anonyme,/ })).toBeInTheDocument()
      expect(from).toHaveBeenCalledTimes(1)
      expect(mocks.titles).toHaveBeenCalledWith('decisions', ['d1', 'd-supprimee'])
      expect(document.body.textContent).not.toMatch(/a voté/)
    })

    it('titre illisible : la phrase s’affiche sans titre ; aucune ligne de champs dans le détail', async () => {
      const user = userEvent.setup()
      mocks.rpc.mockImplementation((name: string) =>
        Promise.resolve(
          name === 'count_activity_log'
            ? { data: 1, error: null }
            : { data: [{ ...participation(1, 'd1'), changed_fields: ['voter_email'] }], error: null }
        )
      )
      mocks.titles.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
      renderAt('/settings/activity')

      const line = await screen.findByRole('button', { name: /^Léo a participé au vote anonyme,/ })
      expect(screen.queryByText(/voter_email/)).not.toBeInTheDocument()
      await user.click(line)
      expect(line).toHaveAttribute('aria-expanded', 'true')
      expect(screen.queryByText('Champs modifiés')).not.toBeInTheDocument()
      expect(screen.queryByText(/voter_email/)).not.toBeInTheDocument()
    })

    // Revue de Victor (BAR-482) : la participation n'a pas d'historique propre, on ouvre celui de la décision.
    it('« Voir l’historique de cet objet » ouvre l’historique de la décision', async () => {
      const user = userEvent.setup()
      mocks.rpc.mockResolvedValueOnce({ data: [participation(1, 'd1')], error: null })
      mocks.titles.mockResolvedValue({ data: [{ id: 'd1', title: 'On change de batteur ?' }], error: null })
      renderAt('/settings/activity')

      await user.click(await screen.findByRole('button', { name: /^Léo a participé au vote anonyme « On change/ }))
      await user.click(screen.getByRole('button', { name: 'Voir l’historique de cet objet' }))

      await waitFor(() => expect(getLogCalls()).toHaveLength(2))
      expect(getLogCalls()[1]).toEqual({ p_entity_type: 'decisions', p_entity_id: 'd1', p_limit: 50 })
      expect(screen.getByTestId('location').textContent).toContain('entity_type=decisions')
      expect(screen.getByTestId('location').textContent).not.toContain('decision_participations')
    })
  })
})
