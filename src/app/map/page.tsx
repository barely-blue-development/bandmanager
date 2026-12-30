import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addMonths, endOfYear, format, parseISO, startOfYear } from 'date-fns'
import { fr } from 'date-fns/locale'
import { MapPin } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { isE2EMode } from '@/lib/e2e'
import { listConcerts, type Concert, type ConcertStatus } from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'
import { loadGoogleMaps } from '@/lib/google-maps-loader'
import { MAP_PROVIDER_NOTICE, readMapAutoload, storeMapAutoload } from '@/lib/map-autoload'

const statusOptions: Array<{ value: 'all' | ConcertStatus; label: string }> = [
  { value: 'all', label: 'Tous' },
  { value: 'contacted', label: 'Contacté' },
  { value: 'negotiating', label: 'Négociation' },
  { value: 'accepted', label: 'Accepté' },
  { value: 'refused', label: 'Refusé' },
  { value: 'completed', label: 'Terminé' },
  { value: 'cancelled', label: 'Annulé' },
]

const periodOptions = [
  { value: 'next_3_months', label: 'Prochains 3 mois' },
  { value: 'year', label: 'Cette année' },
  { value: 'all', label: 'Tout' },
] as const

type PeriodFilter = (typeof periodOptions)[number]['value']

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

function markerColor(status: ConcertStatus) {
  switch (status) {
    case 'accepted':
      return '#16a34a'
    case 'negotiating':
      return '#2563eb'
    case 'contacted':
      return '#eab308'
    case 'refused':
      return '#dc2626'
    case 'cancelled':
      return '#6b7280'
    case 'completed':
      return '#7c3aed'
    default:
      return '#dc2626'
  }
}

