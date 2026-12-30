import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'
import { act, renderHook, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const upsertDecisionVote = vi.fn()
const deleteDecisionVote = vi.fn()
const toastSpy = vi.fn()

vi.mock('@/lib/decisions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/decisions')>()
  return {
    ...actual,
    upsertDecisionVote: (...args: unknown[]) => upsertDecisionVote(...args),
    deleteDecisionVote: (...args: unknown[]) => deleteDecisionVote(...args),
  }
})

// Appels enregistrés, et vraies notifications derrière : les tests « fiche quittée » (BAR-1014)
// montent le `<Toaster />` de l'app pour vérifier laquelle se ferme.
vi.mock('@/hooks/use-toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-toast')>()
  return {
    ...actual,
    toast: (...args: Parameters<typeof actual.toast>) => {
      toastSpy(...args)
      return actual.toast(...args)
    },
  }
})

import { toast } from '@/hooks/use-toast'
import { useDecisionVote } from '@/hooks/useDecisionVote'
import { Toaster } from '@/components/ui/toaster'
import { VoteCard } from '@/app/decisions/[id]/VoteCard'
import type { DecisionVoteValue } from '@/lib/decisions'

function setup(currentVote: DecisionVoteValue | null = null) {
  const onChanged = vi.fn()
  const hook = renderHook(() =>
    useDecisionVote({ decisionId: 'd1', userId: 'u1', versionId: 'v1', currentVote, onChanged })
  )
  return { ...hook, onChanged }
}

function lastToast() {
  return toastSpy.mock.calls.at(-1)?.[0] as { title: string; action?: ReactElement<{ onClick: () => void }> }
}

beforeEach(() => {
  upsertDecisionVote.mockReset().mockResolvedValue(undefined)
  deleteDecisionVote.mockReset().mockResolvedValue(undefined)
  toastSpy.mockReset()
})

