import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { emptyBallot, type Ballot, type DecisionOption, type OptionSystem } from '@/lib/decision-systems'

const castDecisionBallot = vi.fn()
const deleteDecisionVote = vi.fn()
const toast = vi.fn()

vi.mock('@/lib/decision-systems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-systems')>()),
  castDecisionBallot: (...args: unknown[]) => castDecisionBallot(...args),
}))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  deleteDecisionVote: (...args: unknown[]) => deleteDecisionVote(...args),
}))
vi.mock('@/hooks/use-toast', () => ({ toast: (...args: unknown[]) => toast(...args) }))

import { useDecisionBallot } from '@/hooks/useDecisionBallot'
import { OptionBallotCard } from '@/app/decisions/[id]/ballots/OptionBallotCard'

const opt = (id: string, position: number, patch: Partial<DecisionOption>): DecisionOption => ({
  id,
  decision_id: 'd1',
  version_id: 'v1',
  position,
  label: null,
  date_at: null,
  ...patch,
})
const DATES = [
  opt('sam', 1, { date_at: '2026-12-12T19:00:00Z' }),
  opt('dim', 2, { date_at: '2026-12-13T17:00:00Z' }),
]
const COLORS = [opt('noir', 1, { label: 'Noir' }), opt('blanc', 2, { label: 'Blanc' }), opt('gris', 3, { label: 'Gris' })]

function Harness({
  system,
  options,
  allowMultiple = false,
  server,
  isClosed = false,
  onChanged,
}: {
  system: OptionSystem
  options: DecisionOption[]
  allowMultiple?: boolean
  server?: Ballot
  isClosed?: boolean
  onChanged?: () => void
}) {
  const state = useDecisionBallot({
    decisionId: 'd1',
    userId: 'uid-ines',
    versionId: 'v1',
    system,
    optionIds: options.map((o) => o.id),
    allowMultiple,
    serverBallot: server ?? emptyBallot(system),
    onChanged,
  })
  return <OptionBallotCard system={system} allowMultiple={allowMultiple} options={options} state={state} isClosed={isClosed} />
}

beforeEach(() => {
  castDecisionBallot.mockReset().mockResolvedValue(undefined)
  deleteDecisionVote.mockReset().mockResolvedValue(undefined)
  toast.mockReset()
})

describe('Disponibilités', () => {
  it('une ligne par date, Oui · Si besoin · Non, état porté par le texte et aria-checked', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} />)
    const sam = screen.getByRole('radiogroup', { name: 'sam. 12 déc. · 20:00' })
    expect(within(sam).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Oui', 'Si besoin', 'Non'])
    await user.click(within(sam).getByRole('radio', { name: 'Si besoin' }))
    expect(within(sam).getByRole('radio', { name: 'Si besoin' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('1 date sur 2 remplie')
  })

  it('flèches : déplacent la réponse dans le groupe', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} />)
    const sam = screen.getByRole('radiogroup', { name: 'sam. 12 déc. · 20:00' })
    await user.click(within(sam).getByRole('radio', { name: 'Oui' }))
    await user.keyboard('{ArrowRight}')
    expect(within(sam).getByRole('radio', { name: 'Si besoin' })).toHaveAttribute('aria-checked', 'true')
    expect(within(sam).getByRole('radio', { name: 'Si besoin' })).toHaveFocus()
  })

  it('bulletin incomplet : rien n’est envoyé, la date manquante est signalée et focalisée', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    expect(screen.queryByText('⚠ À remplir')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).not.toHaveBeenCalled()
    expect(screen.getByText('⚠ À remplir')).toBeInTheDocument()
    expect(screen.getByTestId('ballot-date-1-yes')).toHaveFocus()
  })

  it('bulletin complet : envoi en cours, puis « ✓ Ton vote … · Modifier »', async () => {
    const user = userEvent.setup()
    let resolve!: () => void
    castDecisionBallot.mockReturnValue(new Promise<void>((r) => (resolve = r)))
    const onChanged = vi.fn()
    render(<Harness system="availability" options={DATES} onChanged={onChanged} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-no'))
    await user.click(screen.getByTestId('ballot-submit'))

    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'availability', answers: { sam: 'yes', dim: 'no' } })
    expect(screen.getByTestId('ballot-submit')).toHaveTextContent('Envoi en cours…')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Envoi de ton vote…')

    await act(async () => resolve())
    expect(toast).toHaveBeenCalledWith({ title: 'Vote enregistré' })
    expect(onChanged).toHaveBeenCalled()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui, 1 Non')
    expect(screen.getByTestId('ballot-edit')).toHaveTextContent('Modifier')
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()
  })

  it('« Modifier » rouvre la saisie ; « Annuler la modification » revient au vote enregistré', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'yes' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 2 Oui')
    expect(screen.getByTestId('ballot-date-0-no')).toBeDisabled()
    await user.click(screen.getByTestId('ballot-edit'))
    await user.click(screen.getByTestId('ballot-date-0-no'))
    expect(screen.getByTestId('ballot-submit')).toHaveTextContent('Valider ma modification')
    await user.click(screen.getByRole('button', { name: 'Annuler la modification' }))
    expect(screen.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'true')
  })

  it('refus serveur lisible, sans « Réessayer »', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValue({ code: 'P0001', message: 'decision_deadline_passed' })
    const onChanged = vi.fn()
    render(<Harness system="availability" options={DATES} onChanged={onChanged} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-yes'))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(await screen.findByRole('alert')).toHaveTextContent("L'échéance de cette décision est passée")
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    // Vote fermé : l'écran se relit pour afficher « Vote clos ».
    expect(onChanged).toHaveBeenCalled()
  })

  it('refus « bulletin incomplet » de la base traduit (contrat BAR-168 §5)', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValue({ code: '22023', message: 'decision_choice_incomplete' })
    render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-yes'))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ton vote est incomplet')
  })

  it('échec réseau : « Réessayer » renvoie le même bulletin', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-yes'))
    await user.click(screen.getByTestId('ballot-submit'))
    await user.click(await screen.findByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot).toHaveBeenCalledTimes(2)
    expect(castDecisionBallot.mock.calls[1][2]).toEqual(castDecisionBallot.mock.calls[0][2])
  })

  it('décision reprise : la réponse déjà donnée est montrée, le bulletin se complète', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'maybe' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Si besoin')
    await user.click(screen.getByTestId('ballot-edit'))
    expect(screen.getByTestId('ballot-date-0-maybe')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('1 date sur 2 remplie')
  })

  it('vote chargé après le premier rendu : il est affiché, pas un bulletin vide', () => {
    const { rerender } = render(<Harness system="availability" options={DATES} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'no' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui, 1 Non')
    expect(screen.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()
  })

  it('saisie en cours : un vote relu du serveur ne l’écrase pas', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-maybe'))
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'yes' } }} />)
    expect(screen.getByTestId('ballot-date-0-maybe')).toHaveAttribute('aria-checked', 'true')
  })

  it('« Retirer mon vote » passe par retract_decision_vote', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'yes' } }} />)
    await user.click(screen.getByRole('button', { name: 'Retirer mon vote' }))
    expect(deleteDecisionVote).toHaveBeenCalledWith('d1', 'uid-ines', 'v1')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
  })

  it('décision close : vote clos, aucune barre d’action', () => {
    render(<Harness system="availability" options={DATES} isClosed />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — tu n'as pas voté")
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()
  })
})

