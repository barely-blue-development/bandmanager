import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import type { Decision } from '@/lib/decisions'
import { emptyDraft, loadDraft, saveDraft } from '@/lib/decision-draft'

const listDecisions = vi.fn()
const listAllDecisionVotes = vi.fn()
const listActiveMembers = vi.fn()
const listDecisionResults = vi.fn()
const listMyDecisionVoteHistory = vi.fn()
// Lot 6 (BAR-879) : qui a voté en nominatif ouvert (RPC decision_voters).
const listDecisionVoters = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'uid-ines' }, appUser: { email: 'ines@x.fr' } }) }))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  listDecisions: () => listDecisions(),
  listAllDecisionVotes: () => listAllDecisionVotes(),
  listDecisionResults: () => listDecisionResults(),
  listMyDecisionVoteHistory: (...args: unknown[]) => listMyDecisionVoteHistory(...args),
  listDecisionVoters: (...args: unknown[]) => listDecisionVoters(...args),
}))
vi.mock('@/lib/app-users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-users')>()),
  listActiveMembers: () => listActiveMembers(),
}))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))
// Lot 5 (BAR-413) : participations aux votes anonymes, lues en une seule requête pour la liste.
const listAllDecisionParticipations = vi.fn()
vi.mock('@/lib/decision-participations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-participations')>()),
  listAllDecisionParticipations: () => listAllDecisionParticipations(),
}))

import DecisionsPage from '@/app/decisions/DecisionsPage'

function decision(id: string, title: string, status: Decision['status'] = 'open'): Decision {
  return {
    id,
    title,
    description: null,
    template_type: 'binary',
    subject: 'question',
    vote_system: 'approve_reject',
    privacy: 'nominative',
    auto_close_when_all_voted: true,
    client_request_id: null,
    status,
    created_by: 'uid-paul',
    deadline: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  }
}

const members = {
  identitiesComplete: true,
  members: [
    { email: 'ines@x.fr', name: 'Inès', authUids: ['uid-ines'] },
    { email: 'paul@x.fr', name: 'Paul', authUids: ['uid-paul'] },
  ],
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DecisionsPage />
    </MemoryRouter>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  listDecisions.mockReset().mockResolvedValue([
    decision('a', 'Affiche du concert'),
    decision('b', 'Setlist de Nantes'),
    decision('c', 'Ancienne décision', 'closed'),
  ])
  listAllDecisionVotes.mockReset().mockResolvedValue([
    { decision_id: 'b', user_id: 'uid-ines', vote: 'approve' },
    { decision_id: 'b', user_id: 'uid-paul', vote: 'reject' },
  ])
  listActiveMembers.mockReset().mockResolvedValue(members)
  listDecisionResults.mockReset().mockResolvedValue([])
  listMyDecisionVoteHistory.mockReset().mockResolvedValue([])
  listDecisionVoters.mockReset().mockResolvedValue([])
})

describe('DecisionsPage', () => {
  it('affiche « À toi de voter », puis « En cours », puis « Clôturées » repliée', async () => {
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    expect(within(toVote).getByRole('link', { name: /Affiche du concert/ })).toHaveTextContent('0/2 ont voté')

    const inProgress = screen.getByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /Setlist de Nantes/ })
    expect(card).toHaveTextContent('Ton vote : Approuver')
    expect(card).toHaveTextContent('2/2 ont voté')
    expect(within(card).queryByRole('button')).toBeNull()

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings[0]).toMatch(/^À toi de voter/)
    expect(headings[1]).toMatch(/^En cours/)
    expect(headings[2]).toMatch(/^Clôturées/)

    const toggle = screen.getByRole('button', { name: /Clôturées/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: /Ancienne décision/ })).toBeNull()
    await userEvent.setup().click(toggle)
    expect(screen.getByRole('link', { name: /Ancienne décision/ })).toBeInTheDocument()
  })

  it("propose Réessayer quand le chargement échoue", async () => {
    listDecisions.mockRejectedValueOnce(new Error('Failed to fetch'))
    renderPage()
    expect(await screen.findByText('Impossible de charger les décisions.')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('link', { name: /Affiche du concert/ })).toBeInTheDocument()
  })

  it('sans brouillon : bouton « Nouvelle décision » vers l’écran plein écran', async () => {
    renderPage()
    await screen.findByRole('region', { name: /À toi de voter/ })
    expect(screen.getByRole('link', { name: 'Nouvelle décision' })).toHaveAttribute('href', '/decisions/new')
    expect(screen.queryByTestId('decision-draft-card')).toBeNull()
  })

  it('avec un brouillon : « Reprendre le brouillon » et carte supprimable (BAR-141)', async () => {
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche de Lyon' })
    renderPage()
    await screen.findByRole('region', { name: /À toi de voter/ })
    expect(screen.getByRole('link', { name: 'Reprendre le brouillon' })).toHaveAttribute('href', '/decisions/new')
    const card = screen.getByTestId('decision-draft-card')
    expect(card).toHaveTextContent('Affiche de Lyon')
    expect(card).toHaveTextContent("modifié à l'instant")

    const user = userEvent.setup()
    await user.click(within(card).getByRole('button', { name: 'Supprimer le brouillon' }))
    await user.click(await screen.findByRole('button', { name: 'Supprimer' }))
    expect(screen.queryByTestId('decision-draft-card')).toBeNull()
    expect(loadDraft('uid-ines')).toBeNull()
    expect(screen.getByRole('link', { name: 'Nouvelle décision' })).toBeInTheDocument()
  })
})

