import { describe, expect, it } from 'vitest'
import { contactSchema, equipmentSchema, venueSchema } from '@/lib/validators'

describe('validators', () => {
  it('rejects venue with empty name', () => {
    const result = venueSchema.safeParse({ name: '', type: 'salle' })
    expect(result.success).toBe(false)
  })

  it('accepts venue with minimal fields', () => {
    const result = venueSchema.safeParse({ name: 'Test', type: 'bar' })
    expect(result.success).toBe(true)
  })

  it('rejects contact with empty last name', () => {
    const result = contactSchema.safeParse({ last_name: '' })
    expect(result.success).toBe(false)
  })

  it('accepts contact with last name only', () => {
    const result = contactSchema.safeParse({ last_name: 'Durand' })
    expect(result.success).toBe(true)
  })

  it('accepts minimal personal equipment', () => {
    const result = equipmentSchema.safeParse({
      name: 'Guitare',
      category: 'instrument',
      owner_type: 'personal',
      owner_id: 'user@example.com',
    })
    expect(result.success).toBe(true)
  })

  it('rejects personal equipment without owner', () => {
    const result = equipmentSchema.safeParse({
      name: 'Guitare',
      category: 'instrument',
      owner_type: 'personal',
      owner_id: '',
    })
    expect(result.success).toBe(false)
  })

  it('rejects shared equipment with owner set', () => {
    const result = equipmentSchema.safeParse({
      name: 'DI',
      category: 'technique',
      owner_type: 'shared',
      owner_id: 'user@example.com',
    })
    expect(result.success).toBe(false)
  })
})
