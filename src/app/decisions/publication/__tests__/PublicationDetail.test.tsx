import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'

import type { Decision } from '@/lib/decisions'
import type { ElementState, PublicationElement, PublicationState } from '@/lib/publications'
import type { PublicationData } from '@/hooks/usePublication'

const toast = vi.fn()
const approveRemainingElements = vi.fn()
const markPublicationPublished = vi.fn()
const reload = vi.fn()
const updateDecision = vi.fn()
const closeDecision = vi.fn()
let auth = { user: { id: 'uid-voter' }, isAdmin: false }
let data: PublicationData

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
// Appels enregistrés, et vraies notifications derrière : les tests BAR-1029 montent le
// `<Toaster />` de l'app pour vérifier que « N éléments mis en OK » se ferme à l'envoi.
vi.mock('@/hooks/use-toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-toast')>()
  return {
    ...actual,
    toast: (...a: Parameters<typeof actual.toast>) => {
      toast(...a)
      return actual.toast(...a)
    },
  }
})
vi.mock('@/hooks/usePublication', () => ({
  usePublication: () => ({ data, isLoading: false, error: null, reload }),
}))
vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: () => <div data-testid="drive-thumbnail" data-state="loaded" />,
}))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  updateDecision: (...a: unknown[]) => updateDecision(...a),
  closeDecision: (...a: unknown[]) => closeDecision(...a),
}))
vi.mock('@/lib/publications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/publications')>()),
  approveRemainingElements: (...a: unknown[]) => approveRemainingElements(...a),
  markPublicationPublished: (...a: unknown[]) => markPublicationPublished(...a),
}))

import { Toaster } from '@/components/ui/toaster'
import { ALL_OK_UNDO_MS, PublicationDetail } from '../PublicationDetail'

const decision: Decision = {
  id: 'd1',
  title: 'Post du concert',
  description: null,
  template_type: null,
  subject: 'social_post',
  vote_system: 'element_review',
  privacy: 'nominative',
  auto_close_when_all_voted: false,
  client_request_id: null,
  status: 'open',
  created_by: 'uid-author',
  deadline: '2099-12-19T17:00:00Z',
  created_at: '2026-12-13T10:00:00Z',
  updated_at: '2026-12-13T10:00:00Z',
}

function element(
  kind: PublicationElement['kind'],
  extra: Partial<PublicationElement> = {}
): PublicationElement {
  return {
    id: `e-${kind}`,
    band_id: 'b1',
    decision_id: 'd1',
    version_id: 'v1',
    kind,
    position: 1,
    drive_file_id: null,
    drive_revision: null,
    file_name: null,
    mime_type: null,
    media_type: null,
    format: null,
    legacy_url: null,
    caption: kind === 'caption' ? 'Samedi au Rex' : null,
    tags: kind === 'tags' ? ['#live'] : null,
    music_title: null,
    music_artist: null,
    music_url: null,
    publication_date: null,
    fingerprint: `fp-${kind}`,
    created_at: '2026-12-13T10:00:00Z',
    ...extra,
  }
}

function elementState(el: PublicationElement, extra: Partial<ElementState> = {}): ElementState {
  return {
    element_id: el.id,
    version_id: 'v1',
    version_number: 1,
    kind: el.kind,
    position: 1,
    ok: 0,
    change: 0,
    veto: 0,
    voters_expected: 4,
    pending: 4,
    status: 'pending',
    my_vote: null,
    ...extra,
  }
}

function publicationState(extra: Partial<PublicationState> = {}): PublicationState {
  return {
    decision_id: 'd1',
    created_by: 'uid-author',
    state: 'in_review',
    version_id: 'v1',
    version_number: 1,
    elements_count: 3,
    validated_count: 0,
    changes_count: 0,
    blocked_count: 0,
    pending_count: 3,
    voters_expected: 4,
    my_remaining_count: 3,
    deadline: '2099-12-19T17:00:00Z',
    deadline_passed: false,
    draft_version_id: null,
    closed_at: null,
    published_url: null,
    published_at: null,
    content_changed_count: 0,
    ...extra,
  }
}

