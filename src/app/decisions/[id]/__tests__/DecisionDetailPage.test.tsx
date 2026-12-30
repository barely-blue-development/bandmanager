import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { Decision, DecisionResult, DecisionVersion, DecisionVote } from '@/lib/decisions'

// BAR-134 : les actions de gestion suivent les droits de la base (créateur ou admin).
const auth = { user: { id: 'uid-ines' }, isAdmin: false }
const upsertDecisionVote = vi.fn()
const getDecision = vi.fn()
const getDecisionResult = vi.fn()
const closeDecision = vi.fn()
const listDecisionVotes = vi.fn()
const listDecisionVoteHistory = vi.fn()
// Lot 6 (BAR-879) : qui a voté en nominatif ouvert (RPC decision_voters), membres actifs.
const listDecisionVoters = vi.fn()
const listActiveMembers = vi.fn()
// BAR-1001 : publication d'une nouvelle version et texte du toast qui la confirme.
const addDecisionVersion = vi.fn()
const toast = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/hooks/use-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-toast')>()),
  toast: (...args: unknown[]) => toast(...args),
}))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  getDecision: (...args: unknown[]) => getDecision(...args),
  addDecisionVersion: (...args: unknown[]) => addDecisionVersion(...args),
  upsertDecisionVote: (...args: unknown[]) => upsertDecisionVote(...args),
  listDecisionVersions: () => Promise.resolve(versions),
  listDecisionVotes: (...args: unknown[]) => listDecisionVotes(...args),
  listDecisionVoteHistory: (...args: unknown[]) => listDecisionVoteHistory(...args),
  getDecisionResult: (...args: unknown[]) => getDecisionResult(...args),
  closeDecision: (...args: unknown[]) => closeDecision(...args),
  listDecisionVoters: (...args: unknown[]) => listDecisionVoters(...args),
  listDecisionComments: () => Promise.resolve([]),
}))
vi.mock('@/lib/app-users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-users')>()),
  listAppUsersWithAuthUid: () => Promise.resolve([]),
  listActiveMembers: (...args: unknown[]) => listActiveMembers(...args),
}))
// Lot 3 (BAR-169) : options des systèmes Disponibilités / Choisir / Noter.
const listDecisionOptions = vi.fn()
const castDecisionBallot = vi.fn()
vi.mock('@/lib/decision-systems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-systems')>()),
  listDecisionOptions: (...args: unknown[]) => listDecisionOptions(...args),
  castDecisionBallot: (...args: unknown[]) => castDecisionBallot(...args),
}))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import DecisionDetailPage from '@/app/decisions/[id]/DecisionDetailPage'

const decision: Decision = {
  id: 'd1',
  title: 'Setlist de Nantes',
  description: null,
  template_type: 'binary',
  subject: 'question',
  vote_system: 'approve_reject',
  privacy: 'nominative',
  auto_close_when_all_voted: true,
  client_request_id: null,
  status: 'open',
  created_by: 'uid-paul',
  deadline: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
}

const version = (id: string, n: number) =>
  ({ id, decision_id: 'd1', version_number: n, is_active: n === 2, created_at: '2026-12-01T10:00:00Z' }) as DecisionVersion
const versions = [version('v1', 1), version('v2', 2)]

// BAR-174 : promesse pilotée par le test, pour observer l'état « relecture en cours ».
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function renderPage() {
  render(
    <MemoryRouter initialEntries={['/decisions/d1']}>
      <Routes>
        <Route path="/decisions/:id" element={<DecisionDetailPage />} />
      </Routes>
    </MemoryRouter>
  )
  await screen.findByRole('heading', { name: 'Setlist de Nantes' })
}

beforeEach(() => {
  auth.user = { id: 'uid-ines' }
  auth.isAdmin = false
  getDecision.mockReset().mockResolvedValue(decision)
  upsertDecisionVote.mockReset().mockResolvedValue(undefined)
  getDecisionResult.mockReset().mockResolvedValue(null)
  closeDecision.mockReset()
  listDecisionVotes.mockReset().mockResolvedValue([])
  listDecisionVoteHistory.mockReset().mockResolvedValue([])
  listDecisionOptions.mockReset().mockResolvedValue([])
  castDecisionBallot.mockReset().mockResolvedValue(undefined)
  listDecisionVoters.mockReset().mockResolvedValue([])
  listActiveMembers.mockReset().mockResolvedValue({ members: [], identitiesComplete: true })
  addDecisionVersion.mockReset().mockResolvedValue(version('v3', 3))
  toast.mockReset()
})

const result = (patch: Partial<DecisionResult> = {}): DecisionResult => ({
  decision_id: 'd1',
  version_id: 'v2',
  version_number: 2,
  vote_system: 'approve_reject',
  verdict: 'adopted',
  tally: { approve: 4, reject: 1, abstain: 0 },
  voters_count: 5,
  active_members_count: 5,
  non_voters_count: 0,
  closed_at: '2026-12-12T17:00:00Z',
  close_reason: 'auto_deadline',
  closed_by: null,
  migrated: false,
  created_at: '2026-12-12T17:00:00Z',
  ...patch,
})

const vote = (patch: Partial<DecisionVote>): DecisionVote => ({
  id: 'vote1',
  decision_id: 'd1',
  version_id: 'v1',
  user_id: 'uid-ines',
  voter_email: null,
  vote: 'approve',
  choice: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  ...patch,
})