describe('DecisionsPage — lot 2 (BAR-141)', () => {
  it('décision close : la carte affiche le verdict figé et la participation à la clôture', async () => {
    listDecisionResults.mockResolvedValue([
      {
        decision_id: 'c',
        verdict: 'adopted',
        tally: { approve: 2, reject: 0, abstain: 0 },
        active_members_count: 3,
        non_voters_count: 1,
      },
    ])
    renderPage()
    await userEvent.setup().click(await screen.findByRole('button', { name: /Clôturées/ }))
    const card = screen.getByRole('link', { name: /Ancienne décision/ })
    expect(within(card).getByTestId('decision-card-verdict')).toHaveTextContent('Adoptée')
    expect(card).toHaveTextContent('2/3 ont voté')
  })

  it('résultat illisible : « Clôturée », sans verdict inventé', async () => {
    listDecisionResults.mockRejectedValue(new Error('Failed to fetch'))
    renderPage()
    await userEvent.setup().click(await screen.findByRole('button', { name: /Clôturées/ }))
    const card = screen.getByRole('link', { name: /Ancienne décision/ })
    expect(within(card).getByTestId('decision-card-verdict')).toHaveTextContent('Clôturée')
  })

  it('nouvelle version après mon vote : « À revoter » dans « À toi de voter »', async () => {
    listMyDecisionVoteHistory.mockResolvedValue([{ decision_id: 'a', version_id: 'v1' }])
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    const card = within(toVote).getByRole('link', { name: /Affiche du concert/ })
    expect(within(card).getByTestId('decision-card-revote')).toHaveTextContent('À revoter')
    expect(listMyDecisionVoteHistory).toHaveBeenCalledWith('uid-ines', 'ines@x.fr')
  })
})

