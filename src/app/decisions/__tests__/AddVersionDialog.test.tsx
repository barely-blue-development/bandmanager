import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import { AddVersionDialog } from '@/app/decisions/AddVersionDialog'

function renderDialog(currentVotes: number) {
  const onSubmit = vi.fn().mockResolvedValue(undefined)
  render(
    <AddVersionDialog
      open
      onOpenChange={() => {}}
      templateType="binary"
      versionNumber={3}
      onSubmit={onSubmit}
      isSubmitting={false}
      currentVotes={currentVotes}
    />
  )
  return onSubmit
}

describe('AddVersionDialog — votes remis à zéro (BAR-141)', () => {
  it('des votes existent : encart avant les champs et confirmation chiffrée', async () => {
    const onSubmit = renderDialog(4)
    expect(screen.getByTestId('version-votes-reset-warning')).toHaveTextContent(
      'Publier une nouvelle version remet tous les votes à zéro. Les 4 membres qui ont voté devront revoter.'
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Publier la version 3' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(await screen.findByRole('alertdialog', { name: 'Remettre 4 votes à zéro ?' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Publier et remettre à zéro' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })

  it('aucun vote : ni encart ni confirmation', async () => {
    const onSubmit = renderDialog(0)
    expect(screen.queryByTestId('version-votes-reset-warning')).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Publier la version 3' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
