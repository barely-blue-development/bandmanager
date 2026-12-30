import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  emptyBallot,
  type Ballot,
  type DecisionOption,
  type MentionValue,
  type PreferenceSystem,
} from '@/lib/decision-systems'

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
import { MentionsBallot } from '@/app/decisions/[id]/ballots/MentionsBallot'
import { PreferenceBallotCard } from '@/app/decisions/[id]/ballots/PreferenceBallotCard'
import { RankingBallot } from '@/app/decisions/[id]/ballots/RankingBallot'

const opt = (id: string, position: number, label: string): DecisionOption => ({
  id,
  decision_id: 'd1',
  version_id: 'v1',
  position,
  label,
  date_at: null,
})
const VENUES = [opt('a', 1, 'Le Ferrailleur'), opt('b', 2, 'La Cave'), opt('c', 3, 'Le Petit Bain')]
const SONGS = [opt('a', 1, 'Intro'), opt('b', 2, 'Ballade'), opt('c', 3, 'Rappel'), opt('d', 4, 'Final')]

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
const liveText = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[aria-live="polite"]'))
    .map((el) => el.textContent)
    .join(' ')

function MentionsHarness({
  initial = {},
  showMissing = false,
  onComplete,
  onChange,
}: {
  initial?: Record<string, MentionValue>
  showMissing?: boolean
  onComplete?: (keyboard: boolean) => void
  onChange?: (id: string, value: MentionValue) => void
}) {
  const [mentions, setMentions] = useState<Record<string, MentionValue>>(initial)
  return (
    <MentionsBallot
      options={VENUES}
      mentions={mentions}
      showMissing={showMissing}
      onComplete={onComplete}
      onChange={(id, value) => {
        onChange?.(id, value)
        setMentions((m) => ({ ...m, [id]: value }))
      }}
    />
  )
}

describe('Bulletin Mentions (spec Susan BAR-876 §2)', () => {
  it('ouverture : la 1re option sans mention est dépliée, les autres repliées sur une ligne', () => {
    render(<MentionsHarness initial={{ a: 4 }} />)
    expect(screen.getByRole('button', { name: 'Le Ferrailleur, mention : Bien' })).toHaveAttribute('aria-expanded', 'false')
    const group = screen.getByRole('radiogroup', { name: 'Mention pour La Cave' })
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Très bien',
      'Bien',
      'Assez bien',
      'Passable',
      'Insuffisant',
      'À rejeter',
    ])
    expect(screen.getByRole('button', { name: 'Le Petit Bain, pas de mention' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Replier La Cave' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('ballot-mentions')).toBeInTheDocument()
    expect(screen.getByTestId('ballot-mention-row-1')).toContainElement(screen.getByTestId('ballot-mention-1-good'))
  })

  it('bulletin complet rouvert (« Modifier ») : tout est replié', () => {
    render(<MentionsHarness initial={{ a: 4, b: 5, c: 2 }} />)
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'La Cave, mention : Très bien' })).toBeInTheDocument()
  })

  it('un tap retient la mention (coche + texte), puis la prochaine option sans mention se déplie', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { container } = render(<MentionsHarness onChange={onChange} />)
    const group = screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })
    await user.click(within(group).getByRole('radio', { name: 'Bien' }))
    expect(onChange).toHaveBeenCalledWith('a', 4)
    expect(within(group).getByRole('radio', { name: 'Bien' })).toHaveAttribute('aria-checked', 'true')
    // Rien n'avance avant 250 ms : la coche reste visible.
    expect(screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })).toBeInTheDocument()
    const next = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    expect(screen.getByRole('button', { name: 'Le Ferrailleur, mention : Bien' })).toBeInTheDocument()
    expect(liveText(container)).toContain('Bien pour Le Ferrailleur. Option suivante : La Cave.')
    expect(document.activeElement).toBe(within(next).getByRole('radio', { name: 'Très bien' }))
  })

  it('flèches : changent la mention, sans jamais replier ni avancer', async () => {
    const user = userEvent.setup()
    render(<MentionsHarness />)
    const group = screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })
    within(group).getByRole('radio', { name: 'Très bien' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(within(group).getByRole('radio', { name: 'Bien' })).toHaveAttribute('aria-checked', 'true')
    await user.keyboard('{ArrowRight}')
    expect(within(group).getByRole('radio', { name: 'Assez bien' })).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(within(group).getByRole('radio', { name: 'Assez bien' }))
    await wait(400)
    expect(screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })).toBeInTheDocument()
  })

  it('nouveau tap sur la mention déjà choisie : on passe à la suite, sans effacer', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MentionsHarness initial={{ a: 3 }} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Le Ferrailleur, mention : Assez bien' }))
    const group = screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })
    await user.click(within(group).getByRole('radio', { name: 'Assez bien' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Le Ferrailleur, mention : Assez bien' })).toBeInTheDocument()
  })

  it('après la dernière option sans mention : tout se replie et le focus part sur « Valider »', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    const { container } = render(<MentionsHarness initial={{ a: 4, b: 5 }} onComplete={onComplete} />)
    const group = screen.getByRole('radiogroup', { name: 'Mention pour Le Petit Bain' })
    await user.click(within(group).getByRole('radio', { name: 'Passable' }))
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(liveText(container)).toContain('Passable pour Le Petit Bain. Toutes les options ont une mention.')
  })

  it('« Valider » avec des trous : « ⚠ À évaluer » sur les lignes sans mention', () => {
    render(<MentionsHarness initial={{ a: 4 }} showMissing />)
    expect(screen.getByRole('button', { name: 'Le Petit Bain, à évaluer' })).toHaveTextContent('À évaluer')
  })

  it('cibles de 44 px : boutons de mention et bouton « Replier »', () => {
    render(<MentionsHarness />)
    expect(screen.getByTestId('ballot-mention-0-excellent').className).toContain('min-h-11')
    expect(screen.getByRole('button', { name: 'Replier Le Ferrailleur' }).className).toContain('h-11 w-11')
  })
})