describe('DecisionsPage — bulletin sur la dernière version (BAR-954)', () => {
  // Fixtures conformes à la base : cast_decision_ballot enregistre `vote = null`, le choix est dans
  // `choice` (migration 20261212120000). Seul « Pour / Contre » porte une valeur `vote`.
  const ballots = [
    { system: 'availability', subject: 'date', choice: { availability: { 'opt-1': 'yes' } } },
    { system: 'choice', subject: 'options', choice: { options: ['opt-1'] } },
    { system: 'rating', subject: 'options', choice: { ratings: { 'opt-1': 4 } } },
  ] as const
  const ballotDecision = (system: Decision['vote_system'], subject: Decision['subject']): Decision => ({
    ...decision('o', 'Salle de la soirée de lancement'),
    template_type: null,
    subject,
    vote_system: system,
  })

  it.each(ballots)('$system : j’ai voté sur la dernière version → « Tu as voté » dans « En cours », jamais « À revoter »', async ({ system, subject, choice }) => {
    listDecisions.mockResolvedValue([ballotDecision(system, subject)])
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'o', user_id: 'uid-ines', voter_email: 'ines@x.fr', vote: null, choice },
    ])
    // L'historique lit toutes les versions, la dernière comprise : la décision y figure.
    listMyDecisionVoteHistory.mockResolvedValue([{ decision_id: 'o', version_id: 'v1' }])
    renderPage()
    const inProgress = await screen.findByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /Salle de la soirée de lancement/ })
    expect(card).toHaveTextContent('Tu as voté')
    expect(within(card).queryByTestId('decision-card-revote')).toBeNull()
    expect(card).not.toHaveTextContent('À voter')
    expect(card).not.toHaveTextContent('Ton vote :')
    expect(card).toHaveTextContent('1/2 ont voté')
    expect(screen.queryByRole('region', { name: /À toi de voter/ })).toBeNull()
  })

  it('historique illisible : « Tu as voté » quand même, jamais « À voter » sur une décision rangée « En cours »', async () => {
    listDecisions.mockResolvedValue([ballotDecision('choice', 'options')])
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'o', user_id: 'uid-ines', voter_email: 'ines@x.fr', vote: null, choice: { options: ['opt-1'] } },
    ])
    listMyDecisionVoteHistory.mockRejectedValue(new Error('Failed to fetch'))
    renderPage()
    const inProgress = await screen.findByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /Salle de la soirée de lancement/ })
    expect(card).toHaveTextContent('Tu as voté')
    expect(card).not.toHaveTextContent('À voter')
  })

  it('nouvelle version après mon bulletin : « À revoter » dans « À toi de voter »', async () => {
    listDecisions.mockResolvedValue([ballotDecision('choice', 'options')])
    // Seul Paul a voté sur la dernière version ; mon bulletin est sur la précédente.
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'o', user_id: 'uid-paul', voter_email: 'paul@x.fr', vote: null, choice: { options: ['opt-2'] } },
    ])
    listMyDecisionVoteHistory.mockResolvedValue([{ decision_id: 'o', version_id: 'v1' }])
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    const card = within(toVote).getByRole('link', { name: /Salle de la soirée de lancement/ })
    expect(within(card).getByTestId('decision-card-revote')).toHaveTextContent('À revoter')
    expect(card).not.toHaveTextContent('Tu as voté')
  })

  it('bulletin d’un autre compte de la même personne (même e-mail membre) : « Tu as voté »', async () => {
    listDecisions.mockResolvedValue([ballotDecision('rating', 'options')])
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'o', user_id: 'uid-ines-ancien', voter_email: 'ines@x.fr', vote: null, choice: { ratings: { 'opt-1': 5 } } },
    ])
    renderPage()
    const inProgress = await screen.findByRole('region', { name: /En cours/ })
    expect(within(inProgress).getByRole('link', { name: /Salle de la soirée de lancement/ })).toHaveTextContent('Tu as voté')
  })
})

describe('DecisionsPage — lot 3, template_type absent (BAR-170)', () => {
  it('affiche la liste quand une décision n’a pas de template_type (sujet seul)', async () => {
    const sansModele = {
      ...decision('d', 'Couleur du merch'),
      template_type: null,
      subject: 'options',
      vote_system: 'choice',
    } as unknown as Decision
    listDecisions.mockResolvedValue([decision('a', 'Affiche du concert'), sansModele])
    renderPage()
    expect(await screen.findByText('Couleur du merch')).toBeInTheDocument()
    expect(screen.getByText('Affiche du concert')).toBeInTheDocument()
  })
})

describe('DecisionsPage — badge des décisions sans gabarit (BAR-198)', () => {
  it('le badge reprend le sujet quand template_type est NULL', async () => {
    const sansModele = { ...decision('d', 'Date du concert de Lyon'), template_type: null, subject: 'date' } as unknown as Decision
    listDecisions.mockResolvedValue([sansModele])
    renderPage()
    const titre = await screen.findByText('Date du concert de Lyon')
    expect(titre.closest('a')).toHaveTextContent('Date')
    expect(screen.getByTestId('decision-kind')).toHaveTextContent(/^Date$/)
  })
})

