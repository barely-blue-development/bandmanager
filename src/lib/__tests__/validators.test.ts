import { describe, expect, it } from 'vitest'
import { contactSchema, venueSchema } from '@/lib/validators'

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
})
