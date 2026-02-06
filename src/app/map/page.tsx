import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addMonths, endOfYear, format, parseISO, startOfYear } from 'date-fns'
import { fr } from 'date-fns/locale'
import { MapPin } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { isE2EMode } from '@/lib/e2e'
import { listConcerts, type Concert, type ConcertStatus } from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'

declare global {
  interface Window {
    google?: GoogleGlobal
  }
}
type GoogleMapInstance = {
  fitBounds: (bounds: unknown) => void
  setZoom: (zoom: number) => void
  setCenter: (center: { lat: number; lng: number }) => void
}

type GoogleMarkerInstance = {
  setMap: (map: GoogleMapInstance | null) => void
  addListener: (eventName: string, handler: () => void) => void
}

type GoogleInfoWindowInstance = {
  setContent: (content: string) => void
  open: (map: GoogleMapInstance, marker: GoogleMarkerInstance) => void
}

type GoogleLatLngBoundsInstance = {
  extend: (position: { lat: number; lng: number }) => void
}

type GoogleMapsApi = {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance
  Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance
  InfoWindow: new () => GoogleInfoWindowInstance
  LatLngBounds: new () => GoogleLatLngBoundsInstance
  SymbolPath: { CIRCLE: unknown }
}

type GoogleGlobal = { maps?: GoogleMapsApi }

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

let googleMapsLoader: Promise<void> | null = null

function loadGoogleMaps(apiKey: string) {
  if (typeof window !== 'undefined' && window.google?.maps) {
    return Promise.resolve()
  }
  if (googleMapsLoader) return googleMapsLoader

  googleMapsLoader = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}`
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Chargement Google Maps impossible'))
    document.head.appendChild(script)
  })

  return googleMapsLoader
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

  const mapRef = useRef<HTMLDivElement | null>(null)
  const mapInstance = useRef<GoogleMapInstance | null>(null)
  const markers = useRef<GoogleMarkerInstance[]>([])
  const infoWindow = useRef<GoogleInfoWindowInstance | null>(null)

  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
  const e2e = isE2EMode()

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

  useEffect(() => {
    if (e2e) return
    if (!apiKey) {
      setMapError('Clé API Google Maps manquante.')
      return
    }

    let cancelled = false
    loadGoogleMaps(apiKey)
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
        setMapError(error.message)
      })

    return () => {
      cancelled = true
    }
  }, [apiKey, e2e])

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
          {mapError ? <p className="text-sm text-destructive">{mapError}</p> : null}

          {e2e ? (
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
              style={{ touchAction: 'pan-x pan-y' }}
            />
          )}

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
