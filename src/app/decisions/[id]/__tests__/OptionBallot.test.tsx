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

describe('Disponibilités — enregistrement à chaque tap (BAR-203)', () => {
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

  it('une réponse sur une seule date est enregistrée aussitôt, sans bouton Valider', async () => {
    const user = userEvent.setup()
    let resolve!: () => void
    castDecisionBallot.mockReturnValue(new Promise<void>((r) => (resolve = r)))
    const onChanged = vi.fn()
    render(<Harness system="availability" options={DATES} onChanged={onChanged} />)
    expect(screen.queryByTestId('ballot-submit')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('ballot-date-0-yes'))
    // Bulletin partiel : la date sans réponse n'est pas envoyée (ni pour ni contre).
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'availability', answers: { sam: 'yes' } })
    expect(screen.getByTestId('ballot-date-0-yes').closest('li')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('ballot-date-1-yes')).toHaveAttribute('aria-checked', 'false')

    await act(async () => resolve())
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Enregistré : Oui pour sam. 12 déc. · 20:00.')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui')
    expect(screen.queryByText(/À remplir/)).not.toBeInTheDocument()
    expect(screen.getByTestId('ballot-date-0-yes').closest('li')).not.toHaveAttribute('aria-busy')
  })

  it('taps rapprochés : un seul envoi en vol, puis le bulletin le plus récent', async () => {
    const user = userEvent.setup()
    const resolvers: (() => void)[] = []
    castDecisionBallot.mockImplementation(() => new Promise<void>((r) => resolvers.push(r)))
    const onChanged = vi.fn()
    render(<Harness system="availability" options={DATES} onChanged={onChanged} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-maybe'))
    await user.click(screen.getByTestId('ballot-date-1-no'))
    expect(castDecisionBallot).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('ballot-date-1-no')).toHaveAttribute('aria-checked', 'true')

    await act(async () => resolvers[0]())
    expect(castDecisionBallot).toHaveBeenCalledTimes(2)
    expect(castDecisionBallot.mock.calls[1][2]).toEqual({ system: 'availability', answers: { sam: 'yes', dim: 'no' } })
    await act(async () => resolvers[1]())
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui, 1 Non')
  })

  it('vote existant : modifiable directement, sans « Modifier » ni « Annuler la modification »', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'yes' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 2 Oui')
    expect(screen.queryByTestId('ballot-edit')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Annuler la modification' })).not.toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-date-0-no'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'availability', answers: { sam: 'no', dim: 'yes' } })
    expect(await screen.findByText(/Ton vote : 1 Oui, 1 Non/)).toBeInTheDocument()
  })

  it('retoucher la réponse déjà choisie ne renvoie rien', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes' } }} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    expect(castDecisionBallot).not.toHaveBeenCalled()
  })

  it('refus serveur lisible, sans « Réessayer », la ligne revient à sa valeur', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValue({ code: 'P0001', message: 'decision_deadline_passed' })
    const onChanged = vi.fn()
    render(<Harness system="availability" options={DATES} onChanged={onChanged} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    expect(await screen.findByRole('alert')).toHaveTextContent("L'échéance de cette décision est passée")
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    expect(screen.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'false')
    // Vote fermé : l'écran se relit pour afficher « Vote clos ».
    expect(onChanged).toHaveBeenCalled()
  })

  it('échec réseau : message sur la ligne, valeur précédente, « Réessayer » renvoie le même bulletin', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'maybe' } }} />)
    await user.click(screen.getByTestId('ballot-date-1-yes'))

    const error = await screen.findByTestId('ballot-row-error')
    expect(error).toHaveTextContent("Pas de connexion — ton choix n'est pas enregistré.")
    expect(screen.getByTestId('ballot-date-1-yes').closest('li')).toContainElement(error)
    expect(screen.getByTestId('ballot-date-1-yes')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('ballot-date-0-maybe')).toHaveAttribute('aria-checked', 'true')

    await user.click(within(error).getByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot).toHaveBeenCalledTimes(2)
    expect(castDecisionBallot.mock.calls[1][2]).toEqual({ system: 'availability', answers: { sam: 'maybe', dim: 'yes' } })
    expect(await screen.findByText(/Ton vote : 1 Oui, 1 Si besoin/)).toBeInTheDocument()
    expect(screen.queryByTestId('ballot-row-error')).not.toBeInTheDocument()
  })

  it('échec d’un envoi avec un tap en file : « Réessayer » renvoie aussi le tap en file', async () => {
    const user = userEvent.setup()
    let reject!: (e: unknown) => void
    castDecisionBallot.mockReturnValueOnce(new Promise<void>((_, r) => (reject = r)))
    render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-no'))
    await act(async () => reject(new TypeError('Failed to fetch')))

    const error = await screen.findByTestId('ballot-row-error')
    expect(castDecisionBallot).toHaveBeenCalledTimes(1)
    await user.click(within(error).getByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot.mock.calls[1][2]).toEqual({ system: 'availability', answers: { sam: 'yes', dim: 'no' } })
    expect(await screen.findByText(/Ton vote : 1 Oui, 1 Non/)).toBeInTheDocument()
  })

  it('vote chargé après le premier rendu : il est affiché, pas un bulletin vide', () => {
    const { rerender } = render(<Harness system="availability" options={DATES} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'no' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui, 1 Non')
    expect(screen.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'true')
  })

  it('relecture d’un envoi plus ancien : l’écran ne recule pas', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness system="availability" options={DATES} />)
    await user.click(screen.getByTestId('ballot-date-0-yes'))
    await user.click(screen.getByTestId('ballot-date-1-no'))
    // La relecture lancée après le premier envoi arrive après le second.
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes' } }} />)
    expect(screen.getByTestId('ballot-date-1-no')).toHaveAttribute('aria-checked', 'true')
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'no' } }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 Oui, 1 Non')
    // Vote changé depuis un autre appareil : adopté.
    rerender(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'no' } }} />)
    expect(screen.getByTestId('ballot-date-0-no')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('ballot-date-1-no')).toHaveAttribute('aria-checked', 'false')
  })

  it('« Retirer mon vote » passe par retract_decision_vote', async () => {
    const user = userEvent.setup()
    render(<Harness system="availability" options={DATES} server={{ system: 'availability', answers: { sam: 'yes', dim: 'yes' } }} />)
    await user.click(screen.getByRole('button', { name: 'Retirer mon vote' }))
    expect(deleteDecisionVote).toHaveBeenCalledWith('d1', 'uid-ines', 'v1')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
    expect(screen.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'false')
  })

  it('décision close : vote clos, saisie fermée', () => {
    render(<Harness system="availability" options={DATES} isClosed />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — tu n'as pas voté")
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ballot-progress')).not.toBeInTheDocument()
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

  it('« Valider mon vote » incomplet : variante secondaire, sans opacité sur le libellé ; complet : principale (BAR-941)', async () => {
    const user = userEvent.setup()
    render(<Harness system="choice" options={COLORS} />)
    const submit = screen.getByTestId('ballot-submit')
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    expect(submit.className.split(/\s+/).filter((c) => c.startsWith('opacity-'))).toEqual([])
    expect(submit).toHaveClass('bg-secondary', 'text-secondary-foreground')
    await user.click(screen.getByRole('radio', { name: /Noir/ }))
    expect(submit).not.toHaveAttribute('aria-disabled')
    expect(submit).toHaveClass('bg-primary', 'text-primary-foreground')
  })

  // Non-régression BAR-203 : Choisir garde « Valider », « Modifier » et « Annuler la modification ».
  it('envoi en cours, puis « ✓ Ton vote … · Modifier »', async () => {
    const user = userEvent.setup()
    let resolve!: () => void
    castDecisionBallot.mockReturnValue(new Promise<void>((r) => (resolve = r)))
    const onChanged = vi.fn()
    render(<Harness system="choice" options={COLORS} onChanged={onChanged} />)
    await user.click(screen.getByRole('radio', { name: /Noir/ }))
    // Pas d'envoi au tap : Choisir attend « Valider mon vote ».
    expect(castDecisionBallot).not.toHaveBeenCalled()
    await user.click(screen.getByTestId('ballot-submit'))

    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'choice', selected: ['noir'] })
    expect(screen.getByTestId('ballot-submit')).toHaveTextContent('Envoi en cours…')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Envoi de ton vote…')

    await act(async () => resolve())
    expect(toast).toHaveBeenCalledWith({ title: 'Vote enregistré' })
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : Noir')
    expect(screen.getByTestId('ballot-edit')).toHaveTextContent('Modifier')
    expect(screen.queryByTestId('ballot-action-bar')).not.toBeInTheDocument()
  })

  it('« Modifier » rouvre la saisie ; « Annuler la modification » revient au vote enregistré', async () => {
    const user = userEvent.setup()
    render(<Harness system="choice" options={COLORS} server={{ system: 'choice', selected: ['noir'] }} />)
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : Noir')
    expect(screen.getByRole('radio', { name: /Blanc/ })).toBeDisabled()
    await user.click(screen.getByTestId('ballot-edit'))
    await user.click(screen.getByRole('radio', { name: /Blanc/ }))
    expect(screen.getByTestId('ballot-submit')).toHaveTextContent('Valider ma modification')
    expect(castDecisionBallot).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Annuler la modification' }))
    expect(screen.getByRole('radio', { name: /Noir/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: /Blanc/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('ballot-edit')).toBeInTheDocument()
  })

  it('saisie en cours : un vote relu du serveur ne l’écrase pas', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness system="choice" options={COLORS} />)
    await user.click(screen.getByRole('radio', { name: /Gris/ }))
    rerender(<Harness system="choice" options={COLORS} server={{ system: 'choice', selected: ['noir'] }} />)
    expect(screen.getByRole('radio', { name: /Gris/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: /Noir/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('ballot-submit')).toBeInTheDocument()
  })

  it('échec réseau : « Réessayer » renvoie le même bulletin', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<Harness system="choice" options={COLORS} />)
    await user.click(screen.getByRole('radio', { name: /Blanc/ }))
    await user.click(screen.getByTestId('ballot-submit'))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Ton vote n'a pas été envoyé.")
    // La saisie reste affichée (pas de retour arrière, contrairement à l'enregistrement à chaque tap).
    expect(screen.getByRole('radio', { name: /Blanc/ })).toHaveAttribute('aria-checked', 'true')
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot).toHaveBeenCalledTimes(2)
    expect(castDecisionBallot.mock.calls[1][2]).toEqual(castDecisionBallot.mock.calls[0][2])
    expect(await screen.findByText(/Ton vote : Blanc/)).toBeInTheDocument()
  })
})