describe('DecisionDetailPage — actions de gestion (BAR-134)', () => {
  it('un admin non créateur voit le menu ⋯ et les actions sur les versions', async () => {
    auth.isAdmin = true
    await renderPage()
    expect(screen.getByRole('button', { name: "Plus d'actions" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ajouter une version/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Supprimer la version 2' })).toBeInTheDocument()
  })

  it('un membre non créateur et non admin ne voit pas le menu ⋯', async () => {
    await renderPage()
    expect(screen.queryByRole('button', { name: "Plus d'actions" })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ajouter une version/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Supprimer la version 2' })).not.toBeInTheDocument()
  })

  it('le créateur non admin voit toujours le menu ⋯', async () => {
    auth.user = { id: 'uid-paul' }
    await renderPage()
    expect(screen.getByRole('button', { name: "Plus d'actions" })).toBeInTheDocument()
  })
})

describe('DecisionDetailPage — vote refusé (BAR-136)', () => {
  it('décision close entre-temps : la décision est rechargée et l’écran affiche « Vote clos »', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })
    await renderPage()
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockResolvedValue(result({ tally: { approve: 0, reject: 0, abstain: 0 }, verdict: 'rejected' }))

    await userEvent.setup().click(screen.getByRole('button', { name: 'Approuver' }))

    await waitFor(() => expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — tu n'as pas voté"))
    expect(screen.getByRole('alert')).toHaveTextContent('Cette décision est close')
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Rejetée')
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
  })

  it('échéance passée sans clôture : boutons de vote masqués', async () => {
    getDecision.mockResolvedValue({ ...decision, deadline: '2026-01-01T12:00:00Z' })
    await renderPage()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Vote clos')
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
  })
})

describe('DecisionDetailPage — verdict et résultat figé (BAR-141)', () => {
  it('décision close : verdict du serveur en tête, détail et participation figés', async () => {
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockResolvedValue(result())
    await renderPage()

    const verdict = screen.getByRole('region', { name: 'Verdict' })
    expect(verdict).toHaveTextContent('Adoptée')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent('4 pour, 1 contre.')
    expect(verdict).toHaveTextContent('Résultat figé le 12 déc. 2026 à 18h00 — sur la version 2')
    expect(verdict).toHaveTextContent("clôture automatique à l'échéance")
    expect(screen.getByTestId('participation-count')).toHaveTextContent('5/5 ont voté')
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
  })

  it('égalité : « Rejetée » avec la règle écrite', async () => {
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockResolvedValue(result({ verdict: 'rejected', tally: { approve: 2, reject: 2, abstain: 1 } }))
    await renderPage()
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Rejetée')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      "Égalité 2 pour, 2 contre, 1 abstention. En cas d'égalité, la proposition est rejetée."
    )
  })

  it("résultat illisible : message d'erreur, jamais un verdict par défaut", async () => {
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockRejectedValue(new Error('Failed to fetch'))
    await renderPage()
    expect(screen.getByTestId('decision-verdict-error')).toHaveTextContent("Impossible d'afficher le résultat.")
    expect(screen.queryByText('Rejetée')).not.toBeInTheDocument()
    expect(screen.queryByText('Adoptée')).not.toBeInTheDocument()
  })

  // BAR-174 : « Réessayer » indique la relecture en cours, puis revient à l'état normal ou à l'erreur.
  it('résultat illisible : « Chargement… » désactivé pendant la relecture, puis le verdict', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    const pending = deferred<DecisionResult>()
    getDecisionResult.mockRejectedValueOnce(new Error('Failed to fetch')).mockReturnValueOnce(pending.promise)
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    const busy = await screen.findByRole('button', { name: 'Chargement…' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy).toHaveClass('min-h-11')
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull()

    pending.resolve(result())
    expect(await screen.findByTestId('verdict-headline')).toBeInTheDocument()
    expect(screen.queryByTestId('decision-verdict-error')).toBeNull()
  })

  it('résultat toujours illisible : retour à « Réessayer » actif après la relecture', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    const pending = deferred<DecisionResult>()
    getDecisionResult.mockRejectedValueOnce(new Error('Failed to fetch')).mockReturnValueOnce(pending.promise)
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('button', { name: 'Chargement…' })).toBeDisabled()

    pending.reject(new Error('Failed to fetch'))
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeEnabled()
    expect(screen.getByTestId('decision-verdict-error')).toBeInTheDocument()
  })

  it('clôture définitive : plus de « Rouvrir » dans le menu ⋯', async () => {
    auth.user = { id: 'uid-paul' }
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockResolvedValue(result())
    await renderPage()
    await userEvent.setup().click(screen.getByRole('button', { name: "Plus d'actions" }))
    expect(await screen.findByRole('menuitem', { name: 'Supprimer' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Rouvrir/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Clôturer/ })).not.toBeInTheDocument()
  })

  it('clôture manuelle : le résultat renvoyé par la base s’affiche aussitôt', async () => {
    auth.user = { id: 'uid-paul' }
    closeDecision.mockResolvedValue(
      result({ verdict: 'rejected', tally: { approve: 0, reject: 0, abstain: 0 }, close_reason: 'manual', closed_by: 'uid-paul' })
    )
    await renderPage()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: "Plus d'actions" }))
    await user.click(await screen.findByRole('menuitem', { name: 'Clôturer' }))

    expect(closeDecision).toHaveBeenCalledWith('d1')
    expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('Rejetée')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent("Personne n'a voté")
  })
})