function RankingHarness({
  initial = [],
  onComplete,
}: {
  initial?: string[]
  onComplete?: (keyboard: boolean) => void
}) {
  const [ranking, setRanking] = useState<string[]>(initial)
  return <RankingBallot options={SONGS} ranking={ranking} onChange={setRanking} onComplete={onComplete} />
}

const rankedLabels = () =>
  within(screen.getByRole('list', { name: 'Ton classement' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent?.replace(/^\d+\d*e?r?e? position : /, ''))

describe('Bulletin Classer / Élimination (spec Susan BAR-876 §3)', () => {
  it('part vide, jamais prérempli ; « À classer » dans l\'ordre de l\'auteur', () => {
    render(<RankingHarness />)
    expect(screen.getByText('Touche ta préférée pour commencer.')).toBeInTheDocument()
    const unranked = within(screen.getByRole('list', { name: 'À classer' })).getAllByRole('button')
    expect(unranked.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Ajouter Intro en 1re position',
      'Ajouter Ballade en 1re position',
      'Ajouter Rappel en 1re position',
      'Ajouter Final en 1re position',
    ])
    expect(screen.queryByTestId('ballot-rank-reset')).not.toBeInTheDocument()
  })

  it('tap dans son ordre : l\'option passe à la suite, annonce et focus sur la suivante à classer', async () => {
    const user = userEvent.setup()
    const { container } = render(<RankingHarness />)
    await user.click(screen.getByTestId('ballot-unranked-2'))
    expect(screen.getByTestId('ballot-ranked-2')).toHaveTextContent('Rappel')
    expect(liveText(container)).toContain('Rappel : 1re. Il en reste 3.')
    expect(document.activeElement).toBe(screen.getByTestId('ballot-unranked-3'))
    expect(screen.getByRole('button', { name: 'Ajouter Intro en 2e position' })).toBeInTheDocument()
  })

  it('la dernière option restante se place toute seule ; le focus part sur « Valider »', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    const { container } = render(<RankingHarness onComplete={onComplete} />)
    await user.click(screen.getByTestId('ballot-unranked-1'))
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-3'))
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('list', { name: 'À classer' })).not.toBeInTheDocument()
    expect(liveText(container)).toContain('Final : 3e. Rappel : 4e, dernière place.')
    expect(screen.getByTestId('ballot-ranked-2')).toHaveTextContent('4')
  })

  it('↑ ↓ : échangent deux places ; ↑ inactif en haut, ↓ en bas ; le focus suit l\'option', async () => {
    const user = userEvent.setup()
    const { container } = render(<RankingHarness initial={['a', 'b', 'c', 'd']} />)
    expect(screen.getByTestId('ballot-rank-up-0')).toBeDisabled()
    expect(screen.getByTestId('ballot-rank-down-3')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Descendre Intro' }))
    expect(liveText(container)).toContain('Intro : 2e sur 4.')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Descendre Intro' }))
    // Descendre jusqu'en bas : ↓ devient inactif, le focus passe sur ↑.
    await user.click(screen.getByRole('button', { name: 'Descendre Rappel' }))
    expect(screen.getByTestId('ballot-rank-down-2')).toBeDisabled()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Monter Rappel' }))
    const order = within(screen.getByRole('list', { name: 'Ton classement' }))
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('data-rank-option'))
    expect(order).toEqual(['b', 'a', 'd', 'c'])
  })

  it('✕ : l\'option revient dans « À classer » à sa place, le focus va sur le ✕ suivant', async () => {
    const user = userEvent.setup()
    const { container } = render(<RankingHarness initial={['a', 'b', 'c']} />)
    await user.click(screen.getByRole('button', { name: 'Retirer Ballade du classement' }))
    expect(liveText(container)).toContain('Ballade retiré du classement.')
    const unranked = within(screen.getByRole('list', { name: 'À classer' })).getAllByRole('button')
    expect(unranked.map((b) => b.getAttribute('data-unranked-option'))).toEqual(['b', 'd'])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Retirer Rappel du classement' }))
  })

  it('« Recommencer » vide le classement', async () => {
    const user = userEvent.setup()
    const { container } = render(<RankingHarness initial={['a', 'b']} />)
    await user.click(screen.getByTestId('ballot-rank-reset'))
    expect(screen.getByText('Touche ta préférée pour commencer.')).toBeInTheDocument()
    expect(liveText(container)).toContain('Classement vidé.')
  })

  it('cibles de 44 × 44 px, sans glisser-déposer', () => {
    render(<RankingHarness initial={['a']} />)
    for (const id of ['ballot-rank-up-0', 'ballot-rank-down-0', 'ballot-rank-remove-0']) {
      expect(screen.getByTestId(id).className).toContain('h-11 w-11')
    }
    expect(screen.getByTestId('ballot-unranked-1').className).toContain('min-h-12')
    expect(document.querySelector('[draggable="true"]')).toBeNull()
    expect(rankedLabels()).toHaveLength(1)
  })
})

