// BAR-1182 : « Mot de passe oublié ? » sur /login, message neutre (pas d'énumération des comptes).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, type Location } from 'react-router-dom'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ resetPasswordForEmail: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { resetPasswordForEmail: mocks.resetPasswordForEmail } } }))

const auth = vi.hoisted(() => ({
  signInWithEmail: vi.fn(),
  signInWithGoogle: vi.fn(),
  signUpWithEmail: vi.fn(),
  isAuthenticated: false,
  isActive: false,
  isLoading: false,
  profileLoadFailed: false,
  isPasswordRecovery: false,
}))
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/pwa/OfflineStatusRow', () => ({ BuildStatusLine: () => null }))

import { AUTH_LINK_INVALID_MESSAGE, EMAIL_CONFIRMED_NOTICE, LoginPage, PASSWORD_RESET_NOTICE } from '../LoginPage'

// Texte tel que le lit Testing Library : espaces insécables (« : », « ? ») ramenées à des espaces.
const LINK_INVALID_TEXT = AUTH_LINK_INVALID_MESSAGE.replace(/\s+/g, ' ')

type Entry = string | { pathname: string; hash?: string; state?: unknown }

function renderLogin(entry: Entry = '/login') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <LoginPage />
    </MemoryRouter>
  )
}

/** Ouvre « Mot de passe oublié » depuis la connexion, adresse saisie, puis envoie. */
async function requestLink(address: string) {
  const user = userEvent.setup()
  const view = renderLogin()
  await user.type(screen.getByLabelText('Adresse email'), address)
  await user.click(screen.getByTestId('login-forgot-password'))
  await user.click(screen.getByTestId('forgot-password-submit'))
  return view
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
})

describe('lien « Mot de passe oublié ? »', () => {
  it('sous la connexion, il ouvre le formulaire avec l’adresse déjà saisie', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText('Adresse email'), 'membre@bandmanager.test')
    const link = screen.getByTestId('login-forgot-password')
    expect(link).toHaveTextContent('Mot de passe oublié ?')
    expect(link).toHaveAttribute('type', 'button')

    await user.click(link)
    expect(screen.getByRole('heading', { name: 'Mot de passe oublié' })).toBeInTheDocument()
    expect(screen.getByTestId('forgot-password-email')).toHaveValue('membre@bandmanager.test')
    // Ni mot de passe ni Google dans ce mode.
    expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continuer avec Google' })).not.toBeInTheDocument()
  })

  it('absent de l’inscription', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Créer un compte gratuitement' }))
    expect(screen.queryByTestId('login-forgot-password')).not.toBeInTheDocument()
  })

  it('« Retour à la connexion » revient au formulaire de connexion', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByTestId('login-forgot-password'))
    await user.click(screen.getByTestId('forgot-password-back'))
    expect(screen.getByRole('button', { name: 'Se connecter' })).toBeInTheDocument()
  })

  it('ouvert directement depuis l’écran du nouveau mot de passe (« Demander un nouveau lien »)', () => {
    renderLogin({ pathname: '/login', state: { mode: 'forgot' } })
    expect(screen.getByTestId('forgot-password-form')).toBeInTheDocument()
  })
})

describe('demande du lien', () => {
  it('succès : lien vers /reset-password, message neutre qui rappelle l’adresse', async () => {
    await requestLink('  membre@bandmanager.test ')
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith('membre@bandmanager.test', {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    const sent = await screen.findByTestId('forgot-password-sent')
    expect(sent).toHaveAttribute('role', 'status')
    expect(sent).toHaveTextContent(
      'Si un compte existe pour membre@bandmanager.test, un e-mail vient de partir avec un lien pour choisir un nouveau mot de passe.'
    )
    expect(screen.queryByTestId('forgot-password-error')).not.toBeInTheDocument()
  })

  it('message neutre identique que le compte existe ou non (aucune énumération)', async () => {
    // Supabase répond 200 pour une adresse inconnue ; pour un compte existant, il peut aussi
    // répondre 429 (demande trop rapprochée), 400 ou 500 (envoi refusé ou en échec).
    const responses = [
      { label: 'compte existant', value: { data: {}, error: null } },
      { label: 'adresse inconnue', value: { data: {}, error: null } },
      {
        label: 'compte existant, demande trop rapprochée',
        value: { data: null, error: new AuthApiError('For security purposes, you can only request this after 42 seconds.', 429, 'over_email_send_rate_limit') },
      },
      {
        label: 'compte existant, envoi en échec',
        value: { data: null, error: new AuthApiError('Error sending recovery email', 500, 'unexpected_failure') },
      },
      {
        label: 'compte existant, adresse refusée à l’envoi (email_address_invalid)',
        value: { data: null, error: new AuthApiError('Email address "qui@bandmanager.test" is invalid', 400, 'email_address_invalid') },
      },
      {
        label: 'compte existant, adresse refusée par le SMTP (email_address_not_authorized)',
        value: { data: null, error: new AuthApiError('Email address not authorized', 400, 'email_address_not_authorized') },
      },
    ]
    const shown: string[] = []
    for (const { label, value } of responses) {
      mocks.resetPasswordForEmail.mockResolvedValueOnce(value)
      const { unmount } = await requestLink('qui@bandmanager.test')
      shown.push((await screen.findByTestId('forgot-password-sent')).outerHTML)
      expect(screen.queryByTestId('forgot-password-error'), label).not.toBeInTheDocument()
      unmount()
    }
    expect(shown).toHaveLength(responses.length)
    expect(new Set(shown).size).toBe(1)
  })

  it('hors ligne : erreur, rien n’est parti', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: null, error: new AuthRetryableFetchError('Failed to fetch', 0) })
    await requestLink('membre@bandmanager.test')
    expect(await screen.findByTestId('forgot-password-error')).toHaveTextContent(
      'Pas de connexion. Vérifiez votre accès à Internet, puis réessayez.'
    )
    expect(screen.queryByTestId('forgot-password-sent')).not.toBeInTheDocument()
  })

  it('serveur injoignable (503) : la demande n’a pas abouti', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: null, error: new AuthRetryableFetchError('Service Unavailable', 503) })
    await requestLink('membre@bandmanager.test')
    expect(await screen.findByTestId('forgot-password-error')).toHaveTextContent(
      'La demande n’a pas abouti. Réessayez dans un instant.'
    )
  })

  it('adresse mal formée : dite, sans message neutre', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: new AuthApiError('Unable to validate email address: invalid format', 400, 'validation_failed'),
    })
    await requestLink('membre@')
    expect(await screen.findByTestId('forgot-password-error')).toHaveTextContent('Adresse e-mail invalide.')
    expect(screen.queryByTestId('forgot-password-sent')).not.toBeInTheDocument()
  })

  it('adresse vide : aucune demande', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByTestId('login-forgot-password'))
    await user.click(screen.getByTestId('forgot-password-submit'))
    expect(screen.getByTestId('forgot-password-error')).toHaveTextContent('Saisissez votre adresse e-mail.')
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled()
  })
})