describe('useDecisionVote', () => {
  it('enregistre un vote et annonce « Vote enregistré »', async () => {
    const { result, onChanged } = setup()
    await act(() => result.current.cast('approve'))
    expect(upsertDecisionVote).toHaveBeenCalledWith('d1', 'u1', 'approve', 'v1')
    expect(result.current.vote).toBe('approve')
    expect(lastToast().title).toBe('Vote enregistré : Approuver')
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('retoucher le vote déjà choisi ne le supprime plus', async () => {
    const { result } = setup('approve')
    await act(() => result.current.cast('approve'))
    expect(deleteDecisionVote).not.toHaveBeenCalled()
    expect(upsertDecisionVote).not.toHaveBeenCalled()
    expect(result.current.vote).toBe('approve')
    expect(lastToast().title).toBe("C'est déjà ton vote")
  })

  it('changer de vote est direct, avec « Vote modifié »', async () => {
    const { result } = setup('approve')
    await act(() => result.current.cast('reject'))
    expect(result.current.vote).toBe('reject')
    expect(lastToast().title).toBe('Vote modifié : Refuser')
  })

  it('retrait explicite puis Annuler ré-enregistre le vote précédent', async () => {
    const { result } = setup('reject')
    await act(() => result.current.remove())
    expect(deleteDecisionVote).toHaveBeenCalledWith('d1', 'u1', 'v1')
    expect(result.current.vote).toBeNull()

    const removed = lastToast() as { title: string; duration?: number; action?: ReactElement<{ onClick: () => void }> }
    expect(removed.title).toBe('Vote retiré')
    expect(removed.duration).toBe(5000)

    await act(async () => {
      removed.action!.props.onClick()
    })
    expect(upsertDecisionVote).toHaveBeenCalledWith('d1', 'u1', 'reject', 'v1')
    expect(result.current.vote).toBe('reject')
    expect(lastToast().title).toBe('Vote rétabli : Refuser')
  })

  it('« Annuler » n’écrase pas un vote refait pendant le délai (BAR-112)', async () => {
    const { result } = setup('reject')
    await act(() => result.current.remove())
    const removed = lastToast()

    await act(() => result.current.cast('approve'))
    expect(result.current.vote).toBe('approve')
    upsertDecisionVote.mockClear()

    await act(async () => {
      removed.action!.props.onClick()
    })
    expect(upsertDecisionVote).not.toHaveBeenCalled()
    expect(result.current.vote).toBe('approve')
    expect(lastToast().title).toBe('Ton nouveau vote est conservé')
  })

  it('« Annuler » d’un ancien retrait est sans effet après un nouveau retrait (BAR-112)', async () => {
    const { result } = setup('reject')
    await act(() => result.current.remove())
    const firstRemoval = lastToast()
    await act(() => result.current.cast('approve'))
    await act(() => result.current.remove())
    const secondRemoval = lastToast()
    upsertDecisionVote.mockClear()

    await act(async () => {
      firstRemoval.action!.props.onClick()
    })
    expect(upsertDecisionVote).not.toHaveBeenCalled()
    expect(result.current.vote).toBeNull()

    await act(async () => {
      secondRemoval.action!.props.onClick()
    })
    expect(upsertDecisionVote).toHaveBeenCalledWith('d1', 'u1', 'approve', 'v1')
    expect(result.current.vote).toBe('approve')
  })

  it('« Annuler » n’écrase pas un vote resynchronisé depuis le serveur (autre appareil)', async () => {
    const onChanged = vi.fn()
    const { result, rerender } = renderHook(
      ({ currentVote }: { currentVote: DecisionVoteValue | null }) =>
        useDecisionVote({ decisionId: 'd1', userId: 'u1', versionId: 'v1', currentVote, onChanged }),
      { initialProps: { currentVote: 'reject' as DecisionVoteValue | null } }
    )
    await act(() => result.current.remove())
    const removed = lastToast()
    rerender({ currentVote: null })
    rerender({ currentVote: 'abstain' })
    expect(result.current.vote).toBe('abstain')

    await act(async () => {
      removed.action!.props.onClick()
    })
    expect(upsertDecisionVote).not.toHaveBeenCalled()
    expect(result.current.vote).toBe('abstain')
  })

  it("échec d'envoi : le vote précédent reste affiché et Réessayer renvoie le même choix", async () => {
    upsertDecisionVote.mockRejectedValueOnce(new Error('Failed to fetch'))
    const { result, onChanged } = setup('abstain')

    await act(() => result.current.cast('approve'))
    expect(result.current.vote).toBe('abstain')
    expect(result.current.pending).toBeNull()
    expect(result.current.failure).toEqual({ action: 'vote', value: 'approve' })
    expect(onChanged).not.toHaveBeenCalled()

    await act(() => result.current.retry())
    expect(upsertDecisionVote).toHaveBeenLastCalledWith('d1', 'u1', 'approve', 'v1')
    expect(result.current.vote).toBe('approve')
    expect(result.current.failure).toBeNull()
  })

  it('refus de la base : failure.refusal renseigné et retry sans effet (BAR-134)', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })
    const { result } = setup()
    await act(() => result.current.cast('approve'))
    expect(result.current.failure).toEqual({
      action: 'vote',
      value: 'approve',
      refusal: 'Cette décision est close : les votes sont fermés.',
    })
    await act(() => result.current.retry())
    expect(upsertDecisionVote).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['decision_closed', 'close'],
    ['decision_deadline_passed', 'échéance passée'],
  ])('refus %s (%s) : onChanged appelé pour recharger la décision (BAR-136)', async (message) => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message })
    const { result, onChanged } = setup()
    await act(() => result.current.cast('approve'))
    expect(result.current.failure?.refusal).toBeTruthy()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('retrait refusé (décision close) : onChanged appelé (BAR-136)', async () => {
    deleteDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })
    const { result, onChanged } = setup('approve')
    await act(() => result.current.remove())
    expect(result.current.vote).toBe('approve')
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('échec réseau ou refus de droits : pas de rechargement (BAR-136)', async () => {
    upsertDecisionVote.mockRejectedValueOnce(new Error('Failed to fetch'))
    upsertDecisionVote.mockRejectedValueOnce({ code: '42501', message: 'permission denied' })
    const { result, onChanged } = setup()
    await act(() => result.current.cast('approve'))
    await act(() => result.current.cast('reject'))
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('échec du retrait : le vote reste en place', async () => {
    deleteDecisionVote.mockRejectedValueOnce(new Error('offline'))
    const { result } = setup('approve')
    await act(() => result.current.remove())
    expect(result.current.vote).toBe('approve')
    expect(result.current.failure).toEqual({ action: 'remove' })
  })

  it('ignore un double toucher pendant l’envoi', async () => {
    let resolve!: () => void
    upsertDecisionVote.mockImplementationOnce(() => new Promise<void>((r) => (resolve = r)))
    const { result } = setup()
    let first!: Promise<void>
    act(() => {
      first = result.current.cast('approve')
    })
    expect(result.current.pending).toBe('approve')
    await act(() => result.current.cast('reject'))
    expect(upsertDecisionVote).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve()
      await first
    })
    expect(result.current.vote).toBe('approve')
  })
})

