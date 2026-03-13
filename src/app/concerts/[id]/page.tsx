import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Banknote,
  Calendar,
  Camera,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  List,
  MapPin,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  User,
  Info,
  Clock,
  Coins,
} from 'lucide-react'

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
import { listConcertContacts, type ConcertContact } from '@/lib/concert-contacts'
import { cn } from '@/lib/utils'
import {
  addLineupItem,
  createCaptationWithExpense,
  createExpense,
  createIncome,
  deleteCaptation,
  deleteConcert,
  deleteExpense,
  deleteIncome,
  deleteLineupItem,
  formatMoney,
  getConcert,
  getConcertBalance,
  getConcertTotalExpenses,
  getConcertTotalIncomes,
  getParking,
  listCaptations,
  listExpenses,
  listIncomes,
  listLineup,
  moveLineupItem,
  formatDateTime,
  updateCaptationWithExpense,
  updateConcert,
  updateExpense,
  updateIncome,
  updateLineupItem,
  upsertParkingWithExpense,
  type CaptationType,
  type Concert,
  type ConcertCaptation,
  type ConcertExpense,
  type ConcertIncome,
  type ConcertLineup,
  type ConcertStatus,
} from '@/lib/concerts'
import type { ConcertExpenseFormValues, ConcertIncomeFormValues } from '@/lib/validators'
import { listVenues, type Venue } from '@/lib/venues'
import { ConcertFormDialog, type ConcertDraft } from '../ConcertFormDialog'
import { ExpenseFormDialog } from '../ExpenseFormDialog'
import { IncomeFormDialog } from '../IncomeFormDialog'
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
  const [incomes, setIncomes] = useState<ConcertIncome[]>([])
  const [parking, setParking] = useState<Awaited<ReturnType<typeof getParking>>>(null)
  const [captations, setCaptations] = useState<ConcertCaptation[]>([])
  const [lineup, setLineup] = useState<ConcertLineup[]>([])
  const [preparation, setPreparation] = useState<ConcertPreparation | null>(null)
  const [preparationEquipment, setPreparationEquipment] = useState([] as Awaited<ReturnType<typeof listConcertEquipment>>)
  const [concertContacts, setConcertContacts] = useState<ConcertContact[]>([])

  const [isEditingConcert, setIsEditingConcert] = useState(false)

  const [isExpenseOpen, setIsExpenseOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<ConcertExpense | null>(null)
  const [isSavingExpense, setIsSavingExpense] = useState(false)

  const [isIncomeOpen, setIsIncomeOpen] = useState(false)
  const [editingIncome, setEditingIncome] = useState<ConcertIncome | null>(null)
  const [isSavingIncome, setIsSavingIncome] = useState(false)

  const [isParkingOpen, setIsParkingOpen] = useState(false)
  const [isSavingParking, setIsSavingParking] = useState(false)

  const [isCaptationOpen, setIsCaptationOpen] = useState(false)
  const [editingCaptation, setEditingCaptation] = useState<ConcertCaptation | null>(null)
  const [isSavingCaptation, setIsSavingCaptation] = useState(false)

  const [isLineupOpen, setIsLineupOpen] = useState(false)
  const [editingLineup, setEditingLineup] = useState<ConcertLineup | null>(null)
  const [isSavingLineup, setIsSavingLineup] = useState(false)

  const [isInfoExpanded, setIsInfoExpanded] = useState(false)
  const [isFinanceExpanded, setIsFinanceExpanded] = useState(false)
  const [isHorairesExpanded, setIsHorairesExpanded] = useState(false)

  const load = async (silent = false) => {
    if (!id) return
    try {
      if (!silent) setIsLoading(true)
      const [c, v, ct, u, e, i, p, cap, l, prep, prepEquipment, cc] = await Promise.all([
        getConcert(id),
        listVenues(),
        listContacts(),
        listAppUsers(),
        listExpenses(id),
        listIncomes(id),
        getParking(id),
        listCaptations(id),
        listLineup(id),
        getConcertPreparation(id),
        listConcertEquipment(id),
        listConcertContacts(id),
      ])
      setConcert(c)
      setVenues(v)
      setContacts(ct)
      setUsers(u)
      setExpenses(e)
      setIncomes(i)
      setParking(p)
      setCaptations(cap)
      setLineup(l)
      setPreparation(prep)
      setPreparationEquipment(prepEquipment)
      setConcertContacts(cc)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      if (!id) return
      try {
        if (!cancelled) setIsLoading(true)
        const [c, v, ct, u, e, i, p, cap, l, prep, prepEquipment, cc] = await Promise.all([
          getConcert(id),
          listVenues(),
          listContacts(),
          listAppUsers(),
          listExpenses(id),
          listIncomes(id),
          getParking(id),
          listCaptations(id),
          listLineup(id),
          getConcertPreparation(id),
          listConcertEquipment(id),
          listConcertContacts(id),
        ])
        if (cancelled) return
        setConcert(c)
        setVenues(v)
        setContacts(ct)
        setUsers(u)
        setExpenses(e)
        setIncomes(i)
        setParking(p)
        setCaptations(cap)
        setLineup(l)
        setPreparation(prep)
        setPreparationEquipment(prepEquipment)
        setConcertContacts(cc)
      } catch (e) {
        if (cancelled) return
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void loadEffect()

    return () => {
      cancelled = true
    }
  }, [id])

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues])
  const contactById = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])

  const venue = useMemo(() => (concert?.venue_id ? venueById.get(concert.venue_id) ?? null : null), [concert?.venue_id, venueById])
  const contact = useMemo(() => (concert?.contact_id ? contactById.get(concert.contact_id) ?? null : null), [concert?.contact_id, contactById])

  const incomesTotal = useMemo(() => getConcertTotalIncomes(incomes), [incomes])
  const expensesTotal = useMemo(() => getConcertTotalExpenses(expenses), [expenses])
  const balance = useMemo(() => getConcertBalance(expensesTotal, incomesTotal), [expensesTotal, incomesTotal])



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

  const submitIncome = async (values: ConcertIncomeFormValues) => {
    if (!id) return
    setIsSavingIncome(true)
    try {
      if (editingIncome?.id) {
        await updateIncome(editingIncome.id, {
          category: values.category,
          description: values.description,
          amount: values.amount,
          collected_by: values.collected_by,
        })
        toast({ title: 'Revenu mis à jour' })
        setEditingIncome(null)
      } else {
        await createIncome({
          concert_id: id,
          category: values.category,
          description: values.description,
          amount: values.amount,
          collected_by: values.collected_by,
        })
        toast({ title: 'Revenu ajouté' })
        setIsIncomeOpen(false)
      }
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingIncome(false)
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

  const onDeleteIncome = async (income: ConcertIncome) => {
    if (!window.confirm('Supprimer ce revenu ?')) return
    try {
      await deleteIncome(income.id)
      toast({ title: 'Revenu supprimé' })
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
    if (!item?.id) return
    if (!window.confirm('Supprimer ce passage ?')) return
    try {
      await deleteLineupItem(item.id)
      toast({ title: 'Passage supprimé' })
      await load(true) // Silent load to avoid full-page flash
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

      <Card className="border-primary/20 bg-primary/5 shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{venue?.name ?? 'Lieu à définir'}</h2>
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-primary" />
                  <span>{formatDateTime(concert.date_start, concert.date_end)}</span>
                </div>
                {venue?.city && (
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-primary" />
                    <span>{venue.city}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusVariant(concert.status as ConcertStatus)} className="h-7 px-3 text-xs font-bold uppercase">
                {statusLabel(concert.status as ConcertStatus)}
              </Badge>
              <Badge variant={preparationBadgeMeta.variant} className={cn("h-7 px-3 text-xs font-bold uppercase", preparationBadgeMeta.className)}>
                {preparationLabels[preparationStatus]}
              </Badge>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {concert.notes ? (
            <div className="rounded-lg border border-primary/10 bg-background/50 p-4">
              <p className="whitespace-pre-wrap text-sm text-muted-foreground italic">&ldquo;{concert.notes}&rdquo;</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-4 pt-4 sm:flex-row sm:items-center sm:justify-between border-t border-primary/10">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground/70">Statut :</span>
              <Select value={concert.status ?? undefined} onValueChange={(v) => void onUpdateStatus(v as ConcertStatus)}>
                <SelectTrigger className="h-9 w-full border-primary/20 bg-background sm:w-[200px]" data-testid="concert-detail-status">
                  <SelectValue placeholder="Choisir un statut" />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button variant="outline" size="sm" className="h-9 gap-2 border-primary/20 bg-background hover:bg-primary/5 shadow-sm" asChild>
              <Link to={`/concerts/${concert.id}/preparation`} data-testid="concert-preparation-link">
                <List className="h-4 w-4 text-primary" />
                Checklist de préparation
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <section className="space-y-4">
        <div
          className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
          onClick={() => setIsInfoExpanded(!isInfoExpanded)}
        >
          {isInfoExpanded ? (
            <ChevronDown className="h-5 w-5 text-zinc-400" />
          ) : (
            <ChevronRight className="h-5 w-5 text-zinc-400" />
          )}
          <Info className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Informations</h2>
        </div>

        {isInfoExpanded && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  <span className="flex items-center gap-2">
                    <User className="h-4 w-4" />
                    Contacts
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {concertContacts.length > 0 ? (
                  <div className="flex flex-col gap-3">
                    {concertContacts.map((cc) => {
                      const ct = contactById.get(cc.contact_id)
                      if (!ct) return null
                      return (
                        <div key={ct.id} className="flex items-center justify-between gap- 2 border-b pb-2 last:border-0 last:pb-0">
                          <p className="font-medium">
                            <Link to={`/contacts/${ct.id}`} className="hover:underline">{contactLabel(ct)}</Link>
                          </p>
                          {ct.email && (
                            <Button variant="ghost" size="sm" className="h-7 text-xs text-primary" asChild>
                              <Link to={`/emails?q=${encodeURIComponent(ct.email)}`}>
                                Voir emails
                              </Link>
                            </Button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : contact ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">
                      Contact: <Link to={`/contacts/${contact.id}`} className="hover:underline">{contactLabel(contact)}</Link>
                    </p>
                    {contact.email && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs text-primary" asChild>
                        <Link to={`/emails?q=${encodeURIComponent(contact.email)}`}>
                          Voir emails
                        </Link>
                      </Button>
                    )}
                  </div>
                ) : null}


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
          </div>
        )}
      </section>

      <section className="space-y-4">
        <div
          className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
          onClick={() => setIsFinanceExpanded(!isFinanceExpanded)}
        >
          {isFinanceExpanded ? (
            <ChevronDown className="h-5 w-5 text-zinc-400 transition-transform" />
          ) : (
            <ChevronRight className="h-5 w-5 text-zinc-400 transition-transform" />
          )}
          <Coins className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight select-none">Finances</h2>
        </div>

        {isFinanceExpanded && (
          <div className="space-y-6">
            <Card>
              <CardContent className="pt-6">
                <div className="space-y-3 bg-muted/20 p-4 rounded-lg border">
                  <div className="flex justify-between items-end text-sm font-medium">
                    <div className="flex flex-col">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Recettes</span>
                      <span className="text-green-600 dark:text-green-500 font-semibold">{formatMoney(incomesTotal)}</span>
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Balance</span>
                      <span
                        className={`text-lg font-bold ${balance >= 0 ? 'text-green-600 dark:text-green-500' : 'text-destructive'}`}
                        data-testid="concert-balance"
                      >
                        {balance > 0 ? '+' : ''}{formatMoney(balance)}
                      </span>
                    </div>
                    <div className="flex flex-col text-right">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Dépenses</span>
                      <span className="text-destructive font-semibold">{formatMoney(expensesTotal)}</span>
                    </div>
                  </div>

                  <div className="relative h-6 w-full rounded-md overflow-hidden flex bg-muted/50 border shadow-inner">
                    <div className="absolute left-1/2 top-0 bottom-0 w-[2px] bg-foreground/50 z-10" />

                    {incomesTotal === 0 && expensesTotal === 0 ? (
                      <div className="w-full h-full bg-muted" />
                    ) : (
                      <>
                        <div
                          className="bg-green-500/80 dark:bg-green-600/80 h-full transition-all"
                          style={{ width: `${(incomesTotal / (incomesTotal + expensesTotal)) * 100}%` }}
                        />
                        <div
                          className="bg-destructive/80 h-full transition-all"
                          style={{ width: `${(expensesTotal / (incomesTotal + expensesTotal)) * 100}%` }}
                        />
                      </>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span className="flex items-center gap-2">
                    <Banknote className="h-4 w-4" />
                    Revenus
                  </span>
                  <Button size="sm" onClick={() => setIsIncomeOpen(true)} data-testid="income-add">
                    <Plus className="mr-2 h-4 w-4" />
                    Ajouter
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {incomes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun revenu (merch, billets…)..</p>
                ) : (
                  <div className="space-y-2">
                    {incomes.map((i) => {
                      const bandName = typeof window !== 'undefined' ? localStorage.getItem('band_name') || 'Le groupe' : 'Le groupe'
                      const collectorDisplay = i.collected_by === 'band' ? bandName : i.collected_by

                      const subtitle = [
                        i.description?.trim() ? i.description : null,
                        i.collected_by?.trim() ? `Récolté par: ${collectorDisplay}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')

                      return (
                        <div key={i.id} className="flex items-start justify-between gap-3 rounded-md border p-3 border-green-200 dark:border-green-800 bg-green-50/50 dark:bg-green-950/20" data-testid="income-row">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="secondary" className="bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300 hover:bg-green-200">{String(i.category)}</Badge>
                              <span className="font-medium text-green-700 dark:text-green-400">{formatMoney(i.amount ?? 0)}</span>
                            </div>
                            {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => setEditingIncome(i)}
                              aria-label="Modifier"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => void onDeleteIncome(i)}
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
                        <div key={e.id} className="flex items-start justify-between gap-3 rounded-md border p-3 border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/20" data-testid="expense-row">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="secondary" className="bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300 hover:bg-red-200">{String(e.category)}</Badge>

                              <span className="font-medium text-red-700 dark:text-red-400">{formatMoney(e.amount ?? 0)}</span>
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
          </div>
        )}
      </section>

      <section className="space-y-4">
        <div
          className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
          onClick={() => setIsHorairesExpanded(!isHorairesExpanded)}
        >
          {isHorairesExpanded ? (
            <ChevronDown className="h-5 w-5 text-zinc-400 transition-transform" />
          ) : (
            <ChevronRight className="h-5 w-5 text-zinc-400 transition-transform" />
          )}
          <Clock className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight select-none">Horaires</h2>
        </div>

        {isHorairesExpanded && (
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span className="flex items-center gap-2">
                    <List className="h-4 w-4" />
                    Line-up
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
                      .sort((a, b) => {
                        const timeA = a.slot_start || a.slot_end;
                        const timeB = b.slot_start || b.slot_end;
                        if (timeA && timeB) return timeB.localeCompare(timeA);
                        if (timeA) return -1;
                        if (timeB) return 1;
                        return (b.order_index ?? 0) - (a.order_index ?? 0);
                      })
                      .map((l, idx, arr) => {
                        const hasTime = !!(l.slot_start || l.slot_end);
                        return (
                          <div key={l.id} className={cn("flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between", l.is_our_band && "border-primary bg-primary/5")} data-testid="lineup-row">
                            <div className="min-w-0 flex-1">
                              <p className="font-medium break-words">
                                {l.artist_name}
                              </p>
                              <p className="text-sm text-muted-foreground">
                                {[
                                  l.slot_start ? `Début: ${l.slot_start.slice(0, 5)}` : null,
                                  l.slot_end ? `Fin: ${l.slot_end.slice(0, 5)}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              {!hasTime && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => void onMove(l, 'up')}
                                    aria-label="Monter"
                                    disabled={idx === 0 || !!(arr[idx - 1]?.slot_start || arr[idx - 1]?.slot_end)}
                                    data-testid="lineup-up"
                                  >
                                    <ChevronUp className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => void onMove(l, 'down')}
                                    aria-label="Descendre"
                                    disabled={idx === arr.length - 1}
                                    data-testid="lineup-down"
                                  >
                                    <ChevronDown className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                              <Button variant="outline" size="icon" onClick={() => setEditingLineup(l)} aria-label="Modifier">
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button variant="outline" size="icon" onClick={() => onDeleteLineup(l)} aria-label="Supprimer" data-testid="lineup-delete">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </section>


      <ConcertFormDialog
        open={isEditingConcert}
        onOpenChange={setIsEditingConcert}
        initial={{ ...concert, contact_ids: concertContacts.length > 0 ? concertContacts.map((c) => c.contact_id) : (concert.contact_id ? [concert.contact_id] : []) }}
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

      <IncomeFormDialog
        open={isIncomeOpen || Boolean(editingIncome)}
        onOpenChange={(open) => {
          if (!open) {
            setIsIncomeOpen(false)
            setEditingIncome(null)
          } else {
            setIsIncomeOpen(true)
          }
        }}
        initial={editingIncome ?? undefined}
        users={users}
        onSubmit={submitIncome}
        isSubmitting={isSavingIncome}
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
