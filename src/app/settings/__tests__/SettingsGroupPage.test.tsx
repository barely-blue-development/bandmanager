// BAR-1173 : page Paramètres > Groupe. Le nom vient du groupe du compte (`bands.name`) et ne se
// modifie pas ici pendant la bêta ; sans groupe lisible, le nom saisi sur l'appareil, comme avant.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const auth = vi.hoisted(() => ({ band: null as { id: string; slug: string; name: string } | null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-toast', () => ({ toast }))

import { SettingsGroupPage } from '../SettingsGroupPage'

describe('SettingsGroupPage — nom du groupe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    auth.band = null
  })

  it('groupe du compte : nom affiché en lecture seule, expliqué', () => {
    localStorage.setItem('band_name', 'Ancien nom saisi ici')
    auth.band = { id: 'b2', slug: 'demo', name: 'Démo' }
    render(<SettingsGroupPage />)

    const name = screen.getByLabelText('Nom du groupe')
    expect(name).toHaveValue('Démo')
    expect(name).toHaveAttribute('readonly')
    expect(name).toHaveAccessibleDescription(
      'C’est le groupe de votre compte. Son nom ne se modifie pas depuis l’application pendant la bêta.'
    )
    // La carte ne promet plus que le nom se définit ici.
    expect(screen.getByText("Les membres définis ici seront utilisés dans toute l'application.")).toBeInTheDocument()
    expect(screen.queryByText(/Le nom et les membres définis ici/)).not.toBeInTheDocument()
  })

  it('enregistrer range les membres sous le groupe du compte, sans toucher au nom de l’appareil', () => {
    auth.band = { id: 'b2', slug: 'demo', name: 'Démo' }
    render(<SettingsGroupPage />)

    fireEvent.change(screen.getByLabelText('Membres du groupe'), { target: { value: 'Léo\nNina' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

    expect(JSON.parse(localStorage.getItem('band_members:b2') ?? '[]')).toEqual(['Léo', 'Nina'])
    expect(localStorage.getItem('band_members')).toBeNull()
    expect(localStorage.getItem('band_name')).toBeNull()
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'La liste des membres a été mise à jour avec succès.' })
    )
  })

  it('G20 — un compte Démo ne voit pas les membres saisis pour Barely Blue dans ce navigateur', () => {
    localStorage.setItem('band_members', JSON.stringify(['Alice', 'Bob']))
    localStorage.setItem('band_members:b1', JSON.stringify(['Alice', 'Bob', 'Chloé']))
    auth.band = { id: 'b2', slug: 'demo', name: 'Démo' }
    render(<SettingsGroupPage />)

    expect(screen.getByLabelText('Membres du groupe')).toHaveValue('')
  })

  it('Barely Blue retrouve la liste saisie avant le multi-groupe', () => {
    localStorage.setItem('band_members', JSON.stringify(['Alice', 'Bob']))
    auth.band = { id: 'b1', slug: 'barely-blue', name: 'Barely Blue' }
    render(<SettingsGroupPage />)

    expect(screen.getByLabelText('Membres du groupe')).toHaveValue('Alice\nBob')
  })

  it('sans groupe lisible : le nom saisi sur l’appareil reste modifiable, comme avant', () => {
    localStorage.setItem('band_name', 'Les Barely Blue')
    render(<SettingsGroupPage />)

    const name = screen.getByLabelText('Nom du groupe')
    expect(name).toHaveValue('Les Barely Blue')
    expect(name).not.toHaveAttribute('readonly')
    expect(
      screen.getByText("Le nom et les membres définis ici seront utilisés dans toute l'application.")
    ).toBeInTheDocument()
    fireEvent.change(name, { target: { value: 'Barely Blue' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(localStorage.getItem('band_name')).toBe('Barely Blue')
  })
})