export default function MapPage() {
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [venues, setVenues] = useState<Venue[]>([])
  const [statusFilter, setStatusFilter] = useState<'all' | ConcertStatus>('all')
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('next_3_months')
  const [isLoading, setIsLoading] = useState(true)
  const [mapReady, setMapReady] = useState(false)
  const [mapError, setMapError] = useState<string | null>(null)
  const [selectedE2E, setSelectedE2E] = useState<Concert | null>(null)
  // BAR-1247 : Google n'est appelé qu'après « Afficher la carte », ou d'emblée si le membre l'a
  // choisi sur cet appareil (« Toujours afficher la carte sur cet appareil »).
  const [autoload, setAutoload] = useState(readMapAutoload)
  const [mapRequested, setMapRequested] = useState(autoload)
  const [rememberChoice, setRememberChoice] = useState(false)

  const mapRef = useRef<HTMLDivElement | null>(null)
  const mapInstance = useRef<google.maps.Map | null>(null)
  const markers = useRef<google.maps.Marker[]>([])
  const infoWindow = useRef<google.maps.InfoWindow | null>(null)

  const e2e = isE2EMode()

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        if (!cancelled) setIsLoading(true)
        const [c, v] = await Promise.all([listConcerts(), listVenues()])
        if (cancelled) return
        setConcerts(c)
        setVenues(v)
      } catch (e) {
        if (cancelled) return
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setSelectedE2E(null)
  }, [periodFilter, statusFilter])

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues])

  const filteredConcerts = useMemo(() => {
    const now = new Date()
    return concerts
      .filter((concert) => (statusFilter === 'all' ? true : concert.status === statusFilter))
      .filter((concert) => {
        if (periodFilter === 'all') return true
        try {
          const date = parseISO(concert.date_start)
          if (periodFilter === 'next_3_months') {
            return date >= now && date <= addMonths(now, 3)
          }
          if (periodFilter === 'year') {
            return date >= startOfYear(now) && date <= endOfYear(now)
          }
          return true
        } catch {
          return true
        }
      })
  }, [concerts, periodFilter, statusFilter])

  const concertsWithCoords = useMemo(() => {
    return filteredConcerts.filter((concert) => {
      const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
      return venue?.lat != null && venue?.lng != null
    })
  }, [filteredConcerts, venueById])

  const concertsWithoutCoords = useMemo(() => {
    return filteredConcerts.filter((concert) => {
      const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
      return !venue || venue.lat == null || venue.lng == null
    })
  }, [filteredConcerts, venueById])

  const showMap = () => {
    if (rememberChoice) {
      storeMapAutoload(true)
      setAutoload(true)
    }
    setMapError(null)
    setMapRequested(true)
  }

  // La carte déjà affichée reste à l'écran ; c'est la prochaine ouverture qui attendra le geste.
  const stopAutoload = () => {
    storeMapAutoload(false)
    setAutoload(false)
    setRememberChoice(false)
    toast({ title: 'La carte ne se chargera plus automatiquement' })
  }

  useEffect(() => {
    if (e2e || !mapRequested) return

    let cancelled = false
    loadGoogleMaps()
      .then(() => {
        if (cancelled) return
        if (!mapInstance.current && mapRef.current) {
          const maps = window.google?.maps
          if (!maps) throw new Error('Google Maps indisponible')
          mapInstance.current = new maps.Map(mapRef.current, {
            center: { lat: 48.8566, lng: 2.3522 },
            zoom: 5,
            gestureHandling: 'greedy',
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
          })
          infoWindow.current = new maps.InfoWindow()
        }
        setMapReady(true)
      })
      .catch((error: Error) => {
        if (cancelled) return
        // Retour à l'encart, qui affiche l'erreur et permet de réessayer.
        setMapError(error.message)
        setMapRequested(false)
      })

    return () => {
      cancelled = true
    }
  }, [e2e, mapRequested])

  useEffect(() => {
    if (e2e || !mapReady || !mapInstance.current) return

    const maps = window.google?.maps
    if (!maps) return

    markers.current.forEach((marker) => marker.setMap(null))
    markers.current = []

    const bounds = new maps.LatLngBounds()

    concertsWithCoords.forEach((concert) => {
      const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
      if (!venue || venue.lat == null || venue.lng == null) return
      const position = { lat: Number(venue.lat), lng: Number(venue.lng) }
      const marker = new maps.Marker({
        position,
        map: mapInstance.current,
        title: venue.name,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          fillColor: markerColor(concert.status as ConcertStatus),
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 1,
          scale: 8,
        },
      })

      const info = `
        <div style="min-width: 180px; font-family: system-ui;">
          <strong>${venue.name}</strong><br />
          <span>${format(parseISO(concert.date_start), "EEE d MMM yyyy · HH:mm", { locale: fr })}</span><br />
          <span>${statusLabel(concert.status as ConcertStatus)}</span><br />
          <a href="/concerts/${concert.id}" style="color: #2563eb; text-decoration: underline;">Voir le concert</a>
        </div>
      `

      marker.addListener('click', () => {
        infoWindow.current?.setContent(info)
        if (mapInstance.current) infoWindow.current?.open(mapInstance.current, marker)
      })

      markers.current.push(marker)
      bounds.extend(position)
    })

    if (concertsWithCoords.length > 0) {
      mapInstance.current.fitBounds(bounds)
      if (concertsWithCoords.length === 1) {
        mapInstance.current.setZoom(12)
      }
    } else {
      mapInstance.current.setCenter({ lat: 48.8566, lng: 2.3522 })
      mapInstance.current.setZoom(5)
    }
  }, [concertsWithCoords, e2e, mapReady, venueById])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Carte</h1>
          <p className="text-muted-foreground">Localisez vos concerts et planifiez vos déplacements.</p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <MapPin className="h-4 w-4" />
            Carte interactive
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <span className="text-sm font-medium">Statut</span>
              <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as 'all' | ConcertStatus)}>
                <SelectTrigger data-testid="map-filter-status">
                  <SelectValue placeholder="Statut" />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-medium">Période</span>
              <Select value={periodFilter} onValueChange={(value) => setPeriodFilter(value as PeriodFilter)}>
                <SelectTrigger data-testid="map-filter-period">
                  <SelectValue placeholder="Période" />
                </SelectTrigger>
                <SelectContent>
                  {periodOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isLoading ? <p className="text-sm text-muted-foreground">Chargement des concerts…</p> : null}

          {!mapRequested ? (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-4" data-testid="map-consent">
              <p className="text-sm text-muted-foreground">{MAP_PROVIDER_NOTICE}</p>
              {mapError ? (
                <p className="text-sm text-destructive" role="alert">
                  {mapError}
                </p>
              ) : null}
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:[color-scheme:dark]"
                  checked={rememberChoice}
                  onChange={(event) => setRememberChoice(event.target.checked)}
                  data-testid="map-autoload-option"
                />
                Toujours afficher la carte sur cet appareil
              </label>
              <Button type="button" className="w-full sm:w-auto" onClick={showMap} data-testid="map-show">
                <MapPin className="h-4 w-4" />
                Afficher la carte
              </Button>
            </div>
          ) : e2e ? (
            <div className="space-y-3" data-testid="map-placeholder">
              {concertsWithCoords.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun concert géolocalisé pour l’instant.</p>
              ) : (
                concertsWithCoords.map((concert) => {
                  const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
                  return (
                    <button
                      key={concert.id}
                      type="button"
                      className="flex w-full items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-left"
                      onClick={() => setSelectedE2E(concert)}
                      data-testid="map-marker"
                    >
                      <span className="truncate">{venue?.name ?? 'Lieu à définir'}</span>
                      <Badge variant={statusVariant(concert.status as ConcertStatus)}>
                        {statusLabel(concert.status as ConcertStatus)}
                      </Badge>
                    </button>
                  )
                })
              )}
              {selectedE2E ? (
                <div className="rounded-md border bg-background p-3" data-testid="map-info">
                  <div className="font-semibold">
                    {selectedE2E.venue_id ? venueById.get(selectedE2E.venue_id)?.name : 'Lieu à définir'}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {format(parseISO(selectedE2E.date_start), "EEE d MMM yyyy · HH:mm", { locale: fr })}
                  </div>
                  <div className="mt-2">
                    <Link className="text-sm text-primary underline" to={`/concerts/${selectedE2E.id}`}>
                      Voir le concert
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div
              ref={mapRef}
              className="h-[420px] w-full rounded-lg border"
              data-testid="map-canvas"
              style={{ touchAction: 'none' }}
            />
          )}

          {mapRequested && autoload ? (
            <Button
              type="button"
              variant="link"
              className="h-auto min-h-11 px-0"
              onClick={stopAutoload}
              data-testid="map-autoload-stop"
            >
              Ne plus charger la carte automatiquement
            </Button>
          ) : null}

          {concertsWithoutCoords.length > 0 ? (
            <div className="rounded-md border bg-muted/30 p-3" data-testid="map-missing-venues">
              <p className="text-sm font-medium">Concerts sans coordonnées</p>
              <p className="text-xs text-muted-foreground">
                Ajoutez une adresse complète dans la fiche du lieu pour les géocoder automatiquement.
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {concertsWithoutCoords.map((concert) => {
                  const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
                  return (
                    <li key={concert.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{venue?.name ?? 'Lieu à définir'}</span>
                      <Link className="text-xs text-primary underline" to={`/concerts/${concert.id}`}>
                        Ouvrir
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