describe('DecisionsPage — pastille du système, plus « Oui / Non » (BAR-807)', () => {
  beforeEach(() => {
    listAllDecisionParticipations.mockReset().mockResolvedValue([])
  })

  it('sujet « Oui / Non » : chaque carte porte son système ; Pour / Contre garde « Oui / Non », « Anonyme » reste', async () => {
    // `decision()` : gabarit `binary`, sujet `question`, comme une décision créée avec le sujet « Oui / Non ».
    listDecisions.mockResolvedValue([
      decision('a', 'Affiche du concert'),
      { ...decision('o', 'Morceau d’ouverture'), vote_system: 'choice' },
      { ...decision('n', 'Visuels de l’affiche'), vote_system: 'rating' },
      { ...decision('m', 'Salle de la release'), vote_system: 'majority_judgment' },
      { ...decision('r', 'Ordre du rappel'), vote_system: 'ranking' },
      { ...decision('e', 'Nom de l’album'), vote_system: 'elimination', privacy: 'anonymous' },
    ])
    renderPage()
    await screen.findByRole('link', { name: /Nom de l’album/ })
    const kindOf = (title: string) => within(screen.getByRole('link', { name: new RegExp(title) })).getByTestId('decision-kind')
    expect(kindOf('Affiche du concert')).toHaveTextContent(/^Oui \/ Non$/)
    expect(kindOf('Morceau d’ouverture')).toHaveTextContent(/^Choisir une option$/)
    expect(kindOf('Visuels de l’affiche')).toHaveTextContent(/^Noter$/)
    expect(kindOf('Salle de la release')).toHaveTextContent(/^Mentions$/)
    expect(kindOf('Ordre du rappel')).toHaveTextContent(/^Classer$/)
    expect(kindOf('Nom de l’album')).toHaveTextContent(/^Élimination$/)
    expect(screen.getByRole('link', { name: /Nom de l’album/ })).toHaveTextContent('Anonyme')
    expect(screen.getAllByTestId('decision-kind').filter((badge) => badge.textContent === 'Oui / Non')).toHaveLength(1)
  })
})

describe('DecisionsPage — vote anonyme (BAR-413)', () => {
  const anonyme = (id: string, title: string, status: Decision['status'] = 'open'): Decision => ({
    ...decision(id, title, status),
    privacy: 'anonymous',
  })

  beforeEach(() => {
    listAllDecisionParticipations.mockReset().mockResolvedValue([])
  })

  it('ouverte, j’ai voté : « Tu as voté », jamais « Ton vote : … », et badge « Anonyme »', async () => {
    listDecisions.mockResolvedValue([anonyme('x', 'On change de batteur ?')])
    listAllDecisionParticipations.mockResolvedValue([{ decision_id: 'x', voter_email: 'ines@x.fr' }])
    renderPage()
    const inProgress = await screen.findByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /On change de batteur/ })
    expect(card).toHaveTextContent('Tu as voté')
    expect(card).not.toHaveTextContent(/Ton vote/)
    expect(card).toHaveTextContent('1/2 ont voté')
    const badge = within(card).getByTestId('decision-privacy')
    expect(badge).toHaveAttribute('data-privacy', 'anonymous')
    expect(badge).toHaveTextContent('Anonyme')
    // Qui a voté vient de la table des participations, en une seule requête pour toute la liste.
    expect(listAllDecisionParticipations).toHaveBeenCalledTimes(1)
  })

  it('ouverte, je n’ai pas voté : « À voter » dans « À toi de voter », la participation des autres est comptée', async () => {
    listDecisions.mockResolvedValue([anonyme('x', 'On change de batteur ?')])
    listAllDecisionParticipations.mockResolvedValue([{ decision_id: 'x', voter_email: 'paul@x.fr' }])
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    const card = within(toVote).getByRole('link', { name: /On change de batteur/ })
    expect(card).toHaveTextContent('À voter')
    expect(card).not.toHaveTextContent('Tu as voté')
    expect(card).toHaveTextContent('1/2 ont voté')
  })

  it('tous les membres ont voté : « Résultat en cours de calcul » (la base clôt dans la minute)', async () => {
    listDecisions.mockResolvedValue([anonyme('x', 'On change de batteur ?')])
    listAllDecisionParticipations.mockResolvedValue([
      { decision_id: 'x', voter_email: 'ines@x.fr' },
      { decision_id: 'x', voter_email: 'paul@x.fr' },
    ])
    renderPage()
    const card = await screen.findByRole('link', { name: /On change de batteur/ })
    expect(card).toHaveTextContent('Résultat en cours de calcul')
    expect(card).toHaveTextContent('2/2 ont voté')
  })

  it('nominative : aucun badge de mode, et aucune lecture des participations', async () => {
    renderPage()
    await screen.findByRole('region', { name: /À toi de voter/ })
    expect(screen.queryByTestId('decision-privacy')).toBeNull()
    expect(listAllDecisionParticipations).not.toHaveBeenCalled()
  })

  it('close sous le seuil : badge « Sans résultat » (withheld), jamais « Rejetée »', async () => {
    listDecisions.mockResolvedValue([anonyme('s4', 'On joue au festival de juin ?', 'closed')])
    listDecisionResults.mockResolvedValue([
      {
        decision_id: 's4',
        vote_system: 'approve_reject',
        verdict: 'withheld',
        tally: { system: 'approve_reject', voters: 2 },
        voters_count: 2,
        active_members_count: 5,
        non_voters_count: 3,
        privacy: 'anonymous',
      },
    ])
    renderPage()
    await userEvent.setup().click(await screen.findByRole('button', { name: /Clôturées/ }))
    const card = screen.getByRole('link', { name: /festival de juin/ })
    const verdict = within(card).getByTestId('decision-card-verdict')
    expect(verdict).toHaveAttribute('data-outcome', 'withheld')
    expect(verdict).toHaveTextContent('Sans résultat')
    expect(card).not.toHaveTextContent(/Rejet/)
    expect(card).toHaveTextContent('2/5 ont voté')
    expect(within(card).getByTestId('decision-privacy')).toHaveAttribute('data-privacy', 'anonymous')
  })

  it('close à 3 votants ou plus : verdict publié, comme en nominatif', async () => {
    listDecisions.mockResolvedValue([
      { ...anonyme('s3', 'Date du concert de printemps', 'closed'), vote_system: 'availability', subject: 'date', template_type: null },
    ])
    listDecisionResults.mockResolvedValue([
      {
        decision_id: 's3',
        vote_system: 'availability',
        verdict: 'selected',
        tally: { system: 'availability', voters: 3, options: [], top_option_ids: [] },
        voters_count: 3,
        active_members_count: 5,
        non_voters_count: 2,
        privacy: 'anonymous',
      },
    ])
    renderPage()
    await userEvent.setup().click(await screen.findByRole('button', { name: /Clôturées/ }))
    const card = screen.getByRole('link', { name: /concert de printemps/ })
    const verdict = within(card).getByTestId('decision-card-verdict')
    expect(verdict).toHaveAttribute('data-outcome', 'selected')
    expect(verdict).toHaveTextContent('Date retenue')
    expect(card).toHaveTextContent('3/5 ont voté')
  })

  it('participations illisibles : « Réessayer », comme pour les votes — jamais « À voter » sur une décision déjà votée', async () => {
    listDecisions.mockResolvedValue([anonyme('x', 'On change de batteur ?')])
    listAllDecisionParticipations
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValue([{ decision_id: 'x', voter_email: 'ines@x.fr' }])
    renderPage()
    expect(await screen.findByText('Impossible de charger les décisions.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /On change de batteur/ })).toBeNull()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }))
    const card = await screen.findByRole('link', { name: /On change de batteur/ })
    expect(card).toHaveTextContent('Tu as voté')
    expect(card).not.toHaveTextContent('À voter')
  })
})

