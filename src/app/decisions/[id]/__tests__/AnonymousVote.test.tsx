import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { Decision, DecisionResult, DecisionVersion } from '@/lib/decisions'
import type { DecisionOption } from '@/lib/decision-systems'
import { ANONYMOUS_NOTICE, ANONYMOUS_OFFLINE_MESSAGE, CLOSING_LABELS } from '@/app/decisions/decision-ui'

/**
 * Lot 5 (BAR-413) : fiche d'une décision anonyme, de bout en bout dans l'écran. Seules les
 * lectures et l'appel réseau sont simulés : `castAnonymousBallot` et la lecture des
 * participations passent par le vrai code, jusqu'au faux client Supabase (C9).
 */

const ME = 'ines@example.com'
const MEMBERS = [
  { email: ME, name: 'Inès', authUids: ['uid-ines'] },
  { email: 'leo@example.com', name: 'Léo', authUids: ['uid-leo'] },
  { email: 'max@example.com', name: 'Max', authUids: ['uid-max'] },
  { email: 'nina@example.com', name: 'Nina', authUids: ['uid-nina'] },
  { email: 'sam@example.com', name: 'Sam', authUids: ['uid-sam'] },
]

// --- Faux client Supabase : la RPC de vote et la table des participations ---
const db = vi.hoisted(() => ({ participations: [] as { decision_id: string; voter_email: string; created_at: string }[] }))
const rpcMock = vi.hoisted(() => vi.fn())
const participationReads = vi.hoisted(() => ({ fail: 0 }))
const fromMock = vi.hoisted(() =>
  vi.fn((table: string) => {
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn((_col: string, value: string) => {
        if (table !== 'decision_participations') return Promise.resolve({ data: [], error: null })
        if (participationReads.fail > 0) {
          participationReads.fail -= 1
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        return Promise.resolve({ data: db.participations.filter((p) => p.decision_id === value), error: null })
      }),
    }
    return chain
  })
)
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: rpcMock, from: fromMock } }))

const toast = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-toast', () => ({ toast: (...a: unknown[]) => toast(...a), useToast: () => ({ toasts: [] }) }))

const auth = vi.hoisted(() => ({
  user: { id: 'uid-ines' } as { id: string },
  appUser: { email: 'ines@example.com', name: 'Inès' },
  isAdmin: false,
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

const getDecision = vi.fn()
const getDecisionResult = vi.fn()
const closeDecision = vi.fn()
let versions: DecisionVersion[] = []
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  getDecision: (...a: unknown[]) => getDecision(...a),
  getDecisionResult: (...a: unknown[]) => getDecisionResult(...a),
  closeDecision: (...a: unknown[]) => closeDecision(...a),
  listDecisionVersions: () => Promise.resolve(versions),
  // Une décision anonyme n'a jamais de vote nominatif (BAR-410 §7).
  listDecisionVotes: () => Promise.resolve([]),
  listDecisionVoteHistory: () => Promise.resolve([]),
  listDecisionComments: () => Promise.resolve([]),
}))
vi.mock('@/lib/app-users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-users')>()),
  listAppUsersWithAuthUid: () => Promise.resolve([]),
  // Non-admin : la correspondance compte → membre n'est pas complète, la participation l'est.
  listActiveMembers: () => Promise.resolve({ members: MEMBERS, identitiesComplete: false }),
}))
let options: DecisionOption[] = []
vi.mock('@/lib/decision-systems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-systems')>()),
  listDecisionOptions: () => Promise.resolve(options),
}))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import DecisionDetailPage from '@/app/decisions/[id]/DecisionDetailPage'

const TITLE = 'On change de batteur ?'
/** Valeur repère (E2E 7 de Rached) : elle ne doit plus apparaître nulle part une fois le vote parti. */
const MARKER = 'Repère-7Q'

function anonymousDecision(patch: Partial<Decision> = {}): Decision {
  return {
    id: 'd1',
    title: TITLE,
    description: null,
    template_type: 'binary',
    subject: 'question',
    vote_system: 'approve_reject',
    privacy: 'anonymous',
    auto_close_when_all_voted: false,
    allow_multiple: false,
    client_request_id: null,
    status: 'open',
    created_by: 'uid-paul',
    deadline: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...patch,
  } as Decision
}

const version = (id: string, n: number) =>
  ({ id, decision_id: 'd1', version_number: n, is_active: true, created_at: '2026-12-01T10:00:00Z' }) as DecisionVersion

const option = (i: number, patch: Partial<DecisionOption> = {}): DecisionOption => ({
  id: `opt-${i}`,
  decision_id: 'd1',
  version_id: 'v1',
  position: i,
  label: `Option ${i}`,
  date_at: null,
  ...patch,
})

const participation = (email: string) => ({ decision_id: 'd1', voter_email: email, created_at: '2026-12-02T09:00:00Z' })

function closedResult(patch: Partial<DecisionResult>): DecisionResult {
  return {
    decision_id: 'd1',
    version_id: 'v1',
    version_number: 1,
    vote_system: 'approve_reject',
    verdict: 'adopted',
    tally: { approve: 2, reject: 1, abstain: 0 },
    voters_count: 3,
    active_members_count: 5,
    non_voters_count: 2,
    closed_at: '2026-12-20T19:00:00Z',
    close_reason: 'auto_deadline',
    closed_by: null,
    migrated: false,
    privacy: 'anonymous',
    created_at: '2026-12-20T19:00:00Z',
    ...patch,
  }
}