describe('DecisionDetailPage — votes remis à zéro par version (BAR-141)', () => {
  it('vote sur une version précédente : bandeau « revote » et vote sur la dernière version', async () => {
    listDecisionVoteHistory.mockResolvedValue([vote({ version_id: 'v1', vote: 'reject' })])
    await renderPage()

    const banner = screen.getByTestId('decision-revote-banner')
    expect(banner).toHaveTextContent('Nouvelle version (V2) — revote')
    expect(banner).toHaveTextContent('Ton vote précédent : Refuser (V1)')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")

    await userEvent.setup().click(screen.getByRole('button', { name: 'Approuver' }))
    expect(upsertDecisionVote).toHaveBeenCalledWith('d1', 'uid-ines', 'approve', 'v2')
  })

  it('« Voir ce qui a changé » affiche la version précédente, archivée', async () => {
    listDecisionVoteHistory.mockResolvedValue([vote({ version_id: 'v1' })])
    await renderPage()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Voir ce qui a changé' }))
    expect(screen.getByRole('button', { name: 'V1', pressed: true })).toBeInTheDocument()
    expect(screen.getByTestId('version-archived')).toHaveTextContent('Votes de la V1 (archivés)')
  })

  it('déjà revoté sur la dernière version : pas de bandeau', async () => {
    listDecisionVoteHistory.mockResolvedValue([vote({ version_id: 'v1' }), vote({ id: 'vote2', version_id: 'v2' })])
    listDecisionVotes.mockResolvedValue([vote({ id: 'vote2', version_id: 'v2' })])
    await renderPage()
    expect(screen.queryByTestId('decision-revote-banner')).not.toBeInTheDocument()
  })

  it('version dépassée pendant l’envoi : message clair et rechargement', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_version_outdated' })
    await renderPage()
    const calls = listDecisionVotes.mock.calls.length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Approuver' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Une nouvelle version vient d’être publiée')
    await waitFor(() => expect(listDecisionVotes.mock.calls.length).toBeGreaterThan(calls))
  })
})

describe('DecisionDetailPage — clôture automatique (BAR-141)', () => {
  it('échéance atteinte, décision encore ouverte : « résultat en cours de calcul »', async () => {
    getDecision.mockResolvedValue({ ...decision, deadline: '2026-01-01T12:00:00Z' })
    await renderPage()
    expect(screen.getByTestId('decision-closing')).toHaveTextContent('Échéance atteinte — résultat en cours de calcul')
    expect(screen.queryByText(/Adoptée|Rejetée/)).not.toBeInTheDocument()
  })

  it('nominatif : jamais de signal d’échec de la clôture automatique, même pour le créateur (BAR-478)', async () => {
    auth.user = { id: 'uid-paul' }
    getDecision.mockResolvedValue({ ...decision, deadline: '2026-01-01T12:00:00Z' })
    await renderPage()
    expect(screen.getByTestId('decision-closing')).toHaveTextContent('Échéance atteinte — résultat en cours de calcul')
    expect(screen.queryByTestId('decision-close-failed')).not.toBeInTheDocument()
    expect(screen.queryByText(/n'a pas abouti/)).not.toBeInTheDocument()
  })

  it('échéance atteinte : plus de consigne « Réponds par Oui… », les votes sont fermés (BAR-478)', async () => {
    getDecision.mockResolvedValue({ ...decision, deadline: '2026-01-01T12:00:00Z' })
    await renderPage()
    expect(screen.queryByTestId('version-vote-hint')).not.toBeInTheDocument()
  })

  it('pas d’échéance : clôture manuelle annoncée', async () => {
    await renderPage()
    expect(screen.getByText("Pas d'échéance — clôture manuelle par l'auteur ou un admin")).toBeInTheDocument()
  })

  it('échéance future : « Clôture automatique le … » à l’heure de Paris', async () => {
    getDecision.mockResolvedValue({ ...decision, deadline: '2099-12-18T19:00:00Z' })
    await renderPage()
    expect(screen.getByText('Clôture automatique le 18 déc. 2099 à 20h00')).toBeInTheDocument()
  })
})

describe('DecisionDetailPage — décision close sans vote (BAR-154)', () => {
  const closedWithoutVotes = () => {
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })
    getDecisionResult.mockResolvedValue(
      result({ verdict: 'rejected', tally: { approve: 0, reject: 0, abstain: 0 }, voters_count: 0, non_voters_count: 5 })
    )
  }

  it('participation : « Aucun vote », sans appel à voter', async () => {
    closedWithoutVotes()
    await renderPage()
    expect(screen.getByTestId('participation-empty')).toHaveTextContent(/^Aucun vote$/)
    expect(screen.queryByText(/sois le premier/)).not.toBeInTheDocument()
  })

  it('verdict : deux phrases', async () => {
    closedWithoutVotes()
    await renderPage()
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      "Personne n'a voté. Sans vote Pour, la proposition est rejetée."
    )
  })

  it('carte de version : plus de consigne « Réponds par Oui… »', async () => {
    closedWithoutVotes()
    await renderPage()
    expect(screen.queryByTestId('version-vote-hint')).not.toBeInTheDocument()
    expect(screen.queryByText(/Réponds par|Répondez par/)).not.toBeInTheDocument()
  })

  it('décision ouverte : appel à voter et consigne au tutoiement, comme le reste du module (Q3, BAR-497)', async () => {
    await renderPage()
    expect(screen.getByTestId('participation-empty')).toHaveTextContent("Personne n'a encore voté — sois le premier.")
    // Texte validé par Charles (BAR-495) : « Ton vote », « Tu as voté. »… le module tutoie.
    expect(screen.getByTestId('version-vote-hint')).toHaveTextContent(/^Réponds par Oui \(Approuver\) ou Non \(Refuser\) dans « Ton vote »\.$/)
  })
})

