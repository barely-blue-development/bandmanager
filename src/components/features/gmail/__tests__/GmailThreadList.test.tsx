// BAR-1191 : page E-mails sans boîte Gmail connectée (réponse 409) : « Aucune boîte Gmail n’est
// connectée pour ce groupe. », un état normal du groupe, au lieu de l'erreur brute.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const gmail = vi.hoisted(() => ({ listThreads: vi.fn(), getThreadsStatus: vi.fn() }))

vi.mock('@/lib/gmail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gmail')>()),
  listThreads: gmail.listThreads,
  getThreadsStatus: gmail.getThreadsStatus,
}))

import { GMAIL_NOT_CONNECTED_MESSAGE, GMAIL_THREADS_LOAD_FAILED_MESSAGE, GmailNotConnectedError } from '@/lib/gmail'
import { GmailThreadList } from '../GmailThreadList'

const THREAD = {
  id: 't1',
  snippet: 'Bonjour, pour la date du 14 février…',
  lastMessageDate: new Date('2026-12-30T10:00:00Z'),
  messageCount: 1,
  subject: 'Date du 14 février',
  from: 'Salle Pleyel',
  fromEmail: 'salle@example.com',
}

beforeEach(() => {
  vi.clearAllMocks()
  gmail.getThreadsStatus.mockResolvedValue({})
})

describe('GmailThreadList', () => {
  it('pas de boîte Gmail connectée : le message, sans erreur ni « Réessayer »', async () => {
    gmail.listThreads.mockRejectedValue(new GmailNotConnectedError())
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<GmailThreadList onSelectThread={vi.fn()} />)

    const state = await screen.findByTestId('gmail-not-connected')
    expect(state).toHaveTextContent(GMAIL_NOT_CONNECTED_MESSAGE)
    expect(state).not.toHaveClass('text-destructive')
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    expect(screen.queryByText(/non-2xx|Gmail not connected/)).not.toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('autre échec : un message en français et « Réessayer », qui recharge la liste', async () => {
    const user = userEvent.setup()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    gmail.listThreads.mockRejectedValueOnce(new Error('Edge Function returned a non-2xx status code'))
    gmail.listThreads.mockResolvedValueOnce({ threads: [THREAD] })

    render(<GmailThreadList onSelectThread={vi.fn()} />)

    expect(await screen.findByText(GMAIL_THREADS_LOAD_FAILED_MESSAGE)).toBeInTheDocument()
    expect(screen.queryByText(/non-2xx/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByText('Date du 14 février')).toBeInTheDocument()
    expect(gmail.listThreads).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })
})
