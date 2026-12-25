import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import { AddVersionDialog } from '@/app/decisions/AddVersionDialog'

function renderDialog(currentVotes: number | null) {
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

  it('un seul vote : encart et confirmation au singulier', async () => {
    renderDialog(1)
    expect(screen.getByTestId('version-votes-reset-warning')).toHaveTextContent('Le membre qui a voté devra revoter.')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Publier la version 3' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remettre 1 vote à zéro ?' })
    expect(dialog).toHaveTextContent('Le vote déjà exprimé sera effacé. Chacun devra revoter sur la version 3.')
  })

  it('aucun vote : ni encart ni confirmation', async () => {
    const onSubmit = renderDialog(0)
    expect(screen.queryByTestId('version-votes-reset-warning')).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Publier la version 3' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('nombre de votes inconnu (participation illisible, BAR-940) : encart et confirmation prudents, sans chiffre (BAR-941)', async () => {
    const onSubmit = renderDialog(null)
    const warning = screen.getByTestId('version-votes-reset-warning')
    expect(warning).toHaveTextContent(
      'Publier une nouvelle version remet tous les votes à zéro. Des votes ont peut-être déjà été enregistrés : ceux qui ont voté devront revoter.'
    )
    // On ne sait pas s'il y a des votes : jamais « Les membres qui ont déjà voté », ni un chiffre.
    expect(warning).not.toHaveTextContent(/Les membres|\d/)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Publier la version 3' }))
    expect(onSubmit).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog', { name: 'Remettre les votes à zéro ?' })
    expect(dialog).toHaveTextContent(
      'Des votes ont peut-être déjà été enregistrés : ils seront effacés. Chacun devra revoter sur la version 3.'
    )
    expect(dialog).not.toHaveTextContent(/\d+ votes?|Les votes déjà exprimés/)

    await user.click(screen.getByRole('button', { name: 'Publier et remettre à zéro' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })
})

describe('AddVersionDialog — lot 6 : 3 à 10 options (BAR-879)', () => {
  const option = (label: string, position: number) => ({
    id: `opt-${position}`,
    decision_id: 'dec-1',
    version_id: 'ver-2',
    position,
    label,
    date_at: null,
  })

  function renderLot6(system: 'majority_judgment' | 'ranking' | 'elimination', labels: string[]) {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(
      <AddVersionDialog
        open
        onOpenChange={() => {}}
        templateType="binary"
        versionNumber={2}
        onSubmit={onSubmit}
        isSubmitting={false}
        optionSystem={system}
        currentOptions={labels.map((l, i) => option(l, i + 1))}
      />
    )
    return onSubmit
  }

  it.each(['majority_judgment', 'ranking', 'elimination'] as const)(
    '%s : repart des options en cours, 3 lignes au moins, publication bloquée sous 3 options',
    async (system) => {
      const onSubmit = renderLot6(system, ['Le Ferrailleur', 'La Cave'])
      expect(screen.getByTestId('decision-option-0')).toHaveValue('Le Ferrailleur')
      expect(screen.getByTestId('decision-option-1')).toHaveValue('La Cave')
      expect(screen.getByTestId('decision-option-2')).toHaveValue('')
      expect(screen.queryByRole('button', { name: "Supprimer l'option 1" })).toBeNull()
      expect(screen.getByText('Au moins 3 options.')).toBeInTheDocument()
      const publishButton = screen.getByRole('button', { name: 'Publier la version 2' })
      expect(publishButton).toBeDisabled()

      const user = userEvent.setup()
      await user.type(screen.getByTestId('decision-option-2'), 'Le Petit Bain')
      expect(publishButton).toBeEnabled()
      await user.click(publishButton)
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
      expect(onSubmit.mock.calls[0][0].options).toEqual([{ label: 'Le Ferrailleur' }, { label: 'La Cave' }, { label: 'Le Petit Bain' }])
    }
  )

  it('10 options au plus pour ce système', () => {
    renderLot6('ranking', Array.from({ length: 10 }, (_, i) => `Morceau ${i + 1}`))
    expect(screen.getByTestId('decision-add-option')).toBeDisabled()
    expect(screen.getByText('10 options au plus pour ce système.')).toBeInTheDocument()
  })
})