const media = element('media', {
  drive_file_id: 'aaaaaaaaaaa',
  file_name: 'scene.jpg',
  media_type: 'photo',
  format: 'post',
})
const caption = element('caption')
const tags = element('tags')

function setData(
  states: Partial<Record<string, Partial<ElementState>>> = {},
  state: Partial<PublicationState> = {}
) {
  const elements = [media, caption, tags]
  data = {
    state: publicationState(state),
    elements,
    versions: [],
    elementStates: elements.map((e) => elementState(e, states[e.kind])),
    votes: [],
    users: [],
  }
}

function renderDetail() {
  return render(
    <MemoryRouter>
      <PublicationDetail decision={decision} onDecisionChanged={() => {}} />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  auth = { user: { id: 'uid-voter' }, isAdmin: false }
  toast.mockReset()
  reload.mockReset().mockResolvedValue(undefined)
  approveRemainingElements.mockReset().mockResolvedValue(2)
  markPublicationPublished.mockReset().mockResolvedValue(undefined)
  updateDecision.mockReset().mockResolvedValue(undefined)
  closeDecision.mockReset().mockResolvedValue(undefined)
  setData()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PublicationDetail (BAR-214)', () => {
  it('votant : chaque élément est « à voter », barre « Tout est OK » avec le reste', () => {
    renderDetail()
    for (const key of ['media-1', 'caption', 'tags'])
      expect(screen.getByTestId(`element-${key}`)).toHaveAttribute('data-state', 'to_vote')
    expect(screen.getByTestId('all-ok')).toHaveAttribute('data-remaining', '3')
  })

  it('barre « Tout est OK » : sa hauteur est publiée, une notification passe au-dessus de son bouton (BAR-406)', () => {
    // jsdom n'applique pas Tailwind : la position fixe de la barre (téléphone) est posée ici.
    const css = document.head.appendChild(document.createElement('style'))
    css.textContent = '[data-testid="all-ok-bar"] { position: fixed }'
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 69 } as DOMRect)
    const published = () => document.documentElement.style.getPropertyValue('--bottom-bar-h')
    try {
      renderDetail()
      expect(published()).toBe('69px')
      // « Tout est OK » masque la barre : la notification d'annulation reprend sa place.
      fireEvent.click(screen.getByTestId('all-ok'))
      expect(screen.queryByTestId('all-ok-bar')).not.toBeInTheDocument()
      expect(published()).toBe('')
    } finally {
      rect.mockRestore()
      css.remove()
    }
  })

  it('« Tout est OK » ne touche pas un élément déjà voté ; annulable avant l’envoi', async () => {
    setData({ tags: { my_vote: 'veto', veto: 1, pending: 3, status: 'blocked' } })
    renderDetail()
    expect(screen.getByTestId('all-ok')).toHaveAttribute('data-remaining', '2')
    fireEvent.click(screen.getByTestId('all-ok'))

    // Affichage immédiat, envoi différé : rien n'est encore parti.
    expect(screen.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('element-tags-choice-veto')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('all-ok-bar')).not.toBeInTheDocument()
    expect(approveRemainingElements).not.toHaveBeenCalled()

    // « Annuler » dans le toast.
    const action = (toast.mock.calls[0][0] as { action: ReactElement<{ onClick: () => void }> }).action
    act(() => action.props.onClick())
    expect(screen.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('all-ok')).toHaveAttribute('data-remaining', '2')
    act(() => {
      vi.advanceTimersByTime(ALL_OK_UNDO_MS + 100)
    })
    expect(approveRemainingElements).not.toHaveBeenCalled()
  })

  it('sans annulation : une seule requête après le délai', async () => {
    renderDetail()
    fireEvent.click(screen.getByTestId('all-ok'))
    await act(async () => {
      vi.advanceTimersByTime(ALL_OK_UNDO_MS + 100)
    })
    expect(approveRemainingElements).toHaveBeenCalledTimes(1)
    expect(approveRemainingElements).toHaveBeenCalledWith('d1', 'v1')
  })

  // BAR-1029 : les votes partent avant la fin du délai si l'on quitte la fiche, si l'appli passe
  // en arrière-plan ou si la page se ferme. La notification est globale (`<Toaster />` d'App.tsx) :
  // elle doit se fermer à l'envoi, sinon « Annuler » reste proposé sans plus rien pouvoir annuler.
  // Radix retire du DOM une notification fermée (pas d'animation dans jsdom).
  describe('« Tout est OK » : la notification se ferme quand les votes partent (BAR-1029)', () => {
    const notice = () => screen.queryByTestId('toast')
    /** « Annuler » de la notification, touchable au téléphone pendant son animation de fermeture. */
    const undoOfNotice = () =>
      (toast.mock.calls[0][0] as { action: ReactElement<{ onClick: () => void }> }).action.props.onClick
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    afterEach(() => {
      // Retour au getter de jsdom (« visible »).
      Reflect.deleteProperty(document, 'visibilityState')
    })

    it('fiche quittée pendant le délai : les votes partent, la notification se ferme, « Annuler » ne fait plus rien', () => {
      render(<Toaster />)
      const { unmount } = renderDetail()
      fireEvent.click(screen.getByTestId('all-ok'))
      expect(notice()).toHaveTextContent('3 éléments mis en OK')
      expect(within(notice()!).getByTestId('all-ok-undo')).toBeInTheDocument()
      const undo = undoOfNotice()
      expect(approveRemainingElements).not.toHaveBeenCalled()

      // « Retour aux décisions » : la fiche se démonte et envoie les votes aussitôt.
      unmount()
      expect(approveRemainingElements).toHaveBeenCalledTimes(1)
      expect(approveRemainingElements).toHaveBeenCalledWith('d1', 'v1')
      expect(notice()).not.toBeInTheDocument()

      // Au téléphone, « Annuler » reste touchable pendant l'animation de fermeture : sans effet.
      toast.mockClear()
      act(() => undo())
      act(() => {
        vi.advanceTimersByTime(ALL_OK_UNDO_MS + 100)
      })
      expect(approveRemainingElements).toHaveBeenCalledTimes(1)
      expect(toast).not.toHaveBeenCalled()
      expect(notice()).not.toBeInTheDocument()
    })

    it('appli en arrière-plan pendant le délai : les votes partent, la notification se ferme ; au retour, rien à annuler', async () => {
      let finish!: (count: number) => void
      approveRemainingElements.mockImplementationOnce(
        () => new Promise<number>((resolve) => (finish = resolve))
      )
      render(<Toaster />)
      renderDetail()
      fireEvent.click(screen.getByTestId('all-ok'))
      expect(notice()).toHaveTextContent('3 éléments mis en OK')
      const undo = undoOfNotice()

      // Autre appli, écran verrouillé : la fenêtre perd le focus, ce qui met en pause le minuteur
      // de la notification (Radix), et la page est masquée, ce qui envoie les votes.
      act(() => {
        window.dispatchEvent(new Event('blur'))
        setVisibility('hidden')
      })
      expect(approveRemainingElements).toHaveBeenCalledTimes(1)
      expect(approveRemainingElements).toHaveBeenCalledWith('d1', 'v1')
      expect(notice()).not.toBeInTheDocument()

      // Retour 15 s plus tard, bien après le délai, l'envoi encore en cours.
      act(() => {
        vi.advanceTimersByTime(15_000)
        setVisibility('visible')
        window.dispatchEvent(new Event('focus'))
      })
      expect(notice()).not.toBeInTheDocument()
      expect(screen.queryByTestId('all-ok-undo')).not.toBeInTheDocument()

      // « Annuler » touché pendant la fermeture : les éléments restent « OK », pas de « Tout est OK ».
      act(() => undo())
      expect(screen.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'true')
      expect(screen.queryByTestId('all-ok-bar')).not.toBeInTheDocument()

      await act(async () => finish(3))
      expect(reload).toHaveBeenCalledTimes(1)
      expect(approveRemainingElements).toHaveBeenCalledTimes(1)
    })

    it('fin du délai, notification en pause (focus sur « Annuler ») : elle se ferme quand même à l’envoi', async () => {
      render(<Toaster />)
      renderDetail()
      fireEvent.click(screen.getByTestId('all-ok'))
      // Focus dans la notification : Radix suspend sa fermeture automatique.
      act(() => within(notice()!).getByTestId('all-ok-undo').focus())
      await act(async () => {
        vi.advanceTimersByTime(ALL_OK_UNDO_MS + 100)
      })
      expect(approveRemainingElements).toHaveBeenCalledTimes(1)
      expect(notice()).not.toBeInTheDocument()
    })
  })

  it('auteur : ne vote pas, peut préparer une nouvelle version', () => {
    auth = { user: { id: 'uid-author' }, isAdmin: false }
    setData({}, { my_remaining_count: null })
    renderDetail()
    expect(screen.queryByTestId('element-caption-choice-ok')).not.toBeInTheDocument()
    expect(screen.queryByTestId('all-ok-bar')).not.toBeInTheDocument()
    expect(screen.getByTestId('publication-new-version')).toBeInTheDocument()
  })

  it('veto : bandeau de blocage avec lien vers l’élément, verdict « Bloquée » du serveur', () => {
    setData({ caption: { status: 'blocked', veto: 1 } }, { state: 'blocked', blocked_count: 1 })
    renderDetail()
    expect(screen.getByTestId('element-caption')).toHaveAttribute('data-state', 'blocked')
    expect(screen.getByTestId('element-status-banner')).toHaveAttribute('data-blocked', '1')
    // Cible tactile de 44 px (BAR-275).
    expect(screen.getByTestId('element-blocking-link-caption')).toHaveClass('inline-flex', 'min-h-11', 'items-center')
    expect(screen.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'blocked')
    expect(screen.getByTestId('verdict-blocked-caption')).toBeInTheDocument()
    expect(screen.queryByTestId('mark-published')).not.toBeInTheDocument()
  })

  it('l’écran affiche le verdict du serveur sans le recalculer', () => {
    // Tous les éléments en attente côté éléments, mais le serveur dit « prête » : on suit le serveur.
    auth = { user: { id: 'uid-author' }, isAdmin: false }
    setData({}, { state: 'ready', validated_count: 3 })
    renderDetail()
    expect(screen.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'ready')
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Prête à publier')
    expect(screen.getByTestId('mark-published')).toBeInTheDocument()
  })

  it('verdict « Prête à publier » : l’icône seule, pas d’emoji ✅ en double (BAR-406)', () => {
    auth = { user: { id: 'uid-author' }, isAdmin: false }
    setData({}, { state: 'ready', validated_count: 3 })
    renderDetail()
    const headline = screen.getByTestId('verdict-headline')
    expect(headline.textContent).toBe('Prête à publier')
    expect(headline.querySelector('svg')).not.toBeNull()
  })

  it('un seul terme : badge et bandeau disent « À modifier », comme le bouton de vote (BAR-406)', () => {
    setData(
      { caption: { status: 'changes_requested', change: 1, pending: 3 } },
      { state: 'changes_requested', changes_count: 1 }
    )
    renderDetail()
    expect(screen.getByTestId('element-caption')).toHaveAttribute('data-state', 'to_revise')
    expect(screen.getByTestId('element-caption-badge')).toHaveTextContent('À modifier')
    const banner = screen.getByTestId('element-status-banner')
    expect(banner).toHaveTextContent('1 à modifier')
    expect(document.body).not.toHaveTextContent(/revoir/i)
  })

  it('« Marquer comme publié » : les médias Drive de la version sont relus avant l’appel (BAR-490)', async () => {
    auth = { user: { id: 'uid-author' }, isAdmin: false }
    setData({}, { state: 'ready', validated_count: 3 })
    renderDetail()
    fireEvent.click(screen.getByTestId('mark-published'))
    fireEvent.click(await screen.findByTestId('mark-published-confirm'))
    await waitFor(() => expect(screen.queryByTestId('mark-published-confirm')).not.toBeInTheDocument())
    expect(markPublicationPublished).toHaveBeenCalledTimes(1)
    expect(markPublicationPublished).toHaveBeenCalledWith('d1', '', ['aaaaaaaaaaa'])
  })

  it('« Marquer comme publié » refusé faute de type lu : message de la base, dialogue ouvert (BAR-490)', async () => {
    auth = { user: { id: 'uid-author' }, isAdmin: false }
    setData({}, { state: 'ready', validated_count: 3 })
    markPublicationPublished.mockRejectedValueOnce({ code: 'P0001', message: 'publication_media_unverified' })
    renderDetail()
    fireEvent.click(screen.getByTestId('mark-published'))
    fireEvent.click(await screen.findByTestId('mark-published-confirm'))
    expect(await screen.findByTestId('mark-published-error')).toHaveTextContent(
      'Ouvre l’aperçu de chaque média pour qu’il soit vérifié, puis réessaie.'
    )
  })

  it('« Marquer comme publié » réservé à l’auteur et aux admins', () => {
    setData({}, { state: 'ready', validated_count: 3 })
    renderDetail()
    expect(screen.queryByTestId('mark-published')).not.toBeInTheDocument()
  })

  describe('fichier Drive modifié depuis la validation (BAR-465)', () => {
    // Tout est validé sauf le média, dont le fichier Drive a changé : la base dit `content_changed`.
    const changed = () =>
      setData(
        {
          media: { status: 'content_changed', ok: 4, pending: 0 },
          caption: { status: 'validated', ok: 4, pending: 0 },
          tags: { status: 'validated', ok: 4, pending: 0 },
        },
        {
          state: 'content_changed',
          validated_count: 2,
          pending_count: 0,
          content_changed_count: 1,
          my_remaining_count: 0,
        }
      )
    const message = 'Le fichier Drive a changé depuis la validation'

    it('élément : libellé « Fichier modifié » et explication, plus jamais « À modifier »', () => {
      changed()
      renderDetail()
      const card = screen.getByTestId('element-media-1')
      expect(card).toHaveAttribute('data-state', 'content_changed')
      expect(screen.getByTestId('element-media-1-badge')).toHaveTextContent('Fichier modifié')
      expect(screen.getByTestId('element-media-1-badge')).not.toHaveTextContent('À modifier')
      expect(screen.getByTestId('element-media-1-content-changed')).toHaveTextContent(`${message}.`)
      expect(document.body).not.toHaveTextContent(/revoir/i)
      // Bandeau d'état : compté à part, ni « à modifier » ni « en attente ».
      const banner = screen.getByTestId('element-status-banner')
      expect(banner).toHaveAttribute('data-content-changed', '1')
      expect(banner).toHaveAttribute('data-to-revise', '0')
      expect(banner).toHaveAttribute('data-remaining', '0')
      expect(banner).toHaveTextContent('2 validés sur 3 · 1 fichier modifié')
    })

    it('auteur : verdict « Fichier Drive modifié », lien vers le média, un seul bouton de nouvelle version', () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      changed()
      renderDetail()
      const verdict = screen.getByTestId('decision-verdict')
      expect(verdict).toHaveAttribute('data-outcome', 'content_changed')
      expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Fichier Drive modifié')
      expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
        `${message} : renvoie une nouvelle version au vote.`
      )
      const link = screen.getByTestId('verdict-content-changed-media-1')
      expect(link).toHaveTextContent('Média 1')
      expect(link).toHaveTextContent('scene.jpg')
      expect(link).toHaveClass('min-h-11')
      // Le bouton est dans le verdict, pas en double plus bas ; jamais « Marquer comme publié ».
      expect(screen.getAllByTestId('publication-new-version')).toHaveLength(1)
      expect(within(verdict).getByTestId('publication-new-version')).toHaveTextContent(
        'Préparer une nouvelle version'
      )
      expect(screen.queryByTestId('mark-published')).not.toBeInTheDocument()
    })

    it('auteur avec une nouvelle version en préparation : « Reprendre la nouvelle version »', () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      changed()
      data = { ...data, state: { ...data.state!, draft_version_id: 'v2-draft' } }
      renderDetail()
      expect(screen.getByTestId('publication-new-version')).toHaveTextContent('Reprendre la nouvelle version')
    })

    it('autre membre : l’auteur doit renvoyer la version, ni bouton ni « Publié »', () => {
      changed()
      renderDetail()
      expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
        `${message} : l’auteur doit renvoyer une nouvelle version au vote.`
      )
      expect(screen.queryByTestId('publication-new-version')).not.toBeInTheDocument()
      expect(screen.queryByTestId('mark-published')).not.toBeInTheDocument()
    })

    it('deux fichiers modifiés : titre et message au pluriel', () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      const second = element('media', {
        id: 'e-media-2',
        position: 2,
        drive_file_id: 'bbbbbbbbbbb',
        file_name: 'foule.jpg',
        media_type: 'photo',
        format: 'post',
      })
      data = {
        state: publicationState({ state: 'content_changed', content_changed_count: 2, elements_count: 2 }),
        elements: [media, second],
        versions: [],
        elementStates: [
          elementState(media, { status: 'content_changed' }),
          elementState(second, { status: 'content_changed', position: 2 }),
        ],
        votes: [],
        users: [],
      }
      renderDetail()
      expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Fichiers Drive modifiés')
      expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
        '2 fichiers Drive ont changé depuis la validation : renvoie une nouvelle version au vote.'
      )
      expect(screen.getByTestId('verdict-content-changed-media-2')).toHaveTextContent('foule.jpg')
    })

    it('« Marquer comme publié » : les médias Drive de la version sont transmis pour être relus avant l’appel', async () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      setData({}, { state: 'ready', validated_count: 3 })
      renderDetail()
      fireEvent.click(screen.getByTestId('mark-published'))
      fireEvent.click(await screen.findByTestId('mark-published-confirm'))
      await waitFor(() => expect(screen.queryByTestId('mark-published-confirm')).not.toBeInTheDocument())
      expect(markPublicationPublished).toHaveBeenCalledTimes(1)
      expect(markPublicationPublished).toHaveBeenCalledWith('d1', '', ['aaaaaaaaaaa'])
    })

    it('« Marquer comme publié » refusé (fichier modifié) : message dans la fenêtre, fiche relue', async () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      setData({}, { state: 'ready', validated_count: 3 })
      markPublicationPublished.mockRejectedValueOnce({ code: 'P0001', message: 'publication_media_changed' })
      renderDetail()
      fireEvent.click(screen.getByTestId('mark-published'))
      fireEvent.click(await screen.findByTestId('mark-published-confirm'))
      expect(await screen.findByTestId('mark-published-error')).toHaveTextContent(
        'Le fichier Drive d’un média a changé depuis la validation : renvoie une nouvelle version au vote.'
      )
      expect(reload).toHaveBeenCalledTimes(1)
      expect(toast).not.toHaveBeenCalledWith({ title: 'Marquée comme publiée' })
    })

    it('« Marquer comme publié » sans réseau : message, pas de relecture inutile', async () => {
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      setData({}, { state: 'ready', validated_count: 3 })
      markPublicationPublished.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      renderDetail()
      fireEvent.click(screen.getByTestId('mark-published'))
      fireEvent.click(await screen.findByTestId('mark-published-confirm'))
      expect(await screen.findByTestId('mark-published-error')).toHaveTextContent(
        'Connexion au serveur impossible'
      )
      expect(reload).not.toHaveBeenCalled()
    })
  })

  describe('« Décaler l’échéance » (BAR-271)', () => {
    beforeEach(() => {
      // 14 déc. 2026, 16h42 à Paris.
      vi.setSystemTime(new Date('2026-12-14T15:42:00Z'))
      auth = { user: { id: 'uid-author' }, isAdmin: false }
      setData({}, { deadline_passed: true, deadline: '2026-12-13T17:00:00Z', my_remaining_count: null })
    })

    it('pas de `min` à l’heure courante ; pré-rempli demain même heure', () => {
      renderDetail()
      const input = screen.getByTestId('decision-new-deadline')
      expect(input).not.toHaveAttribute('min')
      expect(input).toHaveValue('2026-12-15T16:00')
      expect(screen.getByTestId('decision-postpone-submit')).toBeEnabled()
    })

    it('demain à une heure antérieure à l’heure courante : acceptée, envoyée à l’heure de Paris', async () => {
      renderDetail()
      fireEvent.change(screen.getByTestId('decision-new-deadline'), { target: { value: '2026-12-15T08:00' } })
      expect(screen.queryByTestId('decision-postpone-error')).not.toBeInTheDocument()
      await act(async () => {
        fireEvent.click(screen.getByTestId('decision-postpone-submit'))
      })
      expect(updateDecision).toHaveBeenCalledWith('d1', { deadline: '2026-12-15T07:00:00.000Z' })
    })

    it('demain 18h00 : stockée 17h00 UTC (18h00 à Paris)', async () => {
      renderDetail()
      fireEvent.change(screen.getByTestId('decision-new-deadline'), { target: { value: '2026-12-15T18:00' } })
      await act(async () => {
        fireEvent.click(screen.getByTestId('decision-postpone-submit'))
      })
      expect(updateDecision).toHaveBeenCalledWith('d1', { deadline: '2026-12-15T17:00:00.000Z' })
    })

    it('champ en pleine largeur, actions dessous : rien ne déborde à 360 px (BAR-406)', () => {
      renderDetail()
      const input = screen.getByTestId('decision-new-deadline')
      expect(input).toHaveClass('w-full', 'min-w-0')
      // Le bouton n'est plus sur la ligne du champ (un datetime-local ne rétrécit pas).
      expect(screen.getByTestId('decision-postpone-submit').parentElement).not.toContainElement(input)
      expect(screen.getByTestId('decision-postpone-submit')).toHaveTextContent('Décaler l’échéance')
      expect(screen.getByTestId('publication-withdraw')).toHaveTextContent('Retirer la publication')
    })

    it('« Retirer la publication » à côté de « Décaler » : confirmation, puis retrait (BAR-406)', async () => {
      renderDetail()
      fireEvent.click(screen.getByTestId('publication-withdraw'))
      const dialog = await screen.findByRole('alertdialog', { name: 'Retirer la publication ?' })
      expect(closeDecision).not.toHaveBeenCalled()
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Retirer' }))
      })
      expect(closeDecision).toHaveBeenCalledWith('d1')
      expect(toast).toHaveBeenCalledWith({ title: 'Publication retirée' })
    })

    it('menu ⋯ : l’entrée s’appelle « Retirer la publication », pas « Clôturer » (BAR-406)', async () => {
      renderDetail()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await user.click(screen.getByRole('button', { name: "Plus d'actions" }))
      expect(await screen.findByRole('menuitem', { name: 'Retirer la publication' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Clôturer' })).not.toBeInTheDocument()
    })

    it('votant (ni auteur ni admin) : pas de carte de gestion de l’échéance', () => {
      auth = { user: { id: 'uid-voter' }, isAdmin: false }
      renderDetail()
      expect(screen.queryByTestId('publication-deadline-passed')).not.toBeInTheDocument()
      expect(screen.queryByTestId('publication-withdraw')).not.toBeInTheDocument()
    })

    it('date passée : message et bouton désactivé, rien n’est envoyé', () => {
      renderDetail()
      const input = screen.getByTestId('decision-new-deadline')
      fireEvent.change(input, { target: { value: '2026-12-14T16:00' } })
      expect(screen.getByTestId('decision-postpone-error')).toHaveTextContent('Cette échéance est passée')
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByTestId('decision-postpone-submit')).toBeDisabled()
      expect(updateDecision).not.toHaveBeenCalled()
    })
  })
})
