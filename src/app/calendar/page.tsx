import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { fr } from 'date-fns/locale'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { listConcerts, type Concert, type ConcertStatus } from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'

const statusOptions: Array<{ value: ConcertStatus; label: string }> = [
  { value: 'contacted', label: 'Contacté' },
  { value: 'negotiating', label: 'Négociation' },
  { value: 'accepted', label: 'Accepté' },
  { value: 'refused', label: 'Refusé' },
  { value: 'completed', label: 'Terminé' },
  { value: 'cancelled', label: 'Annulé' },
]

function statusLabel(status: ConcertStatus) {
  return statusOptions.find((s) => s.value === status)?.label ?? status
}

function statusVariant(status: ConcertStatus): 'default' | 'secondary' | 'destructive' {
  switch (status) {
    case 'accepted':
      return 'default'
    case 'refused':
    case 'cancelled':
      return 'destructive'
    default:
      return 'secondary'
  }
}

function statusDotClass(status: ConcertStatus) {
  switch (status) {
    case 'accepted':
      return 'bg-emerald-500'
    case 'negotiating':
      return 'bg-blue-500'
    case 'contacted':
      return 'bg-amber-500'
    case 'completed':
      return 'bg-violet-500'
    case 'cancelled':
      return 'bg-gray-400'
    case 'refused':
    default:
      return 'bg-red-500'
  }
}

function formatDate(iso: string) {
  try {
    return format(parseISO(iso), "EEEE d MMMM yyyy '·' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

export default function CalendarPage() {
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [venues, setVenues] = useState<Venue[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()))
  const [selected, setSelected] = useState<Concert | null>(null)
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    const load = async () => {
      try {
        setIsLoading(true)
        const [c, v] = await Promise.all([listConcerts(), listVenues()])
        setConcerts(c)
        setVenues(v)
      } catch (e) {
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        setIsLoading(false)
      }
    }

    void load()
  }, [])

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues])

  const monthStart = startOfMonth(currentMonth)
  const monthEnd = endOfMonth(currentMonth)
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 })
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: calendarStart, end: calendarEnd })

  const concertsByDay = useMemo(() => {
    const map = new Map<string, Concert[]>()
    for (const concert of concerts) {
      try {
        const key = format(parseISO(concert.date_start), 'yyyy-MM-dd')
        const existing = map.get(key) ?? []
        existing.push(concert)
        map.set(key, existing)
      } catch {
        // Ignore invalid dates
      }
    }
    return map
  }, [concerts])

  const goPrev = () => setCurrentMonth((m) => startOfMonth(addMonths(m, -1)))
  const goNext = () => setCurrentMonth((m) => startOfMonth(addMonths(m, 1)))

  const onTouchStart = (event: TouchEvent) => {
    touchStartX.current = event.touches[0]?.clientX ?? null
  }

  const onTouchEnd = (event: TouchEvent) => {
    const startX = touchStartX.current
    touchStartX.current = null
    if (startX == null) return
    const endX = event.changedTouches[0]?.clientX ?? startX
    const delta = endX - startX
    if (Math.abs(delta) < 40) return
    if (delta < 0) {
      goNext()
    } else {
      goPrev()
    }
  }

  const selectedVenue = selected?.venue_id ? venueById.get(selected.venue_id) : null

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Calendrier</h1>
          <p className="text-muted-foreground">Vue mensuelle de vos concerts.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={goPrev} aria-label="Mois précédent" data-testid="calendar-prev">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={goNext} aria-label="Mois suivant" data-testid="calendar-next">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calendar className="h-4 w-4" />
            {format(currentMonth, 'MMMM yyyy', { locale: fr })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Chargement du calendrier…</p>
          ) : (
            <div className="space-y-2" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
              <div className="grid grid-cols-7 text-center text-xs font-medium text-muted-foreground">
                {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((label) => (
                  <div key={label} className="py-2">
                    {label}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-2">
                {days.map((day) => {
                  const key = format(day, 'yyyy-MM-dd')
                  const items = concertsByDay.get(key) ?? []
                  const isCurrentMonth = isSameMonth(day, currentMonth)
                  const isToday = isSameDay(day, new Date())
                  const maxInCell = 2
                  const visible = items.slice(0, maxInCell)
                  const remaining = Math.max(0, items.length - visible.length)

                  return (
                    <div
                      key={key}
                      data-testid="calendar-day"
                      className={`min-h-[72px] rounded-lg border p-1.5 text-xs sm:min-h-[96px] sm:p-2 sm:text-sm ${
                        isCurrentMonth ? 'bg-background' : 'bg-muted/30 text-muted-foreground'
                      } ${isToday ? 'ring-2 ring-primary/70' : ''}`}
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className={isToday ? 'font-semibold text-primary' : ''}>{format(day, 'd')}</span>
                        {items.length > 0 ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
                            {items.length}
                          </span>
                        ) : null}
                      </div>

                      <div className="space-y-1">
                        {visible.map((concert) => {
                          const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
                          return (
                            <button
                              key={concert.id}
                              type="button"
                              className="flex w-full items-center gap-1 rounded-md bg-muted/60 px-1.5 py-1 text-left text-[10px] hover:bg-muted sm:gap-2 sm:px-2 sm:text-[11px]"
                              onClick={() => setSelected(concert)}
                              data-testid="calendar-event"
                            >
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(concert.status as ConcertStatus)}`}
                                aria-hidden
                              />
                              <span className="min-w-0 flex-1 truncate">{venue?.name ?? 'Lieu à définir'}</span>
                              <Badge
                                variant={statusVariant(concert.status as ConcertStatus)}
                                className="hidden text-[9px] sm:inline-flex"
                              >
                                {statusLabel(concert.status as ConcertStatus)}
                              </Badge>
                            </button>
                          )
                        })}

                        {remaining > 0 ? (
                          <button
                            type="button"
                            className="w-full rounded-md border bg-background px-2 py-1 text-left text-[10px] text-muted-foreground hover:bg-muted/40"
                            onClick={() => {
                              // Open the first remaining item to keep interactions simple on mobile.
                              const first = items[visible.length]
                              if (first) setSelected(first)
                            }}
                            aria-label={`Voir ${remaining} autre(s) concert(s)`}
                            data-testid="calendar-more"
                          >
                            +{remaining} autre{remaining > 1 ? 's' : ''}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selectedVenue?.name ?? 'Concert'}</DialogTitle>
            <DialogDescription>{selected ? formatDate(selected.date_start) : ''}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(selected.status as ConcertStatus)}>{
                  statusLabel(selected.status as ConcertStatus)
                }</Badge>
                {selectedVenue?.city ? <span className="text-sm text-muted-foreground">{selectedVenue.city}</span> : null}
              </div>
              {selected.notes ? <p className="text-sm text-muted-foreground">{selected.notes}</p> : null}
              <div>
                <Button asChild className="w-full" data-testid="calendar-event-link">
                  <Link to={`/concerts/${selected.id}`}>Voir le concert</Link>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