describe('DecisionsPage — lot 6 nominatif ouvert (B7, BAR-879)', () => {
  it('« x/N ont voté » vient de decision_voters : la base ne renvoie que ton bulletin', async () => {
    listDecisions.mockResolvedValue([{ ...decision('r', 'Ordre de la setlist'), subject: 'options', vote_system: 'ranking' }])
    // Seul ton bulletin est lisible (L6-9) ; Paul a voté aussi. Bulletin : `vote` nul, choix dans `choice` (BAR-954).
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'r', user_id: 'uid-ines', voter_email: 'ines@x.fr', vote: null, choice: { ranking: ['opt-2', 'opt-1'] } },
    ])
    listDecisionVoters.mockResolvedValue(['ines@x.fr', 'paul@x.fr'])
    renderPage()
    const card = await screen.findByRole('link', { name: /Ordre de la setlist/ })
    expect(listDecisionVoters).toHaveBeenCalledWith('r')
    expect(card).toHaveTextContent('2/2 ont voté')
    // Jamais la valeur du bulletin dans la liste.
    expect(card).toHaveTextContent('Tu as voté')
    expect(card).not.toHaveTextContent('Ton vote :')
  })

  it('liste des votants illisible : la carte reste affichée, sans compteur tiré de ton seul bulletin (BAR-940)', async () => {
    listDecisions.mockResolvedValue([
      { ...decision('r', 'Ordre de la setlist'), subject: 'options', vote_system: 'elimination', deadline: '2099-12-18T19:00:00Z' },
    ])
    // Seul ton bulletin est lisible (L6-9) ; Paul a voté aussi, mais decision_voters échoue.
    listAllDecisionVotes.mockResolvedValue([
      { decision_id: 'r', user_id: 'uid-ines', voter_email: 'ines@x.fr', vote: null, choice: { ranking: ['opt-1', 'opt-2'] } },
    ])
    listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
    renderPage()
    const card = await screen.findByRole('link', { name: /Ordre de la setlist/ })
    expect(listDecisionVoters).toHaveBeenCalledWith('r')
    expect(card).not.toHaveTextContent(/ont voté/)
    expect(card).toHaveTextContent('Échéance 18 déc. à 20h00')
    // Ton propre vote reste lisible : la carte le dit toujours.
    expect(card).toHaveTextContent('Tu as voté')
  })

  it('sans échéance ni participation connue : pas de ligne vide sous le titre', async () => {
    listDecisions.mockResolvedValue([{ ...decision('r', 'Ordre de la setlist'), subject: 'options', vote_system: 'ranking' }])
    listAllDecisionVotes.mockResolvedValue([])
    listDecisionVoters.mockRejectedValue(new Error('rpc decision_voters: 500'))
    renderPage()
    const card = await screen.findByRole('link', { name: /Ordre de la setlist/ })
    expect(card).not.toHaveTextContent(/ont voté/)
    expect(card.querySelectorAll('p')).toHaveLength(1)
  })

  it('une liste illisible ne retire le compteur que de sa carte', async () => {
    listDecisions.mockResolvedValue([
      { ...decision('r', 'Ordre de la setlist'), subject: 'options', vote_system: 'ranking' },
      { ...decision('m', 'Salle de la release'), subject: 'options', vote_system: 'majority_judgment' },
    ])
    listAllDecisionVotes.mockResolvedValue([])
    listDecisionVoters.mockImplementation((id: string) =>
      id === 'r' ? Promise.reject(new Error('rpc decision_voters: 500')) : Promise.resolve(['paul@x.fr'])
    )
    renderPage()
    expect(await screen.findByRole('link', { name: /Ordre de la setlist/ })).not.toHaveTextContent(/ont voté/)
    expect(screen.getByRole('link', { name: /Salle de la release/ })).toHaveTextContent('1/2 ont voté')
  })

  // BAR-954 : un bulletin du lot 6 n'a jamais de valeur `vote` (cast_decision_ballot).
  it.each([
    { system: 'majority_judgment', choice: { mentions: { 'opt-1': 4, 'opt-2': 2 } } },
    { system: 'ranking', choice: { ranking: ['opt-2', 'opt-1'] } },
    { system: 'elimination', choice: { ranking: ['opt-1', 'opt-2'] } },
  ] as const)('$system : j’ai voté sur la dernière version → « Tu as voté » dans « En cours », jamais « À revoter » (BAR-954)', async ({ system, choice }) => {
    listDecisions.mockResolvedValue([{ ...decision('r', 'Ordre de la setlist acoustique'), subject: 'options', vote_system: system }])
    listAllDecisionVotes.mockResolvedValue([{ decision_id: 'r', user_id: 'uid-ines', voter_email: 'ines@x.fr', vote: null, choice }])
    listDecisionVoters.mockResolvedValue(['ines@x.fr', 'paul@x.fr'])
    // L'historique lit toutes les versions, la dernière comprise.
    listMyDecisionVoteHistory.mockResolvedValue([{ decision_id: 'r', version_id: 'v1' }])
    renderPage()
    const inProgress = await screen.findByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /Ordre de la setlist acoustique/ })
    expect(card).toHaveTextContent('Tu as voté')
    expect(within(card).queryByTestId('decision-card-revote')).toBeNull()
    expect(card).not.toHaveTextContent('À voter')
    expect(card).not.toHaveTextContent('Ton vote :')
    expect(card).toHaveTextContent('2/2 ont voté')
  })

  it('nouvelle version après mon bulletin : « À revoter » dans « À toi de voter » (BAR-954)', async () => {
    listDecisions.mockResolvedValue([{ ...decision('r', 'Ordre de la setlist acoustique'), subject: 'options', vote_system: 'ranking' }])
    // Mon bulletin est sur la version précédente : la base ne renvoie rien pour la dernière.
    listAllDecisionVotes.mockResolvedValue([])
    listDecisionVoters.mockResolvedValue([])
    listMyDecisionVoteHistory.mockResolvedValue([{ decision_id: 'r', version_id: 'v1' }])
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    const card = within(toVote).getByRole('link', { name: /Ordre de la setlist acoustique/ })
    expect(within(card).getByTestId('decision-card-revote')).toHaveTextContent('À revoter')
  })
})