function CardHarness({ system, options, server }: { system: PreferenceSystem; options: DecisionOption[]; server?: Ballot }) {
  const state = useDecisionBallot({
    decisionId: 'd1',
    userId: 'uid-ines',
    versionId: 'v1',
    system,
    optionIds: options.map((o) => o.id),
    allowMultiple: false,
    serverBallot: server ?? emptyBallot(system),
  })
  return <PreferenceBallotCard system={system} options={options} state={state} isClosed={false} />
}

beforeEach(() => {
  castDecisionBallot.mockReset().mockResolvedValue(undefined)
  deleteDecisionVote.mockReset().mockResolvedValue(undefined)
  toast.mockReset()
})

describe('« Ton vote » nominatif du lot 6 (B3 : bulletin complet, rien au tap)', () => {
  it('Classer : « Valider » reste atteignable mais inactif tant que tout n\'est pas classé', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="ranking" options={SONGS} />)
    expect(screen.getByText('Touche les options dans ton ordre de préférence, puis ajuste avec ↑ ↓.')).toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-unranked-0'))
    expect(castDecisionBallot).not.toHaveBeenCalled()
    const submit = screen.getByTestId('ballot-submit')
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('ballot-progress')).toHaveTextContent('1 option sur 4 classée')
    await user.click(submit)
    expect(castDecisionBallot).not.toHaveBeenCalled()
    expect(screen.getByTestId('ballot-submit-hint')).toHaveTextContent('Classe toutes les options pour valider (il en reste 3).')
    expect(document.activeElement).toBe(screen.getByTestId('ballot-unranked-1'))
  })

  it('Classer : envoi du classement complet, puis « ✓ Ton vote est enregistré » et les 3 premières', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="ranking" options={SONGS} />)
    await user.click(screen.getByTestId('ballot-unranked-3'))
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-1'))
    // La dernière s'est placée seule : le focus est sur « Valider mon vote ».
    expect(document.activeElement).toBe(screen.getByTestId('ballot-submit'))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'ranking', ranking: ['d', 'a', 'b', 'c'] })
    expect(await screen.findByTestId('my-vote-status')).toHaveTextContent('Ton vote est enregistré')
    expect(screen.getByTestId('my-ranking')).toHaveTextContent('Ton classement : 1. Final · 2. Intro · 3. Ballade')
    await user.click(screen.getByRole('button', { name: '+ 1 autre' }))
    expect(screen.getByTestId('my-ranking')).toHaveTextContent('4. Rappel')
    await user.click(screen.getByTestId('ballot-edit'))
    expect(screen.getByTestId('ballot-submit')).toHaveTextContent('Valider ma modification')
    // Bulletin rouvert prérempli.
    expect(screen.getByTestId('ballot-ranked-3')).toHaveTextContent('Final')
  })

  it('hors ligne : message sous le bouton, le bulletin composé reste à l\'écran', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<CardHarness system="elimination" options={SONGS} />)
    expect(
      screen.getByText('Classe-les toutes : à chaque tour, ton classement compte entre les options qui restent.')
    ).toBeInTheDocument()
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-1'))
    await user.click(screen.getByTestId('ballot-unranked-2'))
    await user.click(screen.getByTestId('ballot-submit'))
    const error = await screen.findByTestId('ballot-submit-error')
    expect(error).toHaveTextContent("Pas de connexion — ton vote n'est pas enregistré.")
    expect(screen.getByTestId('ballot-ranked-3')).toBeInTheDocument()
    castDecisionBallot.mockResolvedValueOnce(undefined)
    await user.click(within(error).getByRole('button', { name: 'Réessayer' }))
    expect(castDecisionBallot).toHaveBeenLastCalledWith('d1', 'v1', { system: 'elimination', ranking: ['a', 'b', 'c', 'd'] })
    expect(await screen.findByText('Ton vote est enregistré')).toBeInTheDocument()
  })

  it('Mentions : « Valider » avec des trous déplie la 1re option sans mention et le dit sous le bouton', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="majority_judgment" options={VENUES} />)
    expect(screen.getByText('Donne une mention à chaque option, puis valide ton vote.')).toBeInTheDocument()
    await user.click(within(screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })).getByRole('radio', { name: 'Bien' }))
    await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await user.click(screen.getByRole('button', { name: 'Replier La Cave' }))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).not.toHaveBeenCalled()
    expect(screen.getByTestId('ballot-submit-hint')).toHaveTextContent('Il manque une mention pour 2 options.')
    const group = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await waitFor(() => expect(document.activeElement).toBe(within(group).getByRole('radio', { name: 'Très bien' })))
    expect(screen.getByRole('button', { name: 'Le Petit Bain, à évaluer' })).toBeInTheDocument()
  })

  it('Mentions : bulletin complet envoyé en une fois, valeurs 0 à 5', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="majority_judgment" options={VENUES} />)
    await user.click(screen.getByTestId('ballot-mention-0-good'))
    await user.click(await screen.findByTestId('ballot-mention-1-excellent'))
    await user.click(await screen.findByTestId('ballot-mention-2-reject'))
    await waitFor(() => expect(screen.getByTestId('ballot-submit')).not.toHaveAttribute('aria-disabled'))
    await user.click(screen.getByTestId('ballot-submit'))
    expect(castDecisionBallot).toHaveBeenCalledWith('d1', 'v1', { system: 'majority_judgment', mentions: { a: 4, b: 5, c: 0 } })
  })
})