// BAR-1014 : la notification est globale (`<Toaster />` d'App.tsx), mais « Annuler » ne vaut que
// sur la fiche où le vote a été retiré (BAR-112). Radix retire du DOM une notification fermée.
describe('useDecisionVote — fiche quittée (BAR-1014)', () => {
  const shownToast = () => screen.queryByTestId('toast')

  it('quitter la fiche ferme « Vote retiré », et « Annuler » touché pendant la fermeture n’écrit plus rien', async () => {
    render(<Toaster />)
    const { result, unmount, onChanged } = setup('approve')
    await act(() => result.current.remove())
    const removed = lastToast()
    expect(shownToast()).toHaveTextContent('Vote retiré')
    toastSpy.mockClear()
    onChanged.mockClear()

    // « Retour aux décisions » : la fiche se démonte.
    unmount()
    expect(shownToast()).not.toBeInTheDocument()

    // Au téléphone, le bouton reste touchable pendant l'animation de fermeture.
    await act(async () => {
      removed.action!.props.onClick()
    })
    expect(upsertDecisionVote).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('ne ferme que sa notification : celle affichée depuis, par la fiche ou un autre écran, reste', async () => {
    render(<Toaster />)
    const { result, unmount } = setup('approve')
    await act(() => result.current.remove())
    act(() => {
      toast({ title: 'Commentaire supprimé' })
    })
    expect(shownToast()).toHaveTextContent('Commentaire supprimé')

    unmount()
    expect(shownToast()).toHaveTextContent('Commentaire supprimé')
  })

  it('la fiche affiche une autre décision : « Vote retiré » se ferme, son « Annuler » n’écrit plus rien', async () => {
    render(<Toaster />)
    const { result, rerender } = renderHook(
      ({ decisionId }: { decisionId: string }) =>
        useDecisionVote({ decisionId, userId: 'u1', versionId: 'v1', currentVote: 'approve' }),
      { initialProps: { decisionId: 'd1' } }
    )
    await act(() => result.current.remove())
    const removed = lastToast()

    rerender({ decisionId: 'd2' })
    expect(shownToast()).not.toBeInTheDocument()

    await act(async () => {
      removed.action!.props.onClick()
    })
    expect(upsertDecisionVote).not.toHaveBeenCalled()
  })

  it('fiche quittée pendant l’envoi du retrait : « Vote retiré » s’affiche, sans « Annuler »', async () => {
    let resolve!: () => void
    deleteDecisionVote.mockImplementationOnce(() => new Promise<void>((r) => (resolve = r)))
    render(<Toaster />)
    const { result, unmount } = setup('approve')
    let removal!: Promise<void>
    act(() => {
      removal = result.current.remove()
    })

    unmount()
    await act(async () => {
      resolve()
      await removal
    })
    expect(lastToast().title).toBe('Vote retiré')
    expect(lastToast().action).toBeUndefined()
    expect(shownToast()).toHaveTextContent('Vote retiré')
    expect(screen.queryByRole('button', { name: 'Annuler' })).not.toBeInTheDocument()
  })
})

describe('VoteCard', () => {
  function Harness({ initial = null }: { initial?: DecisionVoteValue | null }) {
    const state = useDecisionVote({ decisionId: 'd1', userId: 'u1', versionId: null, currentVote: initial })
    return <VoteCard state={state} isClosed={false} />
  }

  it('marque le bouton choisi (aria-pressed) et annonce « Ton vote : X »', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(screen.getByRole('button', { name: 'Approuver' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'false')
    const status = screen.getByTestId('my-vote-status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent('Ton vote : Approuver')
    expect(screen.getByRole('button', { name: 'Retirer mon vote' })).toBeInTheDocument()
  })

  it("affiche « Ton vote n'a pas été envoyé » avec Réessayer en cas d'échec", async () => {
    upsertDecisionVote.mockRejectedValueOnce(new Error('Failed to fetch'))
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    expect(screen.getByRole('alert')).toHaveTextContent("Ton vote n'a pas été envoyé.")
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refuser' })).toHaveAttribute('aria-pressed', 'true')
  })

  // BAR-462 (revue de la PR #119) : `text-destructive` sur `bg-destructive/10` restait sous le
  // contraste AA (3,3:1 en clair, 1,9:1 en sombre). Couleurs des bulletins du lot 3 : 7,6:1 et 8,5:1.
  it.each([
    ['échec d’envoi', () => upsertDecisionVote.mockRejectedValueOnce(new Error('Failed to fetch'))],
    ['refus de la base', () => upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })],
  ])('%s : encadré d’erreur aux couleurs AA des bulletins, en clair et en sombre', async (_cas, failNextVote) => {
    failNextVote()
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    const alert = screen.getByRole('alert')
    expect(alert).toBe(screen.getByTestId('vote-error'))
    expect(alert).toHaveClass('border-red-700/50', 'bg-red-50', 'text-red-800')
    expect(alert).toHaveClass('dark:border-red-500/50', 'dark:bg-red-950', 'dark:text-red-300')
    // Une classe par assertion : `not.toHaveClass(a, b)` passerait dès qu'une seule manque.
    for (const old of ['text-destructive', 'bg-destructive/10', 'border-destructive/50']) {
      expect(alert).not.toHaveClass(old)
    }
  })

  it('vote refusé par la base (décision close) : message lisible, sans Réessayer (BAR-134)', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Approuver' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Cette décision est close : les votes sont fermés.')
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Tu n'as pas encore voté.")
  })

  it('vote refusé par la base (échéance passée) : message lisible (BAR-134)', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_deadline_passed' })
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    expect(screen.getByRole('alert')).toHaveTextContent("L'échéance de cette décision est passée")
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
  })

  it('décision clôturée : pas de boutons, texte « Vote clos »', () => {
    function Closed() {
      const state = useDecisionVote({ decisionId: 'd1', userId: 'u1', versionId: null, currentVote: 'abstain' })
      return <VoteCard state={state} isClosed />
    }
    render(<Closed />)
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — ton vote : S'abstenir")
  })
})