describe('Choisir une option', () => {
  it('choix unique : groupe radio rond, « Choisi », une seule option', async () => {
    const user = userEvent.setup()
    render(<Harness system="choice" options={COLORS} />)
    const group = screen.getByRole('radiogroup', { name: 'Choisis une option' })
    await user.click(within(group).getByRole('radio', { name: /Noir/ }))
    await user.click(within(group).getByRole('radio', { name: /Blanc/ }))
    expect(within(group).getByRole('radio', { name: /Blanc/ })).toHaveAttribute('aria-checked', 'true')
    expect(within(group).getByRole('radio', { name: /Noir/ })).toHaveAttribute('aria-checked', 'false')
    expect(within(group).getByRole('radio', { name: /Blanc/ })).toHaveTextContent('Choisi')
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'choice', selected: ['blanc'] })
  })

  it('plusieurs réponses : cases à cocher, « Coché », compteur', async () => {
    const user = userEvent.setup()
    render(<Harness system="choice" options={COLORS} allowMultiple />)
    expect(screen.getByText('Coche toutes celles qui te vont.')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /Noir/ }))
    await user.click(screen.getByRole('checkbox', { name: /Gris/ }))
    expect(screen.getByRole('checkbox', { name: /Gris/ })).toHaveTextContent('Coché')
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('2 options cochées')
    await user.click(screen.getByRole('checkbox', { name: /Gris/ }))
    expect(screen.getByRole('checkbox', { name: /Gris/ })).toHaveAttribute('aria-checked', 'false')
  })

  it('plusieurs réponses : rien de coché, rien d’envoyé', async () => {
    const user = userEvent.setup()
    render(<Harness system="choice" options={COLORS} allowMultiple />)
    expect(screen.getByTestId('ballot-submit')).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).not.toHaveBeenCalled()
  })
})

describe('Noter', () => {
  const SONGS = [opt('a', 1, { label: 'Morceau A' }), opt('b', 2, { label: 'Morceau B' })]

  it('5 étoiles de 44 px par option, texte obligatoire, « Effacer »', async () => {
    const user = userEvent.setup()
    render(<Harness system="rating" options={SONGS} />)
    const group = screen.getByRole('radiogroup', { name: 'Note pour Morceau A' })
    const stars = within(group).getAllByRole('radio')
    expect(stars).toHaveLength(5)
    expect(stars[0]).toHaveClass('h-11', 'w-11')
    expect(screen.getByTestId('ballot-rating-label-0')).toHaveTextContent('Pas noté')

    await user.click(within(group).getByRole('radio', { name: '4 étoiles sur 5' }))
    expect(screen.getByTestId('ballot-rating-label-0')).toHaveTextContent('4 étoiles')
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByTestId('ballot-rating-label-0')).toHaveTextContent('3 étoiles')

    await user.click(screen.getByRole('button', { name: 'Effacer la note de Morceau A' }))
    expect(screen.getByTestId('ballot-rating-label-0')).toHaveTextContent('Pas noté')
  })

  it('option non notée signalée « À noter » ; bulletin complet envoyé', async () => {
    const user = userEvent.setup()
    render(<Harness system="rating" options={SONGS} />)
    await user.click(screen.getByTestId('ballot-star-0-5'))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(screen.getByText('⚠ À noter')).toBeInTheDocument()
    expect(castDecisionBallot).not.toHaveBeenCalled()
    await user.click(screen.getByTestId('ballot-star-1-1'))
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('2 options sur 2 notées')
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'rating', ratings: { a: 5, b: 1 } })
  })
})