describe('DecisionDetailPage — systèmes à options (BAR-169)', () => {
  const dateOptions = [
    { id: 'sam', decision_id: 'd1', version_id: 'v2', position: 1, label: null, date_at: '2026-12-12T19:00:00Z' },
    { id: 'dim', decision_id: 'd1', version_id: 'v2', position: 2, label: null, date_at: '2026-12-13T17:00:00Z' },
    // Option d'une version précédente : jamais proposée au vote.
    { id: 'old', decision_id: 'd1', version_id: 'v1', position: 1, label: null, date_at: '2026-12-05T19:00:00Z' },
  ]
  const availability = { ...decision, template_type: 'date' as const, subject: 'date' as const, vote_system: 'availability' as const }

  it('ouverte : bulletin Disponibilités de la dernière version et résultats provisoires', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue(availability)
    listDecisionOptions.mockResolvedValue(dateOptions)
    listDecisionVotes.mockResolvedValue([
      vote({ user_id: 'uid-paul', version_id: 'v2', choice: { availability: { sam: 'yes', dim: 'maybe' } } }),
    ])
    await renderPage()
    expect(screen.getByRole('radiogroup', { name: 'sam. 12 déc. · 20:00' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: /5 déc/ })).toBeNull()
    // Pas de boutons Approuver / Refuser.
    expect(screen.queryByRole('button', { name: 'Approuver' })).toBeNull()
    expect(screen.getByText('Résultats provisoires')).toBeInTheDocument()
    expect(screen.queryByText('✓ Retenu')).toBeNull()

    // Chaque tap enregistre le bulletin, partiel compris (BAR-203).
    expect(screen.queryByTestId('ballot-submit')).toBeNull()
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v2', { system: 'availability', answers: { sam: 'yes' } })
    await user.click(screen.getByTestId('ballot-date-1-no'))
    await waitFor(() =>
      expect(castDecisionBallot).toHaveBeenLastCalledWith('d1', 'v2', { system: 'availability', answers: { sam: 'yes', dim: 'no' } })
    )
  })

  it('relectures dans le désordre : la plus ancienne est ignorée, aucune réponse perdue en base', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue(availability)
    listDecisionOptions.mockResolvedValue(dateOptions)
    await renderPage()

    const r1 = deferred<unknown[]>()
    const r2 = deferred<unknown[]>()
    listDecisionVotes.mockReturnValueOnce(r1.promise).mockReturnValueOnce(r2.promise)
    const mine = (answers: Record<string, string>) => [
      vote({ user_id: 'uid-ines', version_id: 'v2', choice: { availability: answers } }),
    ]

    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await waitFor(() => expect(listDecisionVotes).toHaveBeenCalledTimes(2)) // relecture R1
    await user.click(screen.getByTestId('ballot-date-1-no'))
    await waitFor(() => expect(listDecisionVotes).toHaveBeenCalledTimes(3)) // relecture R2

    // R2 (la plus récente) répond d'abord, puis R1 avec le bulletin plus ancien.
    await act(async () => r2.resolve(mine({ sam: 'yes', dim: 'no' })))
    await act(async () => r1.resolve(mine({ sam: 'yes' })))
    expect(screen.getByTestId('ballot-date-1-no')).toHaveAttribute('aria-checked', 'true')

    // Le tap suivant part du bulletin à jour : la réponse de la date 2 est conservée.
    await user.click(screen.getByTestId('ballot-date-0-maybe'))
    await waitFor(() =>
      expect(castDecisionBallot).toHaveBeenLastCalledWith('d1', 'v2', { system: 'availability', answers: { sam: 'maybe', dim: 'no' } })
    )
  })

  it('close : verdict figé par la base, gagnante en tête du détail', async () => {
    getDecision.mockResolvedValue({ ...availability, status: 'closed' })
    listDecisionOptions.mockResolvedValue(dateOptions)
    getDecisionResult.mockResolvedValue(
      result({
        vote_system: 'availability',
        verdict: 'selected',
        voters_count: 5,
        active_members_count: 6,
        non_voters_count: 1,
        tally: {
          system: 'availability',
          voters: 5,
          top_option_ids: ['dim'],
          options: [
            { option_id: 'sam', position: 1, yes: 3, maybe: 1, no: 1, available: 4 },
            { option_id: 'dim', position: 2, yes: 4, maybe: 0, no: 1, available: 4 },
          ],
        } as never,
      })
    )
    await renderPage()
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Retenu : dim. 13 déc.')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent('4/5 dispo')
    expect(screen.getByText('5 votants sur 6 membres')).toBeInTheDocument()
    const rows = screen.getAllByTestId('option-result-row')
    expect(rows[0]).toHaveTextContent('dim. 13 déc. · 18:00')
    expect(rows[0]).toHaveTextContent('✓ Retenu')
    expect(rows[1]).toHaveTextContent('3 Oui · 1 Si besoin · 1 Non')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — tu n'as pas voté")
  })

  it("options illisibles : message d'erreur et « Réessayer », jamais un bulletin vide", async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue(availability)
    listDecisionOptions.mockRejectedValueOnce(new Error('réseau')).mockResolvedValue(dateOptions)
    await renderPage()
    expect(screen.getByTestId('decision-options-error')).toHaveTextContent("Impossible d'afficher les options de vote.")
    expect(screen.queryByTestId('ballot-submit')).toBeNull()
    expect(screen.queryByText(/sur 0 remplies/)).toBeNull()
    expect(screen.queryByText('Résultats provisoires')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('radiogroup', { name: 'sam. 12 déc. · 20:00' })).toBeInTheDocument()
    expect(screen.queryByTestId('decision-options-error')).toBeNull()
    expect(screen.getByText('Résultats provisoires')).toBeInTheDocument()
  })

  it('options illisibles : « Chargement… » pendant la relecture, puis retour à l’erreur si elle échoue encore', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue(availability)
    const pending = deferred<never>()
    listDecisionOptions.mockRejectedValueOnce(new Error('réseau')).mockReturnValueOnce(pending.promise)
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    const busy = await screen.findByRole('button', { name: 'Chargement…' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveClass('min-h-11')
    expect(listDecisionOptions).toHaveBeenCalledTimes(2)

    pending.reject(new Error('réseau'))
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeEnabled()
    expect(screen.getByTestId('decision-options-error')).toBeInTheDocument()
  })

  it('Pour / Contre : un échec de lecture des options ne change rien', async () => {
    listDecisionOptions.mockRejectedValue(new Error('réseau'))
    await renderPage()
    expect(screen.queryByTestId('decision-options-error')).toBeNull()
    expect(screen.getByRole('button', { name: 'Approuver' })).toBeInTheDocument()
  })

  it('décision « date » close et reprise : son verdict Pour / Contre d’origine reste affiché', async () => {
    getDecision.mockResolvedValue({ ...availability, status: 'closed' })
    getDecisionResult.mockResolvedValue(result({ vote_system: 'approve_reject', verdict: 'adopted' }))
    await renderPage()
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Adoptée')
    expect(screen.queryByTestId('option-results')).toBeNull()
  })
})