async function renderPage(decision: Decision) {
  getDecision.mockResolvedValue(decision)
  render(
    <MemoryRouter initialEntries={['/decisions/d1']}>
      <Routes>
        <Route path="/decisions/:id" element={<DecisionDetailPage />} />
      </Routes>
    </MemoryRouter>
  )
  await screen.findByRole('heading', { name: decision.title })
  // Participation (lecture séparée) : la fiche est prête quand le compteur est affiché.
  await screen.findByTestId('participation-count')
}

const submit = () => screen.getByTestId('ballot-submit')
const sheet = () => screen.queryByTestId('anonymous-confirm-sheet')
const FORBIDDEN = /totalement anonyme|impossible à retrouver/i

let consoleSpies: ReturnType<typeof vi.spyOn>[] = []
let setItem: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  db.participations = []
  participationReads.fail = 0
  rpcMock.mockReset().mockResolvedValue({ data: null, error: null })
  fromMock.mockClear()
  toast.mockReset()
  auth.user = { id: 'uid-ines' }
  auth.isAdmin = false
  getDecision.mockReset()
  getDecisionResult.mockReset().mockResolvedValue(null)
  closeDecision.mockReset()
  versions = [version('v1', 1)]
  options = []
  window.localStorage.clear()
  window.sessionStorage.clear()
  setItem = vi.spyOn(Storage.prototype, 'setItem')
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m))
})
// Seulement nos espions : `vi.restoreAllMocks()` casserait les faux `ResizeObserver` de src/test/setup.ts.
const onlineSpies: ReturnType<typeof vi.spyOn>[] = []
function setOnline(online: boolean) {
  onlineSpies.push(vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online))
}
afterEach(() => {
  for (const spy of [setItem, ...consoleSpies, ...onlineSpies.splice(0)]) spy.mockRestore()
})

/** C9 : aucune sortie (toast, console, stockage) ne contient la valeur. */
function expectNoTrace(...values: string[]) {
  const outputs = [
    ...toast.mock.calls,
    ...consoleSpies.flatMap((s) => s.mock.calls),
    ...setItem.mock.calls,
  ].map((args) => JSON.stringify(args, (_k, v) => (v instanceof Error ? v.message : v)))
  for (const value of values) {
    for (const out of outputs) expect(out).not.toContain(value)
  }
}

describe('Vote anonyme — fiche ouverte, avant le vote (BAR-413, S1)', () => {
  it('bandeau mot pour mot, badges Anonyme, avertissement avant l’envoi, aucun résultat provisoire', async () => {
    await renderPage(anonymousDecision())
    expect(screen.getByTestId('anonymous-notice').textContent).toBe(ANONYMOUS_NOTICE)
    expect(screen.getByTestId('anonymous-notice')).toHaveAttribute('role', 'note')
    const badges = screen.getAllByTestId('decision-privacy')
    // En-tête et bulletin.
    expect(badges).toHaveLength(2)
    for (const badge of badges) {
      expect(badge).toHaveAttribute('data-privacy', 'anonymous')
      expect(badge).toHaveTextContent('Anonyme')
    }
    expect(screen.getByTestId('anonymous-final-hint')).toHaveTextContent('Une fois envoyé, ton vote ne pourra plus être modifié.')
    expect(submit()).toHaveTextContent('Valider mon vote')
    expect(submit()).toHaveAttribute('aria-disabled', 'true')
    expect(submit()).toHaveAccessibleDescription('Une fois envoyé, ton vote ne pourra plus être modifié.')
    // Participation publique, résultat caché : pas de « Résultats provisoires ».
    expect(screen.getByTestId('participation-count')).toHaveTextContent('0/5 ont voté')
    const pending = screen.getByTestId('anonymous-result-pending')
    expect(pending).toHaveTextContent('Résultat affiché après la clôture.')
    expect(pending).toHaveTextContent("Il faut au moins 3 votants pour qu'un résultat soit publié.")
    expect(screen.queryByText(/Résultats provisoires/)).toBeNull()
    expect(screen.getByTestId('comment-anonymous-hint')).toHaveTextContent('Les commentaires restent signés.')
    expect(screen.getByRole('textbox', { name: 'Ajouter un commentaire' })).toHaveAccessibleDescription(
      'Les commentaires restent signés.'
    )
    expect(document.body.textContent).not.toMatch(FORBIDDEN)
  })

  /** Lignes de l'encadré « Résultat affiché après la clôture. », dans l'ordre, insécables lues comme des espaces. */
  const pendingLines = () =>
    Array.from(screen.getByTestId('anonymous-result-pending').querySelectorAll('p'), (p) => p.textContent?.replace(/\u00a0/g, ' '))

  it('ligne d’aide sur l’unanimité juste sous « Résultat affiché après la clôture. », la ligne du seuil en dernier (BAR-497)', async () => {
    await renderPage(anonymousDecision())
    expect(pendingLines()).toEqual([
      'Résultat affiché après la clôture.',
      'Le résultat est un décompte : si tout le monde vote pareil, chacun le verra.',
      "Il faut au moins 3 votants pour qu'un résultat soit publié.",
    ])
  })

  it('la ligne du seuil disparaît dès le 3e vote, sans compte à rebours ; la ligne d’aide reste', async () => {
    db.participations = ['leo@example.com', 'max@example.com', 'nina@example.com'].map(participation)
    await renderPage(anonymousDecision())
    expect(screen.getByTestId('participation-count')).toHaveTextContent('3/5 ont voté')
    expect(screen.getByTestId('anonymous-result-pending')).not.toHaveTextContent('Il faut au moins 3 votants')
    expect(pendingLines()).toEqual([
      'Résultat affiché après la clôture.',
      'Le résultat est un décompte : si tout le monde vote pareil, chacun le verra.',
    ])
  })

  it('participation : « A voté » / « En attente », jamais la valeur', async () => {
    db.participations = [participation('leo@example.com')]
    await renderPage(anonymousDecision())
    await userEvent.click(screen.getByRole('button', { name: /Voir qui a voté/ }))
    const leo = screen.getByText('Léo').closest('li') as HTMLElement
    expect(leo).toHaveTextContent('A voté')
    expect(leo).not.toHaveTextContent('·')
    expect(screen.getByText('Max').closest('li')).toHaveTextContent('En attente')
    expect(screen.getByTestId('pending-names')).toHaveTextContent('Inès, Max, Nina, Sam')
  })
})