describe('Lot 6 : suites UX de la revue de rendu (BAR-941)', () => {
  // Refus `decision_choice_incomplete` de cast_decision_ballot (B3 le rend presque impossible).
  const incomplete = { code: '22023', message: 'decision_choice_incomplete', details: null, hint: null }

  // Les 3 premières dans l'ordre ; la dernière se place toute seule (B2).
  const rankAll = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-1'))
    await user.click(screen.getByTestId('ballot-unranked-2'))
  }

  it('Mentions : le serveur refuse un bulletin incomplet → « donne une mention à chaque option »', async () => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(incomplete)
    render(<CardHarness system="majority_judgment" options={VENUES} />)
    await user.click(screen.getByTestId('ballot-mention-0-good'))
    await user.click(await screen.findByTestId('ballot-mention-1-excellent'))
    await user.click(await screen.findByTestId('ballot-mention-2-reject'))
    await waitFor(() => expect(screen.getByTestId('ballot-submit')).not.toHaveAttribute('aria-disabled'))
    await user.click(screen.getByTestId('ballot-submit'))
    const error = await screen.findByTestId('ballot-submit-error')
    expect(error).toHaveTextContent('Ton vote est incomplet : donne une mention à chaque option.')
    expect(error).not.toHaveTextContent(/chaque date/)
    // Refus du serveur : pas de « Réessayer », le bulletin composé reste à l'écran.
    expect(within(error).queryByRole('button', { name: 'Réessayer' })).toBeNull()
  })

  it.each(['ranking', 'elimination'] as const)('%s : le serveur refuse un bulletin incomplet → « classe toutes les options »', async (system) => {
    const user = userEvent.setup()
    castDecisionBallot.mockRejectedValueOnce(incomplete)
    render(<CardHarness system={system} options={SONGS} />)
    await rankAll(user)
    await user.click(screen.getByTestId('ballot-submit'))
    const error = await screen.findByTestId('ballot-submit-error')
    expect(error).toHaveTextContent('Ton vote est incomplet : classe toutes les options.')
    expect(error).not.toHaveTextContent(/chaque date/)
  })

  it.each([
    ['Classer', 'ranking', SONGS],
    ['Mentions', 'majority_judgment', VENUES],
  ] as const)('%s : « Valider mon vote » incomplet en variante secondaire, sans opacité sur le libellé', (_, system, options) => {
    render(<CardHarness system={system} options={[...options]} />)
    const submit = screen.getByTestId('ballot-submit')
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    // Une opacité ferait tomber le libellé sous 4,5:1 en sombre ; la variante garde son contraste.
    // (`disabled:opacity-50` de shadcn ne joue pas : le bouton n'est jamais `disabled`.)
    expect(submit).toBeEnabled()
    expect(submit.className.split(/\s+/).filter((c) => c.startsWith('opacity-'))).toEqual([])
    expect(submit).toHaveClass('bg-secondary', 'text-secondary-foreground')
    expect(submit).not.toHaveClass('bg-primary')
  })

  it('Classer : bulletin complété, « Valider mon vote » repasse en variante principale', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="ranking" options={SONGS} />)
    await rankAll(user)
    const submit = screen.getByTestId('ballot-submit')
    expect(submit).not.toHaveAttribute('aria-disabled')
    expect(submit).toHaveClass('bg-primary', 'text-primary-foreground')
    expect(submit).not.toHaveClass('bg-secondary')
  })
})