describe('Noter — enregistrement à chaque tap (BAR-203)', () => {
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

  it('une note sur une seule option est enregistrée aussitôt ; l’autre reste « Pas noté » (pas un 0)', async () => {
    const user = userEvent.setup()
    render(<Harness system="rating" options={SONGS} />)
    expect(screen.queryByTestId('ballot-submit')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-star-0-5'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'rating', ratings: { a: 5 } })
    expect(screen.getByTestId('ballot-rating-label-1')).toHaveTextContent('Pas noté')
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('1 option sur 2 notée')
    expect(await screen.findByText(/Enregistré : 5\/5 pour Morceau A\./)).toBeInTheDocument()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Ton vote : 1 note donnée')
    expect(screen.queryByText(/À noter/)).not.toBeInTheDocument()
  })

  it('effacer une note parmi d’autres renvoie le bulletin restant', async () => {
    const user = userEvent.setup()
    render(<Harness system="rating" options={SONGS} server={{ system: 'rating', ratings: { a: 4, b: 2 } }} />)
    await user.click(screen.getByRole('button', { name: 'Effacer la note de Morceau B' }))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'rating', ratings: { a: 4 } })
    expect(deleteDecisionVote).not.toHaveBeenCalled()
  })

  it('effacer la dernière note retire le vote (membre non-votant)', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    render(<Harness system="rating" options={SONGS} server={{ system: 'rating', ratings: { a: 3 } }} onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: 'Effacer la note de Morceau A' }))
    expect(castDecisionBallot).not.toHaveBeenCalled()
    expect(deleteDecisionVote).toHaveBeenCalledWith('d1', 'uid-ines', 'v1')
    expect(await screen.findByText("Tu n'as pas encore voté.")).toBeInTheDocument()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Note effacée pour Morceau A.')
    expect(screen.queryByRole('button', { name: 'Retirer mon vote' })).not.toBeInTheDocument()
    expect(onChanged).toHaveBeenCalled()
  })

  it('échec réseau sur une note : la note précédente revient, « Réessayer » sur la ligne', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(new Error('boom'))
    render(<Harness system="rating" options={SONGS} server={{ system: 'rating', ratings: { b: 2 } }} />)
    await user.click(screen.getByTestId('ballot-star-1-4'))
    const error = await screen.findByTestId('ballot-row-error')
    expect(error).toHaveTextContent("Ton choix n'a pas été enregistré.")
    expect(screen.getByTestId('ballot-star-1-4').closest('li')).toContainElement(error)
    expect(screen.getByTestId('ballot-rating-label-1')).toHaveTextContent('2 étoiles')
    await user.click(within(error).getByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot.mock.calls[1][2]).toEqual({ system: 'rating', ratings: { b: 4 } })
    expect(await screen.findByText(/Ton vote : 1 note donnée/)).toBeInTheDocument()
    expect(screen.getByTestId('ballot-rating-label-1')).toHaveTextContent('4 étoiles')
  })
})