describe('Vote anonyme — composer, valider, confirmer (BAR-413)', () => {
  it('Pour / Contre : aucun envoi au tap, « Revenir » n’envoie rien et rend le focus', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(screen.getByRole('button', { name: 'Approuver' })).toHaveAttribute('aria-pressed', 'true')
    expect(rpcMock).not.toHaveBeenCalled()
    expect(submit()).not.toHaveAttribute('aria-disabled')

    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog', { name: 'Envoyer ton vote ?' })
    expect(within(dialog).getByRole('definition')).toHaveTextContent('Approuver')
    expect(dialog).toHaveTextContent(
      "Ton vote est définitif : tu ne pourras plus le modifier, et l'application ne te le montrera plus."
    )
    // Focus initial sur « Revenir » : un double tap sur « Valider » n'envoie rien.
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Revenir' })).toHaveFocus())
    await user.click(within(dialog).getByRole('button', { name: 'Revenir' }))
    expect(sheet()).toBeNull()
    expect(rpcMock).not.toHaveBeenCalled()
    await waitFor(() => expect(submit()).toHaveFocus())
    // La sélection est toujours là : rien n'est perdu en revenant.
    expect(screen.getByRole('button', { name: 'Approuver' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('envoi : un seul appel POST (jamais `{ get: true }`), puis « Tu as voté. » sans aucune trace du choix (C9)', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Bleu Nuit' }), option(2, { id: 'opt-marker', label: MARKER }), option(3, { label: 'Néons' })]
    await renderPage(anonymousDecision({ vote_system: 'choice', template_type: 'binary', subject: 'options' }))
    await user.click(screen.getByTestId('ballot-option-1'))
    expect(screen.getByTestId('ballot-option-1')).toHaveAttribute('aria-checked', 'true')
    expect(rpcMock).not.toHaveBeenCalled()
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(MARKER)
    // La RPC écrit la participation (le serveur), puis répond `null`.
    rpcMock.mockImplementation(async () => {
      db.participations.push(participation(ME))
      return { data: null, error: null }
    })
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))

    const status = await screen.findByTestId('anonymous-vote-sent')
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock.mock.calls[0]).toHaveLength(2)
    expect(rpcMock).toHaveBeenCalledWith('cast_anonymous_ballot', {
      p_decision_id: 'd1',
      p_version_id: 'v1',
      p_ballot: { options: ['opt-marker'] },
    })
    const title = within(status).getByText('Tu as voté.')
    expect(status).toHaveTextContent('Ton vote est enregistré. Il ne peut plus être modifié.')
    await waitFor(() => expect(title).toHaveFocus())

    // La feuille et son récapitulatif sont démontés, pas masqués (C12).
    expect(sheet()).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByText('Envoyer ton vote ?')).toBeNull()
    // Plus aucune saisie, plus aucun état « sélectionné », ni bouton Modifier / Retirer.
    const ballot = screen.getByTestId('anonymous-ballot')
    expect(within(ballot).queryAllByRole('checkbox')).toHaveLength(0)
    expect(within(ballot).queryAllByRole('radio')).toHaveLength(0)
    expect(ballot.textContent).not.toContain(MARKER)
    expect(document.querySelectorAll('[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"]')).toHaveLength(0)
    expect(document.body.innerHTML).not.toContain('opt-marker')
    expect(screen.queryByTestId('ballot-action-bar')).toBeNull()
    expect(screen.queryByRole('button', { name: /Modifier|Retirer/ })).toBeNull()
    // Aucun toast (le bloc suffit), rien dans la console ni dans le stockage.
    expect(toast).not.toHaveBeenCalled()
    expectNoTrace(MARKER, 'opt-marker')
    // La participation relue confirme le vote : 1/5.
    await waitFor(() => expect(screen.getByTestId('participation-count')).toHaveTextContent('1/5 ont voté'))
  })

  it('Noter : « Valider mon vote » reste inactif tant qu’une option n’est pas notée (bulletin complet, S3)', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Blue Hour' }), option(2, { label: 'Rivière' })]
    await renderPage(anonymousDecision({ vote_system: 'rating', subject: 'options' }))
    await user.click(screen.getByTestId('ballot-star-0-4'))
    expect(rpcMock).not.toHaveBeenCalled()
    expect(submit()).toHaveAttribute('aria-disabled', 'true')
    await user.click(submit())
    expect(sheet()).toBeNull()
    await user.click(screen.getByTestId('ballot-star-1-2'))
    expect(submit()).not.toHaveAttribute('aria-disabled')
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Blue Hour')
    expect(dialog).toHaveTextContent('4/5')
    expect(dialog).toHaveTextContent('2/5')
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('Noter : un tap sur « Valider mon vote » incomplet amène le focus sur la première option non notée et centre sa ligne, sans rien ouvrir ni envoyer (R1, BAR-497)', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Blue Hour' }), option(2, { label: 'Rivière' }), option(3, { label: 'Néons' })]
    await renderPage(anonymousDecision({ vote_system: 'rating', subject: 'options' }))
    await user.click(screen.getByTestId('ballot-star-0-4'))
    await user.click(screen.getByTestId('ballot-star-2-5'))
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('2 options sur 3 notées')
    const riviere = () => screen.getByRole('radiogroup', { name: 'Note pour Rivière' })
    const firstStarOfRiviere = () => within(riviere()).getByRole('radio', { name: '1 étoile sur 5' })

    // jsdom n'a pas scrollIntoView : posé le temps du test.
    const nativeScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    const scrollIntoView = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView })
    const matchMedia = window.matchMedia
    // Restauré dans le `finally` : une assertion en échec ne doit pas laisser l'espion aux tests suivants.
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      // Au tap : le focus va sur Rivière (1re étoile, l'arrêt de tabulation de la ligne), anneau
      // de focus demandé même après un tap (`focusVisible`). Pas de défilement natif, qui laisse
      // l'étoile sous l'en-tête ou sous la barre : la ligne de Rivière est centrée, en douceur.
      await user.click(submit())
      expect(firstStarOfRiviere()).toHaveFocus()
      expect(focusSpy.mock.contexts.at(-1)).toBe(firstStarOfRiviere())
      expect(focusSpy).toHaveBeenLastCalledWith({ focusVisible: true, preventScroll: true })
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(riviere().closest('[data-ballot-option]'))
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
      expect(sheet()).toBeNull()
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(rpcMock).not.toHaveBeenCalled()

      // Au clavier, Entrée sur le bouton fait de même (S3 : toujours rien d'envoyé). Mouvement
      // réduit demandé par le téléphone : même centrage, sans animation.
      window.matchMedia = ((query: string) => ({
        ...matchMedia(query),
        matches: query === '(prefers-reduced-motion: reduce)',
      })) as typeof window.matchMedia
      submit().focus()
      expect(submit()).toHaveAttribute('aria-disabled', 'true')
      await user.keyboard('{Enter}')
      expect(firstStarOfRiviere()).toHaveFocus()
      expect(focusSpy).toHaveBeenLastCalledWith({ focusVisible: true, preventScroll: true })
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center', behavior: 'auto' })
      expect(sheet()).toBeNull()
    } finally {
      focusSpy.mockRestore()
      window.matchMedia = matchMedia
      if (nativeScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', nativeScrollIntoView)
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }

    // Tout est noté : le tap ouvre la feuille, comme avant.
    await user.click(screen.getByTestId('ballot-star-1-3'))
    expect(submit()).not.toHaveAttribute('aria-disabled')
    await user.click(submit())
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Rivière')
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('« Valider mon vote » incomplet : variante secondaire, sans opacité sur le libellé ; complet : principale (BAR-941)', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    expect(submit()).toHaveAttribute('aria-disabled', 'true')
    expect(submit().className.split(/\s+/).filter((c) => c.startsWith('opacity-'))).toEqual([])
    expect(submit()).toHaveClass('bg-secondary', 'text-secondary-foreground')
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(submit()).not.toHaveAttribute('aria-disabled')
    expect(submit()).toHaveClass('bg-primary', 'text-primary-foreground')
  })

  it('Pour / Contre, rien de choisi : un tap sur « Valider mon vote » ne fait toujours rien (R1 ne vise que Noter)', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    await user.click(submit())
    expect(submit()).toHaveFocus()
    expect(sheet()).toBeNull()
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('Disponibilités : bulletin partiel accepté, les dates sans réponse sont listées', async () => {
    const user = userEvent.setup()
    options = [
      option(1, { label: null, date_at: '2027-04-17T18:00:00.000Z' }),
      option(2, { label: null, date_at: '2027-04-24T18:00:00.000Z' }),
    ]
    await renderPage(anonymousDecision({ vote_system: 'availability', subject: 'date', template_type: 'date' }))
    await user.click(screen.getByTestId('ballot-date-0-maybe'))
    expect(rpcMock).not.toHaveBeenCalled()
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Si besoin')
    expect(within(dialog).getByText('Sans réponse')).toBeInTheDocument()
    rpcMock.mockImplementation(async () => {
      db.participations.push(participation(ME))
      return { data: null, error: null }
    })
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))
    await screen.findByTestId('anonymous-vote-sent')
    expect(rpcMock).toHaveBeenCalledWith('cast_anonymous_ballot', {
      p_decision_id: 'd1',
      p_version_id: 'v1',
      p_ballot: { availability: { 'opt-1': 'maybe' } },
    })
  })
})

