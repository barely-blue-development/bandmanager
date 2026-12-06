import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const invoke = vi.fn()
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }))

import { GmailCallback } from '../SettingsGmail'
import { saveExpectedGmailOAuthState } from '@/lib/gmail-oauth-state'

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/settings/gmail-callback" element={<GmailCallback />} />
        <Route path="/settings" element={<p>settings</p>} />
      </Routes>
    </MemoryRouter>
  )
}

describe('GmailCallback (BAR-19)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    invoke.mockReset()
  })

  it('n’échange pas un code reçu sans state', async () => {
    saveExpectedGmailOAuthState('attendu.sig')
    renderAt('/settings/gmail-callback?code=CODE_TIERS')
    expect(await screen.findByText(/invalide ou expirée/)).toBeInTheDocument()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('n’échange pas un code dont le state ne correspond pas (lien forgé)', async () => {
    saveExpectedGmailOAuthState('attendu.sig')
    renderAt('/settings/gmail-callback?code=CODE_TIERS&state=forge.sig')
    expect(await screen.findByText(/invalide ou expirée/)).toBeInTheDocument()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('n’échange rien si la connexion n’a pas été initiée dans cet onglet', async () => {
    renderAt('/settings/gmail-callback?code=CODE&state=attendu.sig')
    expect(await screen.findByText(/invalide ou expirée/)).toBeInTheDocument()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('échange le code avec le state quand il correspond', async () => {
    invoke.mockResolvedValue({ data: { success: true }, error: null })
    saveExpectedGmailOAuthState('attendu.sig')
    renderAt('/settings/gmail-callback?code=CODE&state=attendu.sig')
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    expect(invoke).toHaveBeenCalledWith('gmail-auth', {
      body: expect.objectContaining({ action: 'exchange', code: 'CODE', state: 'attendu.sig' }),
    })
    expect(await screen.findByText(/Connexion réussie/)).toBeInTheDocument()
  })
})