describe('lien d’e-mail refusé par Supabase et revenu sur /login', () => {
  it('lien de confirmation expiré ou déjà utilisé : message clair', () => {
    renderLogin({
      pathname: '/login',
      hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    })
    expect(screen.getByText(LINK_INVALID_TEXT)).toBeInTheDocument()
    expect(screen.queryByText(/Email link is invalid/)).not.toBeInTheDocument()
  })

  it('sans erreur dans l’URL : aucun message', () => {
    renderLogin()
    expect(screen.queryByText(LINK_INVALID_TEXT)).not.toBeInTheDocument()
  })
})

describe('arrivée sur /login après un lien d’e-mail', () => {
  it('nouveau mot de passe enregistré : c’est dit, adresse remplie', () => {
    renderLogin({ pathname: '/login', state: { notice: 'password-reset', email: 'membre@bandmanager.test' } })
    expect(screen.getByText(PASSWORD_RESET_NOTICE)).toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('membre@bandmanager.test')
    expect(screen.getByRole('button', { name: 'Se connecter' })).toBeInTheDocument()
  })

  it('nouveau mot de passe enregistré : le message ne revient pas au rechargement de la page', () => {
    let current: Location | undefined
    function LocationProbe() {
      current = useLocation()
      return null
    }
    const { unmount } = render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { notice: 'password-reset', email: 'membre@bandmanager.test' } }]}>
        <LoginPage />
        <LocationProbe />
      </MemoryRouter>
    )
    // Affiché à l'arrivée, puis retiré de l'historique.
    expect(screen.getByText(PASSWORD_RESET_NOTICE)).toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('membre@bandmanager.test')
    expect(current?.pathname).toBe('/login')
    expect(current?.state).toBeNull()

    // Rechargement : le navigateur rend l'entrée d'historique telle qu'elle est désormais.
    unmount()
    const { pathname, hash, state } = current as Location
    renderLogin({ pathname, hash, state })
    expect(screen.queryByText(PASSWORD_RESET_NOTICE)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('')
  })

  it('lien de confirmation d’inscription ouvert : adresse confirmée, remplie, note lue une seule fois', () => {
    window.sessionStorage.setItem('bm:email-confirmed', 'nouveau@bandmanager.test')
    const { unmount } = renderLogin()
    expect(screen.getByText(EMAIL_CONFIRMED_NOTICE)).toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('nouveau@bandmanager.test')
    expect(window.sessionStorage.getItem('bm:email-confirmed')).toBeNull()

    unmount()
    renderLogin()
    expect(screen.queryByText(EMAIL_CONFIRMED_NOTICE)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('')
  })

  it('adresse confirmée sans adresse lisible : le message seul', () => {
    window.sessionStorage.setItem('bm:email-confirmed', '')
    renderLogin()
    expect(screen.getByText(EMAIL_CONFIRMED_NOTICE)).toBeInTheDocument()
    expect(screen.getByLabelText('Adresse email')).toHaveValue('')
  })

  it('arrivée ordinaire : aucun message', () => {
    renderLogin()
    expect(screen.queryByText(PASSWORD_RESET_NOTICE)).not.toBeInTheDocument()
    expect(screen.queryByText(EMAIL_CONFIRMED_NOTICE)).not.toBeInTheDocument()
  })
})