/**
 * Espionne `focus` sans l'empêcher. `last()` : dernier focus déplacé par script (appel avec
 * `focusVisible`), avec l'élément visé ; les focus de user-event et des tests n'ont pas d'options.
 */
function spyScriptFocus() {
  const spy = vi.spyOn(HTMLElement.prototype, 'focus')
  return {
    last: () =>
      spy.mock.calls
        .map(([options], i) => ({ element: spy.mock.contexts[i] as HTMLElement, options }))
        .filter((call) => call.options !== undefined && 'focusVisible' in call.options)
        .at(-1),
    restore: () => spy.mockRestore(),
  }
}

describe('Anneau de focus du lot 6 : au clavier seulement (spec Susan §2.4 rév. 7, BAR-952)', () => {
  // Après un tap, l'anneau forcé se lisait comme une présélection de l'option suivante. Le
  // focus suit toujours le même chemin ; seul `focusVisible` dépend du geste (`event.detail`).
  let focus: ReturnType<typeof spyScriptFocus>
  beforeEach(() => {
    focus = spyScriptFocus()
  })
  afterEach(() => focus.restore())

  const expectScriptFocus = (element: HTMLElement, options: { focusVisible: boolean; preventScroll?: boolean }) => {
    expect(element).toHaveFocus()
    const last = focus.last()
    expect(last?.element).toBe(element)
    expect(last?.options).toEqual(options)
  }

  it('Mentions : après un tap, la 1re mention de l’option suivante a le focus, sans anneau forcé', async () => {
    const user = userEvent.setup()
    render(<MentionsHarness />)
    await user.click(within(screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })).getByRole('radio', { name: 'Bien' }))
    // Le passage à l'option suivante suit un délai, et le focus est posé dans un effet après le
    // rendu : `findByRole` peut rendre la main avant cet effet sur un runner chargé (BAR-1307).
    const next = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await waitFor(() => expectScriptFocus(within(next).getByRole('radio', { name: 'Très bien' }), { focusVisible: false, preventScroll: true }))
  })

  it('Mentions : même parcours au clavier (Entrée), l’anneau est demandé', async () => {
    const user = userEvent.setup()
    render(<MentionsHarness />)
    within(screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })).getByRole('radio', { name: 'Bien' }).focus()
    await user.keyboard('{Enter}')
    const next = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await waitFor(() => expectScriptFocus(within(next).getByRole('radio', { name: 'Très bien' }), { focusVisible: true, preventScroll: true }))
  })

  it('Mentions : « Replier » puis la ligne repliée, au tap puis au clavier', async () => {
    const user = userEvent.setup()
    render(<MentionsHarness />)
    await user.click(screen.getByRole('button', { name: 'Replier Le Ferrailleur' }))
    const row = screen.getByRole('button', { name: 'Le Ferrailleur, pas de mention' })
    expectScriptFocus(row, { focusVisible: false, preventScroll: true })
    await user.keyboard('{Enter}')
    const group = screen.getByRole('radiogroup', { name: 'Mention pour Le Ferrailleur' })
    expectScriptFocus(within(group).getByRole('radio', { name: 'Très bien' }), { focusVisible: true, preventScroll: true })
  })

  it('Mentions : la dernière mention transmet le geste à « Valider » (tap, puis clavier)', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    const { unmount } = render(<MentionsHarness initial={{ a: 4, b: 5 }} onComplete={onComplete} />)
    await user.click(screen.getByTestId('ballot-mention-2-fair'))
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(false))
    unmount()
    onComplete.mockClear()
    render(<MentionsHarness initial={{ a: 4, b: 5 }} onComplete={onComplete} />)
    screen.getByTestId('ballot-mention-2-fair').focus()
    await user.keyboard(' ')
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(true))
  })

  it('Classer : ajout, ↑ ↓ et ✕ au tap sans anneau forcé ; au clavier avec', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<RankingHarness onComplete={onComplete} />)
    // Ajout : focus sur la suivante à classer.
    await user.click(screen.getByTestId('ballot-unranked-2'))
    expectScriptFocus(screen.getByTestId('ballot-unranked-3'), { focusVisible: false })
    await user.keyboard('{Enter}')
    expectScriptFocus(screen.getByTestId('ballot-unranked-1'), { focusVisible: true })
    // ↓ jusqu'en bas : le focus passe sur ↑ de la même option.
    await user.click(screen.getByRole('button', { name: 'Descendre Rappel' }))
    expectScriptFocus(screen.getByRole('button', { name: 'Monter Rappel' }), { focusVisible: false })
    await user.keyboard('{Enter}')
    expectScriptFocus(screen.getByRole('button', { name: 'Descendre Rappel' }), { focusVisible: true })
    // ✕ : focus sur le ✕ suivant.
    await user.click(screen.getByRole('button', { name: 'Retirer Rappel du classement' }))
    expectScriptFocus(screen.getByRole('button', { name: 'Retirer Final du classement' }), { focusVisible: false })
    // Dernier ajout au clavier : la dernière option se place seule, « Valider » reçoit le geste.
    screen.getByTestId('ballot-unranked-2').focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByTestId('ballot-unranked-0'))
    expect(onComplete).toHaveBeenLastCalledWith(false)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('Classer : « Recommencer » au clavier, puis classement complété au clavier', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<RankingHarness initial={['a', 'b']} onComplete={onComplete} />)
    screen.getByTestId('ballot-rank-reset').focus()
    await user.keyboard('{Enter}')
    expectScriptFocus(screen.getByTestId('ballot-unranked-0'), { focusVisible: true })
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-1'))
    screen.getByTestId('ballot-unranked-2').focus()
    await user.keyboard('{Enter}')
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledWith(true)
  })

  it('« Ton vote » : bulletin complété au tap, le focus va sur « Valider mon vote » sans anneau forcé', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="ranking" options={SONGS} />)
    await user.click(screen.getByTestId('ballot-unranked-3'))
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-unranked-1'))
    expectScriptFocus(screen.getByTestId('ballot-submit'), { focusVisible: false })
  })

  it('« Valider » incomplet, Classer : focus sur la 1re à classer, anneau seulement au clavier', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="elimination" options={SONGS} />)
    await user.click(screen.getByTestId('ballot-unranked-0'))
    await user.click(screen.getByTestId('ballot-submit'))
    expectScriptFocus(screen.getByTestId('ballot-unranked-1'), { focusVisible: false, preventScroll: true })
    screen.getByTestId('ballot-submit').focus()
    await user.keyboard('{Enter}')
    expectScriptFocus(screen.getByTestId('ballot-unranked-1'), { focusVisible: true, preventScroll: true })
    expect(castDecisionBallot).not.toHaveBeenCalled()
  })

  it('« Valider » incomplet, Mentions : la 1re option sans mention se déplie, anneau seulement au clavier', async () => {
    const user = userEvent.setup()
    render(<CardHarness system="majority_judgment" options={VENUES} />)
    await user.click(screen.getByTestId('ballot-mention-0-good'))
    await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await user.click(screen.getByRole('button', { name: 'Replier La Cave' }))
    await user.click(screen.getByTestId('ballot-submit'))
    const group = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await waitFor(() => expectScriptFocus(within(group).getByRole('radio', { name: 'Très bien' }), { focusVisible: false, preventScroll: true }))
    await user.click(screen.getByRole('button', { name: 'Replier La Cave' }))
    screen.getByTestId('ballot-submit').focus()
    await user.keyboard('{Enter}')
    const again = await screen.findByRole('radiogroup', { name: 'Mention pour La Cave' })
    await waitFor(() => expectScriptFocus(within(again).getByRole('radio', { name: 'Très bien' }), { focusVisible: true, preventScroll: true }))
  })
})