describe('DecisionDetailPage — template_type absent (BAR-198)', () => {
  it('sujet « date » sans gabarit : le détail s’affiche avec le badge « Date »', async () => {
    getDecision.mockResolvedValue({ ...decision, template_type: null, subject: 'date', vote_system: 'availability' })
    await renderPage()
    expect(screen.getByTestId('decision-kind')).toHaveTextContent('Date')
  })

  it('sujet « options » sans gabarit : badge « Options »', async () => {
    getDecision.mockResolvedValue({ ...decision, template_type: null, subject: 'options', vote_system: 'choice' })
    await renderPage()
    expect(screen.getByTestId('decision-kind')).toHaveTextContent('Options')
  })

  it('ni gabarit ni sujet connu : pas de badge, mais pas de page blanche', async () => {
    getDecision.mockResolvedValue({ ...decision, template_type: null, subject: null } as unknown as Decision)
    await renderPage()
    expect(screen.queryByTestId('decision-kind')).toBeNull()
  })
})

describe('DecisionDetailPage — en-tête : le système, plus « Oui / Non » (BAR-807)', () => {
  // Sujet « Oui / Non » à la création : gabarit `binary` et sujet `question` (fixture `decision`).
  const options = ['Intro', 'Ballade', 'Rappel'].map((label, i) => ({
    id: `o${i}`,
    decision_id: 'd1',
    version_id: 'v2',
    position: i + 1,
    label,
    date_at: null,
  }))

  it.each([
    ['ranking', 'Classer'],
    ['elimination', 'Élimination'],
    ['majority_judgment', 'Mentions'],
    ['choice', 'Choisir une option'],
  ] as const)('%s : l’en-tête porte « %s », à côté de « Nominatif »', async (vote_system, label) => {
    getDecision.mockResolvedValue({ ...decision, vote_system })
    listDecisionOptions.mockResolvedValue(options)
    await renderPage()
    expect(screen.getByTestId('decision-kind')).toHaveTextContent(new RegExp(`^${label}$`))
    expect(screen.getByTestId('decision-kind').parentElement).toHaveTextContent('Nominatif')
  })

  it('Pour / Contre : l’en-tête garde « Oui / Non »', async () => {
    await renderPage()
    expect(screen.getByTestId('decision-kind')).toHaveTextContent(/^Oui \/ Non$/)
  })
})