describe('Vote anonyme — échecs d’envoi (BAR-413, spec Susan §4.5)', () => {
  async function chooseAndConfirm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))
  }

  it('hors ligne : rien n’est envoyé ni mis en file ; message en colonne, focus sur « Réessayer »', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    setOnline(false)
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error).toHaveAttribute('role', 'alert')
    expect(error.textContent).toContain(ANONYMOUS_OFFLINE_MESSAGE)
    const retry = within(error).getByTestId('vote-retry')
    await waitFor(() => expect(retry).toHaveFocus())
    expect(rpcMock).not.toHaveBeenCalled()
    expect(sheet()).toBeNull()
    // « Reste sur cet écran » : la sélection est gardée en mémoire et toujours affichée.
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'true')
    expect(setItem).not.toHaveBeenCalled()
    // Rien n'était en file : le retour du réseau n'envoie rien tout seul.
    setOnline(true)
    window.dispatchEvent(new Event('online'))
    expect(rpcMock).not.toHaveBeenCalled()
    // « Réessayer » rouvre la feuille, avec le même récapitulatif.
    await user.click(retry)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Refuser')
  })

  it('réponse perdue : la participation est relue, puis « Tu as voté. » sans erreur', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockImplementation(async () => {
      db.participations.push(participation(ME))
      throw new TypeError('Failed to fetch')
    })
    await chooseAndConfirm(user)
    expect(await screen.findByTestId('anonymous-vote-sent')).toHaveTextContent('Tu as voté.')
    expect(screen.queryByTestId('anonymous-send-error')).toBeNull()
    expect(toast).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })

  it('réponse perdue sans participation retrouvée : message hors ligne et « Réessayer »', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error.textContent).toContain(ANONYMOUS_OFFLINE_MESSAGE)
    expect(within(error).getByTestId('vote-retry')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('réponse perdue et relecture impossible (toujours hors réseau) : « Réessayer »', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockRejectedValue(new TypeError('Failed to fetch'))
    participationReads.fail = 1
    await chooseAndConfirm(user)
    expect((await screen.findByTestId('anonymous-send-error')).textContent).toContain(ANONYMOUS_OFFLINE_MESSAGE)
  })

  it('« déjà voté » : jamais une erreur, l’écran passe à « Tu as voté. »', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'decision_already_voted', details: null, hint: 'Participation déjà enregistrée.' },
    })
    await chooseAndConfirm(user)
    expect(await screen.findByTestId('anonymous-vote-sent')).toHaveTextContent('Tu as voté.')
    expect(screen.queryByTestId('anonymous-send-error')).toBeNull()
    expect(toast).not.toHaveBeenCalled()
  })

  it('vote clos entre-temps : message sans « Réessayer », puis « Vote clos — tu n’as pas voté. »', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'decision_closed', details: null, hint: null } })
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error).toHaveTextContent("Le vote est clos : ton vote n'a pas été pris en compte.")
    expect(within(error).queryByTestId('vote-retry')).toBeNull()
    expect(screen.getByText("Vote clos — tu n'as pas voté.")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refuser' })).toBeNull()
    expectNoTrace('reject', 'Refuser')
  })

  it('refus définitif (plus membre actif) : saisie effacée, bulletin et barre retirés, seul le message reste', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'decision_vote_not_member', details: null, hint: null },
    })
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error).toHaveTextContent('Seuls les membres actifs du groupe peuvent voter.')
    expect(within(error).queryByTestId('vote-retry')).toBeNull()
    await waitFor(() => expect(error).toHaveFocus())
    // Renvoyer échouerait toujours : plus de saisie ni de « Valider mon vote » (revue Victor, PR #119).
    expect(screen.queryByRole('group', { name: 'Ton vote' })).toBeNull()
    expect(screen.queryByTestId('ballot-submit')).toBeNull()
    expect(sheet()).toBeNull()
    // Ce n'est ni « Tu as voté. » ni un vote clos.
    expect(screen.queryByTestId('anonymous-vote-sent')).toBeNull()
    expect(screen.queryByTestId('anonymous-vote-closed')).toBeNull()
    // C9 : le choix n'est plus nulle part (DOM, attributs, sorties).
    expect(screen.getByTestId('anonymous-ballot').outerHTML).not.toContain('Refuser')
    expectNoTrace('reject', 'Refuser')
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
  })

  it('version périmée : saisie effacée et fiche relue ; le message s’efface dès que le membre recompose', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'decision_version_outdated', details: null, hint: null },
    })
    const loadsBefore = getDecision.mock.calls.length
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error).toHaveTextContent('Une nouvelle version vient d’être publiée : relis-la avant de voter.')
    expect(within(error).queryByTestId('vote-retry')).toBeNull()
    await waitFor(() => expect(error).toHaveFocus())
    await waitFor(() => expect(getDecision.mock.calls.length).toBeGreaterThan(loadsBefore))
    // La saisie est effacée, le bulletin reste ouvert pour recomposer.
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'false')
    expect(submit()).toHaveAttribute('aria-disabled', 'true')
    // Premier tap : le message du refus précédent disparaît.
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(screen.queryByTestId('anonymous-send-error')).toBeNull()
    expect(submit()).not.toHaveAttribute('aria-disabled')
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })

  it('refus passager : recomposer efface le message, « Valider mon vote » reprend la main', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: '55P03', message: 'decision_privacy_busy', details: null, hint: null },
    })
    await chooseAndConfirm(user)
    await screen.findByTestId('anonymous-send-error')
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(screen.queryByTestId('anonymous-send-error')).toBeNull()
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Approuver')
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))
    expect(await screen.findByTestId('anonymous-vote-sent')).toHaveTextContent('Tu as voté.')
    expect(rpcMock).toHaveBeenCalledTimes(2)
  })

  it('hors ligne : le message reste affiché quand le membre change sa sélection (le vote a pu partir)', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await chooseAndConfirm(user)
    expect((await screen.findByTestId('anonymous-send-error')).textContent).toContain(ANONYMOUS_OFFLINE_MESSAGE)
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    const error = screen.getByTestId('anonymous-send-error')
    expect(error.textContent).toContain(ANONYMOUS_OFFLINE_MESSAGE)
    expect(within(error).getByTestId('vote-retry')).toBeInTheDocument()
  })

  it('refus passager (envoi concurrent) : « Réessayer » rouvre la feuille', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: '55P03', message: 'decision_privacy_busy', details: null, hint: null },
    })
    await chooseAndConfirm(user)
    const error = await screen.findByTestId('anonymous-send-error')
    expect(error).toHaveTextContent('Un vote est en cours d’envoi : réessaie dans un instant.')
    const retry = within(error).getByTestId('vote-retry')
    await waitFor(() => expect(retry).toHaveFocus())
    await user.click(retry)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Refuser')
  })
})

