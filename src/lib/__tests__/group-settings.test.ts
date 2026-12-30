// BAR-1173 — profil du groupe saisi sur l'appareil (page Groupe), rangé par groupe (G20).
import { beforeEach, describe, expect, it } from 'vitest'
import { bandMembersKey, getBandMemberNames, getGroupProfile, saveGroupProfile } from '../group-settings'

const barelyBlue = { id: 'b1', slug: 'barely-blue' }
const demo = { id: 'b2', slug: 'demo' }

describe('group-settings — membres rangés par groupe', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('clé par groupe ; l’ancienne clé sans groupe lisible', () => {
    expect(bandMembersKey(demo)).toBe('band_members:b2')
    expect(bandMembersKey(null)).toBe('band_members')
    expect(bandMembersKey()).toBe('band_members')
  })

  it('chaque groupe ne lit que sa liste', () => {
    saveGroupProfile({ bandName: 'ignoré', members: ['Alice', 'Bob'] }, barelyBlue)
    saveGroupProfile({ bandName: 'ignoré', members: ['Léo'] }, demo)

    expect(getBandMemberNames(barelyBlue)).toEqual(['Alice', 'Bob'])
    expect(getBandMemberNames(demo)).toEqual(['Léo'])
  })

  it('la liste d’avant le multi-groupe revient à Barely Blue, et à lui seul', () => {
    localStorage.setItem('band_members', JSON.stringify(['Alice', 'Bob']))

    expect(getBandMemberNames(barelyBlue)).toEqual(['Alice', 'Bob'])
    expect(getBandMemberNames(demo)).toEqual([])
    expect(getBandMemberNames(null)).toEqual(['Alice', 'Bob'])
  })

  it('la liste propre à Barely Blue l’emporte sur l’ancienne', () => {
    localStorage.setItem('band_members', JSON.stringify(['Alice']))
    saveGroupProfile({ bandName: '', members: ['Alice', 'Chloé'] }, barelyBlue)

    expect(getBandMemberNames(barelyBlue)).toEqual(['Alice', 'Chloé'])
  })

  it('avec un groupe, le nom de l’appareil n’est pas réécrit ; sans groupe, comme avant', () => {
    saveGroupProfile({ bandName: 'Démo', members: [] }, demo)
    expect(localStorage.getItem('band_name')).toBeNull()

    saveGroupProfile({ bandName: '  Les Barely Blue ', members: ['Alice', 'Alice', ' '] }, null)
    expect(getGroupProfile(null)).toEqual({ bandName: 'Les Barely Blue', members: ['Alice'] })
  })
})