describe('DecisionDetailPage — Mentions, Classer, Élimination (lot 6, BAR-879)', () => {
  const songs = [
    { id: 'a', decision_id: 'd1', version_id: 'v2', position: 1, label: 'Intro', date_at: null },
    { id: 'b', decision_id: 'd1', version_id: 'v2', position: 2, label: 'Ballade', date_at: null },
    { id: 'c', decision_id: 'd1', version_id: 'v2', position: 3, label: 'Rappel', date_at: null },
  ]
  const ranking = { ...decision, subject: 'options' as const, vote_system: 'ranking' as const }
  const members = {
    members: [
      { email: 'ines@groupe.fr', name: 'Inès', authUids: ['uid-ines'] },
      { email: 'paul@groupe.fr', name: 'Paul', authUids: ['uid-paul'] },
      { email: 'lea@groupe.fr', name: 'Léa', authUids: ['uid-lea'] },
    ],
    identitiesComplete: true,
  }

  it('ouverte en nominatif : bulletin, « Résultat affiché après la clôture. » et participation sans contenu (B7)', async () => {
    getDecision.mockResolvedValue(ranking)
    listDecisionOptions.mockResolvedValue(songs)
    listActiveMembers.mockResolvedValue(members)
    // La base ne renvoie que ton bulletin (L6-9) : la participation vient de decision_voters.
    listDecisionVotes.mockResolvedValue([])
    listDecisionVoters.mockResolvedValue(['paul@groupe.fr', 'lea@groupe.fr'])
    await renderPage()
    expect(listDecisionVoters).toHaveBeenCalledWith('d1')
    expect(screen.getByTestId('ballot-ranking')).toBeInTheDocument()
    expect(screen.getByTestId('result-pending')).toHaveTextContent(/^Résultat affiché après la clôture\.$/)
    expect(screen.queryByText('Résultats provisoires')).toBeNull()
    expect(screen.queryByText(/votants? pour publier/)).toBeNull()
    expect(screen.getByTestId('participation-count')).toHaveTextContent('2/3 ont voté')
    expect(screen.queryByText('Voir le vote de chacun')).toBeNull()
  })

  it('decision_voters illisible → jamais « 1/3 » tiré de mon seul bulletin', async () => {
    getDecision.mockResolvedValue(ranking)
    listDecisionOptions.mockResolvedValue(songs)
    listActiveMembers.mockResolvedValue(members)
    listDecisionVotes.mockResolvedValue([
      vote({ id: 'v-ines', version_id: 'v2', user_id: 'uid-ines', voter_email: 'ines@groupe.fr', choice: { ranking: ['b', 'a', 'c'] } }),
    ])
    listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
    await renderPage()
    await waitFor(() => expect(listDecisionVoters).toHaveBeenCalledWith('d1'))
    expect(screen.queryByTestId('participation-count')?.textContent ?? '').not.toMatch(/1\/3/)
    // BAR-940 : ni compteur ni « En attente » inventés, mais l'erreur et « Réessayer ».
    expect(screen.queryByTestId('participation-count')).toBeNull()
    expect(screen.queryByTestId('pending-names')).toBeNull()
    expect(screen.getByTestId('decision-participation-error')).toHaveTextContent("Participation indisponible pour l'instant.")
    expect(within(screen.getByTestId('decision-participation-error')).getByRole('button', { name: 'Réessayer' })).toBeEnabled()
    // Le reste de la fiche ne bouge pas : ton vote et « Résultat affiché après la clôture. ».
    expect(screen.getByTestId('my-ranking')).toBeInTheDocument()
    expect(screen.getByTestId('result-pending')).toBeInTheDocument()
  })

  describe('liste des votants illisible (BAR-940)', () => {
    const myBallot = () =>
      vote({ id: 'v-ines', version_id: 'v2', user_id: 'uid-ines', voter_email: 'ines@groupe.fr', choice: { ranking: ['b', 'a', 'c'] } })
    const everyone = ['ines@groupe.fr', 'lea@groupe.fr', 'paul@groupe.fr']

    beforeEach(() => {
      getDecision.mockResolvedValue(ranking)
      listDecisionOptions.mockResolvedValue(songs)
      listActiveMembers.mockResolvedValue(members)
      listDecisionVotes.mockResolvedValue([myBallot()])
    })

    it('« Réessayer » relit la liste : la vraie participation revient', async () => {
      listDecisionVoters.mockRejectedValueOnce(new Error('rpc decision_voters: 500')).mockResolvedValue(everyone)
      await renderPage()
      const block = await screen.findByTestId('decision-participation-error')
      await userEvent.setup().click(within(block).getByRole('button', { name: 'Réessayer' }))
      expect(await screen.findByTestId('participation-count')).toHaveTextContent('3/3 ont voté')
      expect(screen.queryByTestId('decision-participation-error')).toBeNull()
    })

    it('carte Participation : le message et « Réessayer » (44 px) remplacent compteur, barre et avatars, dans la carte (BAR-941)', async () => {
      listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      const card = await screen.findByRole('region', { name: 'Participation' })
      // Lecteur d'écran : le message est dans la carte (`role="alert"`), pas dans une notification.
      const alert = within(card).getByRole('alert')
      expect(alert).toHaveTextContent("Participation indisponible pour l'instant.")
      expect(within(alert).getByRole('button', { name: 'Réessayer' })).toHaveClass('min-h-11')
      expect(within(card).queryByRole('progressbar')).toBeNull()
      expect(within(card).queryByTestId('participation-count')).toBeNull()
      // La ligne de B7 reste affichée, et ton propre état ne dépend pas de decision_voters.
      expect(screen.getByTestId('result-pending')).toHaveTextContent(/^Résultat affiché après la clôture\.$/)
      expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote est enregistré')
    })

    it('pas encore voté : « Tu n’as pas encore voté. » reste affiché sans la liste des votants (BAR-941)', async () => {
      listDecisionVotes.mockResolvedValue([])
      listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      expect(await screen.findByTestId('decision-participation-error')).toBeInTheDocument()
      expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
    })

    it('hors ligne : même texte, « Réessayer » échoue encore ; au retour du réseau, la fiche relit seule (BAR-941)', async () => {
      const offline = () => new TypeError('Failed to fetch')
      listDecisionVoters.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline()).mockResolvedValue(everyone)
      await renderPage()
      const block = await screen.findByTestId('decision-participation-error')
      expect(block).toHaveTextContent("Participation indisponible pour l'instant.")

      await userEvent.setup().click(within(block).getByRole('button', { name: 'Réessayer' }))
      await waitFor(() => expect(listDecisionVoters).toHaveBeenCalledTimes(2))
      expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeEnabled()
      expect(screen.getByTestId('decision-participation-error')).toHaveTextContent("Participation indisponible pour l'instant.")

      // La connexion revient : relecture sans attendre un tap.
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })
      expect(await screen.findByTestId('participation-count')).toHaveTextContent('3/3 ont voté')
      expect(screen.queryByTestId('decision-participation-error')).toBeNull()
      expect(listDecisionVoters).toHaveBeenCalledTimes(3)

      // Participation connue : un autre retour du réseau ne relance rien.
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })
      expect(listDecisionVoters).toHaveBeenCalledTimes(3)
    })

    it('relecture ratée : la liste d’avant n’est pas gardée (elle peut dater d’une autre version)', async () => {
      // 1re lecture : options illisibles (« Réessayer »), liste des votants lue.
      listDecisionOptions.mockRejectedValueOnce(new Error('boom'))
      listDecisionVoters.mockResolvedValueOnce(everyone).mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      expect(screen.getByTestId('participation-count')).toHaveTextContent('3/3 ont voté')
      await userEvent.setup().click(within(screen.getByTestId('decision-options-error')).getByRole('button', { name: 'Réessayer' }))
      expect(await screen.findByTestId('decision-participation-error')).toBeInTheDocument()
      expect(screen.queryByTestId('participation-count')).toBeNull()
    })

    it('clôture manuelle : confirmation sans chiffre inventé', async () => {
      auth.user = { id: 'uid-paul' }
      listDecisionVotes.mockResolvedValue([])
      listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: "Plus d'actions" }))
      await user.click(await screen.findByRole('menuitem', { name: 'Clôturer' }))
      const dialog = await screen.findByRole('alertdialog', { name: 'Clôturer la décision ?' })
      expect(dialog).toHaveTextContent("Impossible de vérifier qui n'a pas encore voté. Clôturer quand même ?")
      expect(dialog).not.toHaveTextContent(/\d+ membres? n'(ont|a) pas encore voté/)
      expect(closeDecision).not.toHaveBeenCalled()
    })

    it('nouvelle version : l’avertissement de remise à zéro reste affiché, sans chiffre (jamais « 1 vote »)', async () => {
      // Paul, créateur, a voté : il ne lit que son bulletin (L6-9) ; Inès et Léa ont voté aussi.
      auth.user = { id: 'uid-paul' }
      listDecisionVotes.mockResolvedValue([
        vote({ id: 'v-paul', version_id: 'v2', user_id: 'uid-paul', voter_email: 'paul@groupe.fr', choice: { ranking: ['a', 'b', 'c'] } }),
      ])
      listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      await userEvent.setup().click(screen.getByRole('button', { name: /Ajouter une version/ }))
      const warning = await screen.findByTestId('version-votes-reset-warning')
      // BAR-941 : prudent, sans chiffre ni affirmation qu'il y a des votes.
      expect(warning).toHaveTextContent(
        'Publier une nouvelle version remet tous les votes à zéro. Des votes ont peut-être déjà été enregistrés : ceux qui ont voté devront revoter.'
      )
      expect(warning).not.toHaveTextContent(/membre qui a voté|\d+ membres/)
    })
  })

  // Suite 1 de Victor sur #151 : le toast confirme la remise à zéro sans affirmer plus que l'encart
  // de la fenêtre (« Des votes ont peut-être déjà été enregistrés », BAR-941).
  describe('toast après une nouvelle version (BAR-1001)', () => {
    beforeEach(() => {
      // Paul, créateur, publie la version 3 ; les options de la version 2 sont reprises.
      auth.user = { id: 'uid-paul' }
      getDecision.mockResolvedValue(ranking)
      listDecisionOptions.mockResolvedValue(songs)
      listActiveMembers.mockResolvedValue(members)
    })

    async function publishVersion3({ confirmReset }: { confirmReset: boolean }) {
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: /Ajouter une version/ }))
      await user.click(await screen.findByRole('button', { name: 'Publier la version 3' }))
      if (confirmReset) {
        await user.click(await screen.findByRole('button', { name: 'Publier et remettre à zéro' }))
      }
      await waitFor(() => expect(addDecisionVersion).toHaveBeenCalledTimes(1))
    }

    it('participation inconnue : « Votes éventuels remis à zéro. », sans affirmer qu’il y en a eu', async () => {
      listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
      await renderPage()
      await publishVersion3({ confirmReset: true })
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith({
          title: 'Version 3 publiée',
          description: 'Votes éventuels remis à zéro.',
        })
      )
      expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ description: 'Votes remis à zéro.' }))
    })

    it('votes connus : « Votes remis à zéro. »', async () => {
      listDecisionVoters.mockResolvedValue(['lea@groupe.fr', 'paul@groupe.fr'])
      await renderPage()
      await publishVersion3({ confirmReset: true })
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith({ title: 'Version 3 publiée', description: 'Votes remis à zéro.' })
      )
    })

    it('aucun vote : ni confirmation ni remise à zéro annoncée', async () => {
      listDecisionVoters.mockResolvedValue([])
      await renderPage()
      await publishVersion3({ confirmReset: false })
      await waitFor(() => expect(toast).toHaveBeenCalledWith({ title: 'Version 3 publiée', description: undefined }))
    })
  })

  // Suite 3 de Victor sur #151 : la relecture qui découvre la clôture lit encore decision_voters,
  // car sa condition porte sur la décision d'avant (lectures lancées ensemble). Choix assumé
  // (BAR-1001) : la liste n'est plus lue une fois la décision close, même si cette lecture échoue.
  it('relecture qui découvre la clôture : sa lecture de decision_voters, même ratée, est sans effet (BAR-1001)', async () => {
    const deadline = '2026-01-01T12:00:00Z'
    const ballot = (who: string, order: string[]) =>
      vote({ id: `v-${who}`, version_id: 'v2', user_id: `uid-${who}`, voter_email: `${who}@groupe.fr`, choice: { ranking: order } })
    // Échéance passée, décision encore ouverte : la fiche relit jusqu'à la clôture (BAR-141).
    getDecision
      .mockResolvedValueOnce({ ...ranking, deadline })
      .mockResolvedValue({ ...ranking, deadline, status: 'closed' })
    listDecisionOptions.mockResolvedValue(songs)
    listActiveMembers.mockResolvedValue(members)
    // Décision close : la base laisse lire tous les bulletins (L6-9).
    listDecisionVotes.mockResolvedValueOnce([]).mockResolvedValue([ballot('lea', ['a', 'b', 'c']), ballot('paul', ['a', 'c', 'b'])])
    listDecisionVoters
      .mockResolvedValueOnce(['lea@groupe.fr', 'paul@groupe.fr'])
      .mockRejectedValue(new Error('rpc decision_voters: 500'))
    getDecisionResult.mockResolvedValue(
      result({
        vote_system: 'ranking',
        verdict: 'selected',
        voters_count: 2,
        active_members_count: 3,
        non_voters_count: 1,
        tally: {
          system: 'ranking',
          voters: 2,
          max_points: 4,
          top_option_ids: ['a'],
          first_places_tiebreak: false,
          options: [
            { option_id: 'a', position: 1, label: 'Intro', date_at: null, rank: 1, points: 4, first_places: 2 },
            { option_id: 'b', position: 2, label: 'Ballade', date_at: null, rank: 2, points: 1, first_places: 0 },
            { option_id: 'c', position: 3, label: 'Rappel', date_at: null, rank: 2, points: 1, first_places: 0 },
          ],
        } as never,
      })
    )
    await renderPage()
    expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('Retenu : Intro')
    // 1re lecture au chargement, 2e par la relecture qui découvre la clôture (en échec ici).
    expect(listDecisionVoters).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('participation-count')).toHaveTextContent('2/3 ont voté')
    expect(screen.queryByTestId('decision-participation-error')).toBeNull()
  })

  it('close en nominatif : verdict figé, « Classement du groupe », « Voir le vote de chacun » et ton vote', async () => {
    const user = userEvent.setup()
    getDecision.mockResolvedValue({ ...ranking, status: 'closed' })
    listDecisionOptions.mockResolvedValue(songs)
    listActiveMembers.mockResolvedValue(members)
    listDecisionVotes.mockResolvedValue([
      vote({ id: 'v-ines', version_id: 'v2', user_id: 'uid-ines', voter_email: 'ines@groupe.fr', choice: { ranking: ['b', 'a', 'c'] } }),
      vote({ id: 'v-paul', version_id: 'v2', user_id: 'uid-paul', voter_email: 'paul@groupe.fr', choice: { ranking: ['a', 'b', 'c'] } }),
    ])
    getDecisionResult.mockResolvedValue(
      result({
        vote_system: 'ranking',
        verdict: 'selected',
        voters_count: 2,
        active_members_count: 3,
        non_voters_count: 1,
        tally: {
          system: 'ranking',
          voters: 2,
          max_points: 4,
          top_option_ids: ['a'],
          first_places_tiebreak: true,
          options: [
            { option_id: 'a', position: 1, label: 'Intro', date_at: null, rank: 1, points: 3, first_places: 1 },
            { option_id: 'b', position: 2, label: 'Ballade', date_at: null, rank: 2, points: 3, first_places: 1 },
            { option_id: 'c', position: 3, label: 'Rappel', date_at: null, rank: 3, points: 0, first_places: 0 },
          ],
        } as never,
      })
    )
    await renderPage()
    expect(listDecisionVoters).not.toHaveBeenCalled()
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Retenu : Intro')
    expect(screen.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'selected')
    expect(screen.getByTestId('ranking-results')).toHaveTextContent('Classement du groupe')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Vote clos — ton vote : 1. Ballade · 2. Intro · 3. Rappel')
    await user.click(screen.getByRole('button', { name: 'Voir le vote de chacun' }))
    expect(screen.getByTestId('each-vote')).toHaveTextContent('Inès : 1. Ballade · 2. Intro · 3. Rappel')
    expect(screen.getByTestId('each-vote')).toHaveTextContent('Paul : 1. Intro · 2. Ballade · 3. Rappel')
  })

  it('close sans résultat lisible : « Impossible d’afficher le résultat », jamais un verdict par défaut', async () => {
    getDecision.mockResolvedValue({ ...ranking, vote_system: 'elimination' as const, status: 'closed' })
    listDecisionOptions.mockResolvedValue(songs)
    getDecisionResult.mockRejectedValue(new Error('boom'))
    await renderPage()
    expect(screen.queryByTestId('decision-verdict')).toBeNull()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()
  })
})
