// BAR-849 : Paramètres > Notifications d'un membre désactivé puis réactivé (purge BAR-847), qui
// s'est réabonné sur son téléphone. L'écran dit l'état de CET appareil, pas celui du membre.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installFakeWebPush, uninstallFakeWebPush } from '@/test/fake-web-push'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: mocks.invoke } } }))

import { SettingsNotificationsPage } from '../SettingsNotificationsPage'

const TELEPHONE = 'https://push.test/telephone'
const ORDINATEUR = 'https://push.test/ordinateur'

beforeEach(() => {
  mocks.invoke.mockReset()
})

afterEach(() => {
  uninstallFakeWebPush()
})

describe('SettingsNotificationsPage : état de cet appareil (BAR-849)', () => {
  it('ordinateur dont la ligne a été purgée : « Notifications désactivées », puis « Activer » le réinscrit', async () => {
    const push = installFakeWebPush({ localEndpoint: ORDINATEUR, rows: [TELEPHONE] })
    mocks.invoke.mockImplementation(push.invoke)
    const user = userEvent.setup()

    render(<SettingsNotificationsPage />)

    expect(await screen.findByText('Notifications désactivées')).toBeInTheDocument()
    expect(screen.queryByText('Notifications activées')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Activer les notifications push' }))

    expect(await screen.findByText('Notifications activées')).toBeInTheDocument()
    expect(screen.getByText('Vous recevrez les rappels de checklist sur cet appareil.')).toBeInTheDocument()
    expect([...push.state.rows].sort()).toEqual([ORDINATEUR, TELEPHONE])
  })

  it('téléphone réabonné : « Notifications activées », et « Désactiver » ne retire que sa ligne', async () => {
    const push = installFakeWebPush({ localEndpoint: TELEPHONE, rows: [TELEPHONE, ORDINATEUR] })
    mocks.invoke.mockImplementation(push.invoke)
    const user = userEvent.setup()

    render(<SettingsNotificationsPage />)

    expect(await screen.findByText('Notifications activées')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Désactiver' }))

    expect(await screen.findByText('Notifications désactivées')).toBeInTheDocument()
    expect([...push.state.rows]).toEqual([ORDINATEUR])
  })
})