describe('Vote anonyme — déjà voté, versions (BAR-413, S2, A10)', () => {
  it('en revenant sur la fiche : « Tu as voté. », sans bulletin ni barre, focus non déplacé', async () => {
    db.participations = [participation(ME), participation('max@example.com')]
    await renderPage(anonymousDecision())
    const status = screen.getByTestId('anonymous-vote-sent')
    expect(status).toHaveTextContent('Tu as voté.')
    expect(within(status).getByText('Tu as voté.')).not.toHaveFocus()
    expect(screen.queryByTestId('ballot-action-bar')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Ton vote' })).toBeNull()
    expect(screen.getByTestId('participation-count')).toHaveTextContent('2/5 ont voté')
  })

  it('créateur, après le 1er vote : ni ajout ni suppression de version, une ligne d’information', async () => {
    auth.user = { id: 'uid-paul' }
    versions = [version('v1', 1), version('v2', 2)]
    db.participations = [participation('leo@example.com')]
    await renderPage(anonymousDecision())
    expect(screen.queryByTestId('add-version')).toBeNull()
    expect(screen.queryByRole('button', { name: /Supprimer la version/ })).toBeNull()
    expect(screen.getByTestId('version-locked-anonymous')).toHaveTextContent(
      'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.'
    )
    // Pas de bandeau « Nouvelle version — revote » en anonyme.
    expect(screen.queryByText(/revote/i)).toBeNull()
  })

  it('créateur, avant tout vote : « Ajouter une version » reste proposé', async () => {
    auth.user = { id: 'uid-paul' }
    await renderPage(anonymousDecision())
    expect(screen.getByTestId('add-version')).toHaveTextContent('Ajouter une version')
    expect(screen.queryByTestId('version-locked-anonymous')).toBeNull()
  })

  it('un membre qui ne gère pas la décision ne voit pas la ligne d’information', async () => {
    db.participations = [participation('leo@example.com')]
    await renderPage(anonymousDecision())
    expect(screen.queryByTestId('version-locked-anonymous')).toBeNull()
  })
})

describe('Vote anonyme — clôture et résultat (BAR-413, spec Susan §7)', () => {
  it('clôture manuelle sous le seuil : « Clôturer sans résultat ? », bouton non destructif', async () => {
    const user = userEvent.setup()
    auth.user = { id: 'uid-paul' }
    db.participations = [participation('leo@example.com'), participation('max@example.com')]
    await renderPage(anonymousDecision())
    await user.click(screen.getByRole('button', { name: "Plus d'actions" }))
    await user.click(await screen.findByRole('menuitem', { name: /Clôturer/ }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Clôturer sans résultat ?' })
    expect(dialog).toHaveTextContent('Seulement 2 votes sur 5 : aucun résultat ne sera publié, et la clôture est définitive.')
    const confirm = within(dialog).getByRole('button', { name: 'Clôturer sans résultat' })
    expect(confirm.className).not.toMatch(/destructive/)
  })

  it('clôture manuelle à 3 votants : la clôture est définitive, le résultat sera affiché', async () => {
    const user = userEvent.setup()
    auth.user = { id: 'uid-paul' }
    db.participations = ['leo@example.com', 'max@example.com', 'nina@example.com'].map(participation)
    await renderPage(anonymousDecision())
    await user.click(screen.getByRole('button', { name: "Plus d'actions" }))
    await user.click(await screen.findByRole('menuitem', { name: /Clôturer/ }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Clôturer la décision ?' })
    expect(dialog).toHaveTextContent('La clôture est définitive : plus personne ne pourra voter. Le résultat sera alors affiché.')
    expect(dialog).toHaveTextContent("2 membres n'ont pas encore voté. Clôturer quand même ?")
  })

  it('close, moins de 3 votants : « Pas de résultat publié », jamais « Rejeté » (S4)', async () => {
    db.participations = [participation('leo@example.com'), participation('nina@example.com')]
    getDecisionResult.mockResolvedValue(
      closedResult({
        verdict: 'withheld',
        tally: { system: 'approve_reject', voters: 2 } as never,
        voters_count: 2,
        non_voters_count: 3,
      })
    )
    await renderPage(anonymousDecision({ status: 'closed' }))
    const verdict = screen.getByTestId('decision-verdict')
    expect(verdict).toHaveAttribute('data-outcome', 'withheld')
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Pas de résultat publié')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      "Moins de 3 personnes ont voté (2 sur 5) : le résultat d'un vote anonyme n'est publié qu'à partir de 3 votants."
    )
    expect(document.body.textContent).not.toMatch(/Rejet/)
    expect(within(verdict).queryByText(/Comment le résultat est calculé/)).toBeNull()
    // Le bandeau reste au-dessus du verdict ; le membre n'a pas voté.
    expect(screen.getByTestId('anonymous-notice').compareDocumentPosition(verdict)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByText("Vote clos — tu n'as pas voté.")).toBeInTheDocument()
    expect(screen.getByTestId('participation-count')).toHaveTextContent('2/5 ont voté')
  })

  it('close, au moins 3 votants : verdict habituel et « Vote clos — tu as voté. » (S3)', async () => {
    db.participations = [ME, 'leo@example.com', 'max@example.com'].map(participation)
    getDecisionResult.mockResolvedValue(closedResult({}))
    await renderPage(anonymousDecision({ status: 'closed' }))
    expect(screen.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'adopted')
    expect(screen.getByText('Vote clos — tu as voté.')).toBeInTheDocument()
    expect(screen.queryByTestId('anonymous-result-pending')).toBeNull()
    expect(screen.queryByTestId('ballot-submit')).toBeNull()
    expect(document.body.textContent).not.toMatch(FORBIDDEN)
  })
})

describe('Vote anonyme — consigne Oui / Non de la version (BAR-478)', () => {
  it('affichée tant que « Ton vote » attend une réponse, retirée dès l’envoi', async () => {
    const user = userEvent.setup()
    await renderPage(anonymousDecision())
    expect(screen.getByTestId('version-vote-hint')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    rpcMock.mockImplementation(async () => {
      db.participations.push(participation(ME))
      return { data: null, error: null }
    })
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))
    await screen.findByTestId('anonymous-vote-sent')
    expect(screen.queryByTestId('version-vote-hint')).toBeNull()
  })

  it('déjà voté en arrivant sur la fiche : pas de consigne', async () => {
    db.participations = [participation(ME)]
    await renderPage(anonymousDecision())
    expect(screen.getByTestId('anonymous-vote-sent')).toBeInTheDocument()
    expect(screen.queryByTestId('version-vote-hint')).toBeNull()
  })
})

describe('Vote anonyme — clôture automatique en retard (BAR-478, BAR-410 §5.4)', () => {
  const NOW = new Date('2026-12-20T18:00:00Z')
  /** Instant à `n` minutes de NOW (négatif : dans le passé). */
  const at = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString()
  const failed = () => screen.queryByTestId('decision-close-failed')
  /** Texte validé par Charles (C10, BAR-479 §3.2), espaces insécables mis à part. */
  const FAILED_TEXT = "La clôture automatique n'a pas abouti : clôture à la main dans le menu ⋯"

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(NOW)
    db.participations = ['leo@example.com', 'max@example.com', 'nina@example.com'].map(participation)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rien avant 5 min ; ensuite le créateur voit le signal, sans recharger la fiche', async () => {
    auth.user = { id: 'uid-paul' }
    await renderPage(anonymousDecision({ deadline: at(-4) }))
    expect(screen.getByTestId('decision-closing')).toHaveTextContent(CLOSING_LABELS.deadline)
    expect(failed()).toBeNull()

    // L'heure avance à chaque relecture (toutes les 15 s) : 75 s plus tard, les 5 min sont dépassées.
    await act(async () => {
      vi.advanceTimersByTime(75_000)
    })
    const line = await screen.findByTestId('decision-close-failed')
    expect(line.textContent).toBe(CLOSING_LABELS.autoCloseFailed)
    expect(line.textContent?.replace(/\u00a0/g, ' ')).toBe(FAILED_TEXT)
    // Pour tous, l'état reste « résultat en cours de calcul » ; la ligne est dans la même annonce.
    const closing = screen.getByTestId('decision-closing')
    expect(closing).toHaveAttribute('role', 'status')
    expect(closing).toContainElement(line)
    expect(closing).toHaveTextContent(CLOSING_LABELS.deadline)
    // Texte fixe : aucun code d'erreur, rien dans la console (condition C10).
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('membre qui ne gère pas la décision : « résultat en cours de calcul » seulement', async () => {
    await renderPage(anonymousDecision({ deadline: at(-30) }))
    expect(screen.getByTestId('decision-closing')).toHaveTextContent(CLOSING_LABELS.deadline)
    expect(failed()).toBeNull()
  })

  it('admin qui n’a pas créé la décision : signal affiché', async () => {
    auth.isAdmin = true
    await renderPage(anonymousDecision({ deadline: at(-30) }))
    expect(failed()?.textContent).toBe(CLOSING_LABELS.autoCloseFailed)
  })

  it('décision close : ni attente ni signal, même longtemps après l’échéance', async () => {
    auth.user = { id: 'uid-paul' }
    getDecisionResult.mockResolvedValue(closedResult({}))
    await renderPage(anonymousDecision({ deadline: at(-30), status: 'closed' }))
    expect(screen.queryByTestId('decision-closing')).toBeNull()
    expect(failed()).toBeNull()
  })

  it('tous ont voté : en-tête sans « Échéance atteinte », signal 5 min après le dernier vote', async () => {
    auth.user = { id: 'uid-paul' }
    // Dernier vote il y a 2 min (Sam) ; pas d'échéance.
    db.participations = MEMBERS.map((m, i) => ({ decision_id: 'd1', voter_email: m.email, created_at: at(-10 + 2 * i) }))
    await renderPage(anonymousDecision({ auto_close_when_all_voted: true }))
    const closing = screen.getByTestId('decision-closing')
    expect(closing).toHaveTextContent(CLOSING_LABELS.allVoted)
    expect(closing).not.toHaveTextContent('Échéance')
    expect(screen.queryByText(/Pas d'échéance/)).toBeNull()
    expect(failed()).toBeNull()

    await act(async () => {
      vi.advanceTimersByTime(3 * 60_000 + 15_000)
    })
    expect((await screen.findByTestId('decision-close-failed')).textContent).toBe(CLOSING_LABELS.autoCloseFailed)
  })

  it('tous ont voté, clôture automatique désactivée : aucun état d’attente ni signal', async () => {
    auth.user = { id: 'uid-paul' }
    db.participations = MEMBERS.map((m) => ({ decision_id: 'd1', voter_email: m.email, created_at: at(-30) }))
    await renderPage(anonymousDecision({ auto_close_when_all_voted: false }))
    expect(screen.queryByTestId('decision-closing')).toBeNull()
    expect(failed()).toBeNull()
  })
})

describe('Vote anonyme — Mentions, Classer, Élimination (lot 6, BAR-879)', () => {
  const lot6 = (vote_system: 'majority_judgment' | 'ranking' | 'elimination', patch: Partial<Decision> = {}) =>
    anonymousDecision({ vote_system, subject: 'options', ...patch })

  it('Classer : rien au tap, récapitulatif numéroté, un seul appel `{ranking}`, puis « Tu as voté. » sans trace (C9)', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Intro' }), option(2, { id: 'opt-marker', label: MARKER }), option(3, { label: 'Rappel' })]
    await renderPage(lot6('ranking'))
    // Rien avant la clôture : même encadré qu'au lot 5.
    expect(screen.getByTestId('anonymous-result-pending')).toHaveTextContent('Résultat affiché après la clôture.')
    expect(screen.queryByText('Résultats provisoires')).toBeNull()
    await user.click(screen.getByTestId('ballot-unranked-1'))
    await user.click(screen.getByTestId('ballot-unranked-2'))
    // La dernière s'est placée seule ; rien n'est parti.
    expect(rpcMock).not.toHaveBeenCalled()
    expect(submit()).not.toHaveAttribute('aria-disabled')
    await user.click(submit())
    const dialog = await screen.findByRole('alertdialog')
    const recap = within(dialog).getByRole('list', { name: 'Récapitulatif de ton vote' })
    expect(within(recap).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`1.${MARKER}`, '2.Rappel', '3.Intro'])
    rpcMock.mockImplementation(async () => {
      db.participations.push(participation(ME))
      return { data: null, error: null }
    })
    await user.click(within(dialog).getByTestId('ballot-confirm-send'))
    await screen.findByTestId('anonymous-vote-sent')
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith('cast_anonymous_ballot', {
      p_decision_id: 'd1',
      p_version_id: 'v1',
      p_ballot: { ranking: ['opt-marker', 'opt-3', 'opt-1'] },
    })
    expect(document.body.innerHTML).not.toContain('opt-marker')
    expect(screen.getByTestId('anonymous-ballot').textContent).not.toContain(MARKER)
    expectNoTrace(MARKER, 'opt-marker')
  })

  it('anneau de focus au clavier seulement : bulletin complété au tap, « Valider » incomplet au clavier (BAR-952)', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Intro' }), option(2, { label: 'Ballade' }), option(3, { label: 'Rappel' })]
    await renderPage(lot6('ranking'))
    // Restauré dans le `finally` : une assertion en échec ne doit pas laisser l'espion aux tests suivants.
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      // La dernière se place seule : le focus va sur « Valider mon vote », sans anneau forcé.
      await user.click(screen.getByTestId('ballot-unranked-0'))
      await user.click(screen.getByTestId('ballot-unranked-1'))
      expect(submit()).toHaveFocus()
      expect(focusSpy.mock.contexts.at(-1)).toBe(submit())
      expect(focusSpy).toHaveBeenLastCalledWith({ focusVisible: false, preventScroll: true })
      // « Recommencer » puis « Valider » au clavier : focus sur la 1re à classer, avec l'anneau.
      screen.getByTestId('ballot-rank-reset').focus()
      await user.keyboard('{Enter}')
      submit().focus()
      await user.keyboard('{Enter}')
      expect(screen.getByTestId('ballot-unranked-0')).toHaveFocus()
      expect(focusSpy.mock.contexts.at(-1)).toBe(screen.getByTestId('ballot-unranked-0'))
      expect(focusSpy).toHaveBeenLastCalledWith({ focusVisible: true, preventScroll: true })
      expect(sheet()).toBeNull()
      expect(rpcMock).not.toHaveBeenCalled()
    } finally {
      focusSpy.mockRestore()
    }
  })

  it('Mentions : « Valider » incomplet n’ouvre rien et le dit sous le bouton', async () => {
    const user = userEvent.setup()
    options = [option(1, { label: 'Le Ferrailleur' }), option(2, { label: 'La Cave' }), option(3, { label: 'Le Petit Bain' })]
    await renderPage(lot6('majority_judgment'))
    expect(screen.getByText('Donne une mention à chaque option, puis valide ton vote.')).toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-mention-0-good'))
    await user.click(submit())
    expect(sheet()).toBeNull()
    expect(rpcMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('ballot-submit-hint')).toHaveTextContent('Il manque une mention pour 2 options.')
  })

  it('Élimination close à 3 votants : frise des tours en points, jamais « Voir le vote de chacun » (C6, C10-b)', async () => {
    options = [option(1, { label: 'A' }), option(2, { label: 'B' }), option(3, { label: 'C' })]
    getDecisionResult.mockResolvedValue(
      closedResult({
        vote_system: 'elimination',
        verdict: 'selected',
        voters_count: 3,
        tally: {
          system: 'elimination',
          voters: 3,
          top_option_ids: ['opt-1'],
          final_round: 2,
          final_duel: { option_id: 'opt-1', opponent_option_id: 'opt-2', for: 2, against: 1 },
          rounds: [
            {
              round: 1,
              points: [
                { option_id: 'opt-1', points: 4 },
                { option_id: 'opt-2', points: 3 },
                { option_id: 'opt-3', points: 2 },
              ],
              eliminated_option_ids: ['opt-3'],
              reason: 'fewest_points',
              duel: null,
            },
            {
              round: 2,
              points: [
                { option_id: 'opt-1', points: 2 },
                { option_id: 'opt-2', points: 1 },
              ],
              eliminated_option_ids: ['opt-2'],
              reason: 'final_duel',
              duel: null,
            },
          ],
          options: [
            { option_id: 'opt-1', position: 1, label: 'A', date_at: null },
            { option_id: 'opt-2', position: 2, label: 'B', date_at: null },
            { option_id: 'opt-3', position: 3, label: 'C', date_at: null },
          ],
        } as never,
      })
    )
    db.participations = [participation(ME), participation('leo@example.com'), participation('max@example.com')]
    await renderPage(lot6('elimination', { status: 'closed' }))
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Retenu : A au 2e tour')
    expect(screen.getByTestId('elimination-rounds')).toBeInTheDocument()
    expect(screen.queryByText('Voir le vote de chacun')).toBeNull()
    expect(screen.getByTestId('decision-verdict').textContent).not.toMatch(/bulletin|vote de chacun|voix/i)
  })
})
