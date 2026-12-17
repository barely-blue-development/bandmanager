// BAR-406 : l'échéance de validation s'affiche en toutes lettres, à l'heure de Paris,
// jamais au format technique du champ (« 2099-06-19 à 18:00 »).
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { emptyPublicationContent, type PublicationContentDraft } from '@/lib/publications'

vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: () => <div data-testid="drive-thumbnail" />,
}))

import { DateStep } from '../DateStep'

function renderStep(patch: Partial<PublicationContentDraft> = {}) {
  const onChange = vi.fn()
  const content = { ...emptyPublicationContent('Post du concert'), date: '2099-06-20', time: '18:00', ...patch }
  render(<DateStep content={content} onChange={onChange} />)
  return onChange
}

describe('DateStep — échéance de validation (BAR-406)', () => {
  it('proposée : une seule phrase lisible, sans format technique', () => {
    renderStep()
    expect(screen.getByTestId('publication-deadline-suggestion')).toHaveTextContent(
      'Le groupe a jusqu’au vendredi 19 juin à 18h00 pour valider.'
    )
    expect(document.body).not.toHaveTextContent('2099-06-19')
    expect(screen.queryByTestId('publication-deadline-proposed')).not.toBeInTheDocument()
    expect(screen.queryByTestId('publication-deadline-reset')).not.toBeInTheDocument()
  })

  it('modifiée : la phrase suit l’échéance choisie, la proposée reste lisible', () => {
    renderStep({ deadline: '2099-06-18T20:00' })
    expect(screen.getByTestId('publication-deadline-suggestion')).toHaveTextContent(
      'Le groupe a jusqu’au jeudi 18 juin à 20h00 pour valider.'
    )
    expect(screen.getByTestId('publication-deadline-proposed')).toHaveTextContent(
      'Proposée : vendredi 19 juin à 18h00'
    )
    expect(document.body).not.toHaveTextContent(/\d{4}-\d{2}-\d{2}/)
  })

  it('« Rétablir » revient à l’échéance proposée ; champ en pleine largeur', () => {
    const onChange = renderStep({ deadline: '2099-06-18T20:00' })
    const input = screen.getByTestId('decision-new-deadline')
    expect(input).toHaveClass('w-full', 'min-w-0')
    // Le bouton n'est plus sur la ligne du champ : il ne peut plus être poussé hors du cadre.
    expect(screen.getByTestId('publication-deadline-reset').parentElement).not.toContainElement(input)
    fireEvent.click(screen.getByRole('button', { name: 'Rétablir l’échéance proposée' }))
    expect(onChange).toHaveBeenCalledWith({ deadline: '' })
  })

  it('sans date de publication : rien à rétablir, l’échéance saisie reste affichée (BAR-432)', () => {
    renderStep({ date: '', deadline: '2099-06-18T20:00' })
    expect(screen.getByTestId('publication-deadline-suggestion')).toHaveTextContent(
      'Le groupe a jusqu’au jeudi 18 juin à 20h00 pour valider.'
    )
    // « Rétablir » seul ne faisait que vider le champ : aucune échéance n'est proposée.
    expect(screen.queryByTestId('publication-deadline-proposed')).not.toBeInTheDocument()
    expect(screen.queryByTestId('publication-deadline-reset')).not.toBeInTheDocument()
    expect(screen.getByTestId('decision-new-deadline')).toHaveValue('2099-06-18T20:00')
  })

  it('heure d’hiver : la veille à 18h00 heure de Paris', () => {
    renderStep({ date: '2099-12-20', time: '10:00' })
    expect(screen.getByTestId('publication-deadline-suggestion')).toHaveTextContent(
      'Le groupe a jusqu’au samedi 19 déc. à 18h00 pour valider.'
    )
  })
})
