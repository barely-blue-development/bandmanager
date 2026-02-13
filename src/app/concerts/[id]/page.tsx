import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { ArrowLeft, Camera, ChevronDown, ChevronUp, List, MapPin, Pencil, Plus, Receipt, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import type { Contact } from '@/lib/contacts'
import { listContacts } from '@/lib/contacts'
import { geocodeAddress } from '@/lib/google-maps'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import {
  computePreparationStatus,
  getConcertPreparation,
  listConcertEquipment,
  type ConcertPreparation,
  type ConcertPreparationStatus,
} from '@/lib/concert-preparation'
import {
  addLineupItem,
  buildConcertTimeline,
  createCaptationWithExpense,
  createExpense,
  deleteCaptation,
  deleteConcert,
  deleteExpense,
  deleteLineupItem,
  formatMoney,
  getConcert,
  getConcertBalance,
  getConcertTotalExpenses,
  getParking,
  listCaptations,
  listExpenses,
  listLineup,
  moveLineupItem,
  updateCaptationWithExpense,
  updateConcert,
  updateExpense,
  updateLineupItem,
  upsertParkingWithExpense,
  type CaptationType,
  type Concert,
  type ConcertCaptation,
  type ConcertExpense,
  type ConcertLineup,
  type ConcertStatus,
} from '@/lib/concerts'
import type { ConcertExpenseFormValues } from '@/lib/validators'
import { listVenues, type Venue } from '@/lib/venues'
import { ConcertFormDialog, type ConcertDraft } from '../ConcertFormDialog'
import { ExpenseFormDialog } from '../ExpenseFormDialog'
import { ParkingFormDialog, type ParkingDraft } from '../ParkingFormDialog'
import { CaptationFormDialog, type CaptationDraft } from '../CaptationFormDialog'
import { LineupItemFormDialog, type LineupDraft } from '../LineupItemFormDialog'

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

function formatDateTime(iso: string) {
  try {
    return format(parseISO(iso), "EEE d MMM yyyy '·' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

const preparationLabels: Record<ConcertPreparationStatus, string> = {
  not_started: 'Préparation non démarrée',
  in_progress: 'Préparation en cours',
  completed: 'Préparation complète',
  overdue: 'Préparation en retard',
}

function preparationBadge(status: ConcertPreparationStatus) {
  switch (status) {
    case 'completed':
      return { variant: 'default' as const, className: 'bg-emerald-600 text-white' }
    case 'overdue':
      return { variant: 'destructive' as const, className: '' }
    case 'in_progress':
      return { variant: 'default' as const, className: 'bg-amber-500 text-white' }
    default:
      return { variant: 'secondary' as const, className: '' }
  }
}

function contactLabel(c: Contact) {
  return [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'
}

export default function ConcertDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [isLoading, setIsLoading] = useState(true)
  const [concert, setConcert] = useState<Concert | null>(null)
  const [venues, setVenues] = useState<Venue[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const [expenses, setExpenses] = useState<ConcertExpense[]>([])
  const [parking, setParking] = useState<Awaited<ReturnType<typeof getParking>>>(null)
  const [captations, setCaptations] = useState<ConcertCaptation[]>([])
  const [lineup, setLineup] = useState<ConcertLineup[]>([])
  const [preparation, setPreparation] = useState<ConcertPreparation | null>(null)
  const [preparationEquipment, setPreparationEquipment] = useState([] as Awaited<ReturnType<typeof listConcertEquipment>>)

  const [isEditingConcert, setIsEditingConcert] = useState(false)

  const [isExpenseOpen, setIsExpenseOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<ConcertExpense | null>(null)
  const [isSavingExpense, setIsSavingExpense] = useState(false)

  const [isParkingOpen, setIsParkingOpen] = useState(false)
  const [isSavingParking, setIsSavingParking] = useState(false)

  const [isCaptationOpen, setIsCaptationOpen] = useState(false)
  const [editingCaptation, setEditingCaptation] = useState<ConcertCaptation | null>(null)
  const [isSavingCaptation, setIsSavingCaptation] = useState(false)

  const [isLineupOpen, setIsLineupOpen] = useState(false)
  const [editingLineup, setEditingLineup] = useState<ConcertLineup | null>(null)
  const [isSavingLineup, setIsSavingLineup] = useState(false)

  const load = async () => {
    if (!id) return
    try {
      setIsLoading(true)
      const [c, v, ct, u, e, p, cap, l, prep, prepEquipment] = await Promise.all([
        getConcert(id),
        listVenues(),
        listContacts(),
        listAppUsers(),
        listExpenses(id),
        getParking(id),
        listCaptations(id),
        listLineup(id),
        getConcertPreparation(id),
        listConcertEquipment(id),
      ])
      setConcert(c)
      setVenues(v)
      setContacts(ct)
      setUsers(u)
      setExpenses(e)
      setParking(p)
      setCaptations(cap)
      setLineup(l)
      setPreparation(prep)
      setPreparationEquipment(prepEquipment)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues])
  const contactById = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])

  const venue = useMemo(() => (concert?.venue_id ? venueById.get(concert.venue_id) ?? null : null), [concert?.venue_id, venueById])
  const contact = useMemo(() => (concert?.contact_id ? contactById.get(concert.contact_id) ?? null : null), [concert?.contact_id, contactById])

  const expensesTotal = useMemo(() => getConcertTotalExpenses(expenses), [expenses])
  const balance = useMemo(() => (concert ? getConcertBalance(concert.cachet, expensesTotal) : 0), [concert, expensesTotal])

  const timeline = useMemo(() => {
    if (!concert) return []
    return buildConcertTimeline({
      concert,
      lineup,
    })
  }, [concert, lineup])

  const onDeleteConcert = async () => {
    if (!concert) return
    if (!window.confirm('Supprimer ce concert ?')) return
    try {
      await deleteConcert(concert.id)
      toast({ title: 'Concert supprimé' })
      navigate('/concerts')
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onUpdateStatus = async (status: ConcertStatus) => {
    if (!concert) return
    try {
      await updateConcert(concert.id, { status })
      setConcert((c) => (c ? ({ ...c, status } as Concert) : c))
      toast({ title: 'Statut mis à jour' })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const submitConcert = async (draft: ConcertDraft) => {
    if (!concert) return
    try {
      await updateConcert(concert.id, draft)
      toast({ title: 'Concert mis à jour' })
      setIsEditingConcert(false)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const submitExpense = async (values: ConcertExpenseFormValues) => {
    if (!id) return
    setIsSavingExpense(true)
    try {
      if (editingExpense?.id) {
        await updateExpense(editingExpense.id, {
          category: values.category,
          description: values.description,
          amount: values.amount,
          paid_by: values.paid_by,
        })
        toast({ title: 'Dépense mise à jour' })
        setEditingExpense(null)
      } else {
        await createExpense({
          concert_id: id,
          category: values.category,
          description: values.description,
          amount: values.amount,
          paid_by: values.paid_by,
          source_table: null,
          source_id: null,
        })
        toast({ title: 'Dépense ajoutée' })
        setIsExpenseOpen(false)
      }
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingExpense(false)
    }
  }

  const onDeleteExpense = async (expense: ConcertExpense) => {
    if (expense.source_table) {
      toast({
        title: 'Suppression impossible',
        description: 'Cette dépense est synchronisée et ne peut pas être supprimée directement.',
        variant: 'destructive',
      })
      return
    }
    if (!window.confirm('Supprimer cette dépense ?')) return
    try {
      await deleteExpense(expense.id)
      toast({ title: 'Dépense supprimée' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const submitParking = async (draft: ParkingDraft) => {
    if (!id) return
    setIsSavingParking(true)
    try {
      let lat: number | null = null
      let lng: number | null = null
      let google_maps_url: string | null = null

      if (draft.address?.trim()) {
        const geo = await geocodeAddress(draft.address)
        lat = geo.lat
        lng = geo.lng
        google_maps_url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(draft.address)}`
      }

      await upsertParkingWithExpense(id, {
        status: draft.status,
        address: draft.address,
        access_code: draft.access_code,
        price: draft.price,
        notes: draft.notes,
        lat,
        lng,
        google_maps_url,
      })
      toast({ title: 'Parking mis à jour' })
      setIsParkingOpen(false)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingParking(false)
    }
  }

  const submitCaptation = async (draft: CaptationDraft) => {
    if (!id) return
    setIsSavingCaptation(true)
    try {
      if (editingCaptation?.id) {
        await updateCaptationWithExpense(editingCaptation.id, {
          type: draft.type as CaptationType,
          contact_id: draft.contact_id,
          contact_name: draft.contact_name,
          contact_email: draft.contact_email,
          contact_phone: draft.contact_phone,
          is_paid: draft.is_paid,
          amount: draft.amount,
          notes: draft.notes,
        })
        toast({ title: 'Captation mise à jour' })
        setEditingCaptation(null)
      } else {
        await createCaptationWithExpense({
          concert_id: id,
          type: draft.type as CaptationType,
          contact_id: draft.contact_id,
          contact_name: draft.contact_name,
          contact_email: draft.contact_email,
          contact_phone: draft.contact_phone,
          is_paid: draft.is_paid,
          amount: draft.amount,
          notes: draft.notes,
        })
        toast({ title: 'Captation ajoutée' })
        setIsCaptationOpen(false)
      }
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingCaptation(false)
    }
  }

  const onDeleteCaptation = async (captation: ConcertCaptation) => {
    if (!window.confirm('Supprimer cette captation ?')) return
    try {
      await deleteCaptation(captation.id)
      toast({ title: 'Captation supprimée' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const submitLineup = async (draft: LineupDraft) => {
    if (!id) return
    setIsSavingLineup(true)
    try {
      if (editingLineup?.id) {
        await updateLineupItem(editingLineup.id, {
          artist_name: draft.artist_name,
          is_our_band: draft.is_our_band,
          slot_start: draft.slot_start,
          slot_end: draft.slot_end,
        })
        toast({ title: 'Passage mis à jour' })
        setEditingLineup(null)
      } else {
        await addLineupItem({
          concert_id: id,
          order_index: lineup.length,
          artist_name: draft.artist_name,
          is_our_band: draft.is_our_band,
          slot_start: draft.slot_start,
          slot_end: draft.slot_end,
          notes: null,
        })
        toast({ title: 'Passage ajouté' })
        setIsLineupOpen(false)
      }
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingLineup(false)
    }
  }

  const onDeleteLineup = async (item: ConcertLineup) => {
    if (!window.confirm('Supprimer ce passage ?')) return
    try {
      await deleteLineupItem(item.id)
      toast({ title: 'Passage supprimé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onMove = async (item: ConcertLineup, direction: 'up' | 'down') => {
    if (!id) return
    try {
      await moveLineupItem(id, item.id, direction)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
      </Card>
    )
  }

  if (!concert) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Concert introuvable.</CardContent>
      </Card>
    )
  }

  const derivedPreparation = computePreparationStatus({
    concertDate: concert.date_start,
    equipment: preparationEquipment,
  })
  const preparationStatus = preparation?.status ?? derivedPreparation
  const preparationBadgeMeta = preparationBadge(preparationStatus)

  return (
    <div className="space-y-6" data-testid="concert-detail">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" className="-ml-2" onClick={() => navigate('/concerts')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Retour
        </Button>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setIsEditingConcert(true)} data-testid="concert-edit">
            <Pencil className="mr-2 h-4 w-4" />
            Modifier
          </Button>
          <Button variant="outline" onClick={() => void onDeleteConcert()} data-testid="concert-delete">
            <Trash2 className="mr-2 h-4 w-4" />
            Supprimer
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="truncate">{venue?.name ?? 'Lieu à définir'}</span>
            <span className="flex items-center gap-2">
              <Badge variant={statusVariant(concert.status as ConcertStatus)}>{statusLabel(concert.status as ConcertStatus)}</Badge>
              <Badge variant={preparationBadgeMeta.variant} className={preparationBadgeMeta.className}>
                {preparationLabels[preparationStatus]}
              </Badge>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">{formatDateTime(concert.date_start)}</p>
          {venue?.city ? <p className="text-muted-foreground">{venue.city}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border px-2 py-1">Cachet: {formatMoney(concert.cachet ?? 0)}</span>
            <span
              className={`rounded-md border px-2 py-1 ${balance >= 0 ? 'text-green-600' : 'text-destructive'}`}
              data-testid="concert-balance"
            >
              Balance: {formatMoney(balance)}
            </span>
            <span className="rounded-md border px-2 py-1 text-muted-foreground">Dépenses: {formatMoney(expensesTotal)}</span>
          </div>

          {contact ? (
            <div className="flex items-center gap-2">
              <p>
                Contact: <Link to={`/contacts/${contact.id}`} className="font-medium hover:underline">{contactLabel(contact)}</Link>
              </p>
              {contact.email && (
                <Button variant="outline" size="sm" className="h-6 text-xs" asChild>
                  <Link to={`/emails?q=${encodeURIComponent(contact.email)}`}>
                    Voir emails
                  </Link>
                </Button>
              )}
            </div>
          ) : null}
          <p>
            Préparation:{' '}
            <Link to={`/concerts/${concert.id}/preparation`} className="font-medium hover:underline" data-testid="concert-preparation-link">
              Ouvrir la checklist
            </Link>
          </p>
          {concert.notes ? <p className="whitespace-pre-wrap text-muted-foreground">{concert.notes}</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Statut</CardTitle>
        </CardHeader>
        <CardContent>
          <Select value={concert.status} onValueChange={(v) => void onUpdateStatus(v as ConcertStatus)}>
            <SelectTrigger data-testid="concert-detail-status">
              <SelectValue placeholder="Statut" />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <Receipt className="h-4 w-4" />
              Dépenses
            </span>
            <Button size="sm" onClick={() => setIsExpenseOpen(true)} data-testid="expense-add">
              <Plus className="mr-2 h-4 w-4" />
              Ajouter
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {expenses.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune dépense.</p>
          ) : (
            <div className="space-y-2">
              {expenses.map((e) => {
                const isSynced = Boolean(e.source_table)
                const subtitle = [
                  e.description?.trim() ? e.description : null,
                  e.paid_by?.trim() ? `Payé par: ${e.paid_by}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')

                return (
                  <div key={e.id} className="flex items-start justify-between gap-3 rounded-md border p-3" data-testid="expense-row">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={isSynced ? 'muted' : 'secondary'}>{String(e.category)}</Badge>
                        {isSynced ? <Badge variant="outline">Synchro</Badge> : null}
                        <span className="font-medium">{formatMoney(e.amount ?? 0)}</span>
                      </div>
                      {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
                      {e.source_table === 'concert_parking' ? (
                        <p className="mt-1 text-xs text-muted-foreground">Lié au parking (modifiez via la section Parking).</p>
                      ) : null}
                      {e.source_table === 'concert_captation' ? (
                        <p className="mt-1 text-xs text-muted-foreground">Lié à une captation (modifiez via la section Captation).</p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => {
                          if (isSynced) return
                          setEditingExpense(e)
                        }}
                        aria-label="Modifier"
                        disabled={isSynced}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onDeleteExpense(e)}
                        aria-label="Supprimer"
                        disabled={isSynced}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <MapPin className="h-4 w-4" />
              Parking
            </span>
            <Button size="sm" onClick={() => setIsParkingOpen(true)} data-testid="parking-manage">
              {parking ? 'Modifier' : 'Configurer'}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">Statut: {parking?.status ?? '—'}</p>
          <p className="text-muted-foreground">Adresse: {parking?.address ?? '—'}</p>
          {parking?.access_code ? <p className="text-muted-foreground">Accès: {parking.access_code}</p> : null}
          <p className="text-muted-foreground">Prix: {formatMoney(parking?.price ?? 0)}</p>
          {parking?.google_maps_url ? (
            <a
              href={parking.google_maps_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 text-sm font-medium hover:underline"
              data-testid="parking-maps"
            >
              <MapPin className="h-4 w-4" />
              Ouvrir dans Google Maps
            </a>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <Camera className="h-4 w-4" />
              Captation
            </span>
            <Button size="sm" onClick={() => setIsCaptationOpen(true)} data-testid="captation-add">
              <Plus className="mr-2 h-4 w-4" />
              Ajouter
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {captations.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune captation.</p>
          ) : (
            <div className="space-y-2">
              {captations.map((c) => {
                const existing = c.contact_id ? contactById.get(c.contact_id) ?? null : null
                const who = existing
                  ? contactLabel(existing)
                  : [c.contact_name, c.contact_email, c.contact_phone].filter(Boolean).join(' · ')

                return (
                  <div key={c.id} className="flex items-start justify-between gap-3 rounded-md border p-3" data-testid="captation-row">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">{c.type}</Badge>
                        {c.is_paid ? <Badge variant="default">Payé</Badge> : <Badge variant="muted">Non payé</Badge>}
                        {c.is_paid ? <span className="font-medium">{formatMoney(c.amount ?? 0)}</span> : null}
                        {c.expense_id ? <Badge variant="outline">Synchro dépense</Badge> : null}
                      </div>
                      {who ? <p className="mt-1 text-sm text-muted-foreground">{who}</p> : null}
                      {c.notes ? <p className="mt-1 text-sm text-muted-foreground whitespace-pre-wrap">{c.notes}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => setEditingCaptation(c)}
                        aria-label="Modifier"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onDeleteCaptation(c)}
                        aria-label="Supprimer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <List className="h-4 w-4" />
              Ordre de passage
            </span>
            <Button size="sm" onClick={() => setIsLineupOpen(true)} data-testid="lineup-add">
              <Plus className="mr-2 h-4 w-4" />
              Ajouter
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {lineup.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun passage.</p>
          ) : (
            <div className="space-y-2">
              {lineup
                .slice()
                .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
                .map((l, idx) => (
                  <div key={l.id} className="flex items-center justify-between gap-3 rounded-md border p-3" data-testid="lineup-row">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {l.artist_name}{' '}
                        {l.is_our_band ? <span className="text-sm text-muted-foreground">(Notre groupe)</span> : null}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {[l.slot_start ? `Début: ${l.slot_start}` : null, l.slot_end ? `Fin: ${l.slot_end}` : null]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onMove(l, 'up')}
                        aria-label="Monter"
                        disabled={idx === 0}
                        data-testid="lineup-up"
                      >
                        <ChevronUp className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onMove(l, 'down')}
                        aria-label="Descendre"
                        disabled={idx === lineup.length - 1}
                        data-testid="lineup-down"
                      >
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="icon" onClick={() => setEditingLineup(l)} aria-label="Modifier">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="icon" onClick={() => void onDeleteLineup(l)} aria-label="Supprimer">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Chronologie</CardTitle>
        </CardHeader>
        <CardContent>
          {timeline.length === 0 ? (
            <p className="text-sm text-muted-foreground">Renseignez les heures (portes/balance/début) et/ou l'ordre de passage.</p>
          ) : (
            <div className="space-y-2">
              {timeline.map((t) => (
                <div key={t.key} className="flex items-start gap-3 rounded-md border p-3" data-testid="timeline-item">
                  <div className="shrink-0 font-mono text-sm">{t.timeLabel}</div>
                  <div className="min-w-0">
                    <p className="font-medium">{t.title}</p>
                    {t.subtitle ? <p className="text-sm text-muted-foreground">{t.subtitle}</p> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <ConcertFormDialog
        open={isEditingConcert}
        onOpenChange={setIsEditingConcert}
        initial={concert}
        onSubmit={submitConcert}
        venues={venues}
        contacts={contacts}
      />

      <ExpenseFormDialog
        open={isExpenseOpen || Boolean(editingExpense)}
        onOpenChange={(open) => {
          if (!open) {
            setIsExpenseOpen(false)
            setEditingExpense(null)
          } else {
            setIsExpenseOpen(true)
          }
        }}
        initial={editingExpense ?? undefined}
        users={users}
        onSubmit={submitExpense}
        isSubmitting={isSavingExpense}
      />

      <ParkingFormDialog
        open={isParkingOpen}
        onOpenChange={setIsParkingOpen}
        initial={parking}
        onSubmit={submitParking}
        isSubmitting={isSavingParking}
      />

      <CaptationFormDialog
        open={isCaptationOpen || Boolean(editingCaptation)}
        onOpenChange={(open) => {
          if (!open) {
            setIsCaptationOpen(false)
            setEditingCaptation(null)
          } else {
            setIsCaptationOpen(true)
          }
        }}
        initial={editingCaptation ?? undefined}
        contacts={contacts}
        onSubmit={submitCaptation}
        isSubmitting={isSavingCaptation}
      />

      <LineupItemFormDialog
        open={isLineupOpen || Boolean(editingLineup)}
        onOpenChange={(open) => {
          if (!open) {
            setIsLineupOpen(false)
            setEditingLineup(null)
          } else {
            setIsLineupOpen(true)
          }
        }}
        initial={editingLineup ?? undefined}
        onSubmit={submitLineup}
        isSubmitting={isSavingLineup}
      />
    </div>
  )
}
