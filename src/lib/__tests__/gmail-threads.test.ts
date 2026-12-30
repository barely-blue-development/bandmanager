// BAR-1173 : un fil Gmail est unique dans son groupe (contrainte (band_id, thread_id), BAR-1168).
import { describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const upsert = vi.fn().mockResolvedValue({ error: null })
  const from = vi.fn(() => ({ upsert }))
  return { upsert, from }
})
vi.mock('../supabase', () => ({ supabase: { from: db.from } }))

import { syncGmailThreadToDb, type ThreadSummary } from '../gmail'

describe('syncGmailThreadToDb', () => {
  it('upsert sur (band_id, thread_id), band_id laissé au défaut de la base (groupe du compte)', async () => {
    const thread: ThreadSummary = {
      id: '18c2f0a1b2c3d4e5',
      snippet: 'Bonjour',
      lastMessageDate: new Date('2026-12-30T10:00:00Z'),
      messageCount: 2,
      subject: 'Date du 14 février',
      from: 'Salle <salle@example.com>',
      fromEmail: 'salle@example.com',
    }

    await syncGmailThreadToDb(thread, true)

    expect(db.from).toHaveBeenCalledWith('gmail_threads')
    const [payload, options] = db.upsert.mock.calls[0]
    expect(options).toEqual({ onConflict: 'band_id,thread_id' })
    expect(payload).toMatchObject({ thread_id: thread.id, is_processed: true })
    expect(payload).not.toHaveProperty('band_id')
  })
})
