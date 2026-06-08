import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import { isE2EMode } from '@/lib/e2e'
import { supabase } from '@/lib/supabase'

export async function notifyConcertCreated(params: {
  concertId: string
}) {
  if (isE2EMode()) {
    return
  }

  const { data, error } = await supabase.functions.invoke('concert-notifications', {
    body: {
      action: 'concert-created',
      concertId: params.concertId,
    },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)
}

export function formatConcertCreatedNotificationDate(dateStart: string) {
  try {
    return format(parseISO(dateStart), "EEE d MMM yyyy 'a' HH:mm", { locale: fr })
  } catch {
    return dateStart
  }
}