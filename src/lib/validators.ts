import { z } from 'zod'

export const venueSchema = z.object({
  name: z.string().min(1, 'Nom requis'),
  type: z.enum(['salle', 'festival', 'bar', 'restaurant', 'autre'], { required_error: 'Type requis' }),
  address: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  country: z.string().optional().nullable(),
  postal_code: z.string().optional().nullable(),
  capacity: z.coerce.number().int().positive().optional().nullable(),
  website: z.string().url('URL invalide').optional().nullable().or(z.literal('')),
  phone: z.string().optional().nullable(),
  email: z.string().email('Email invalide').optional().nullable().or(z.literal('')),
  instagram: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export const contactSchema = z.object({
  first_name: z.string().optional().nullable(),
  last_name: z.string().min(1, 'Nom requis'),
  role: z.string().optional().nullable(),
  email: z.string().email('Email invalide').optional().nullable().or(z.literal('')),
  phone: z.string().optional().nullable(),
  instagram: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export const concertSchema = z.object({
  date_start: z.string().min(1, 'Date requise'),
  date_end: z.string().optional().nullable(),
  doors_time: z.string().optional().nullable(),
  soundcheck_time: z.string().optional().nullable(),
  concert_start_time: z.string().optional().nullable(),
  status: z.enum(['contacted', 'negotiating', 'accepted', 'refused', 'completed', 'cancelled']),
  venue_id: z.string().min(1, 'Lieu requis'),
  contact_ids: z.array(z.string()).optional().default([]),
  notes: z.string().optional().nullable(),
})

export const concertExpenseSchema = z.object({
  description: z.string().min(1, 'Description requise'),
  amount: z.coerce.number().nonnegative('Montant invalide'),
  reimbursable: z.boolean().default(false),
})

export const concertIncomeSchema = z.object({
  description: z.string().min(1, 'Description requise'),
  amount: z.coerce.number().nonnegative('Montant invalide'),
})

export const concertTransactionSchema = z.object({
  description: z.string().min(1, 'Description requise'),
  amount: z.coerce.number().nonnegative('Montant invalide'),
  payer: z.string().min(1, 'Payeur requis'),
  payer_type: z.enum(['band', 'member', 'external']),
  beneficiary: z.string().min(1, 'Bénéficiaire requis'),
  beneficiary_type: z.enum(['band', 'member', 'external']),
  reimbursable: z.boolean().default(false),
})

export const concertParkingSchema = z.object({
  status: z.enum(['reserved', 'to_book', 'not_needed', 'free_parking']),
  address: z.string().optional().nullable(),
  access_code: z.string().optional().nullable(),
  price: z.coerce.number().nonnegative().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export const concertCaptationSchema = z
  .object({
    type: z.enum(['photo', 'video', 'audio']),
    contact_id: z.string().optional().nullable(),
    contact_name: z.string().optional().nullable(),
    contact_email: z.string().email('Email invalide').optional().nullable().or(z.literal('')),
    contact_phone: z.string().optional().nullable(),
    is_paid: z.coerce.boolean().optional().default(false),
    amount: z.coerce.number().nonnegative().optional().nullable(),
    notes: z.string().optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.is_paid && (!v.amount || v.amount <= 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['amount'], message: 'Montant requis si rémunéré' })
    }
  })

export const concertLineupSchema = z.object({
  artist_name: z.string().min(1, 'Nom requis'),
  is_our_band: z.coerce.boolean().optional().default(false),
  slot_start: z.string().optional().nullable(),
  slot_end: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export const equipmentSchema = z
  .object({
    name: z.string().min(1, 'Nom requis'),
    category: z.enum(['instrument', 'amplification', 'cable', 'accessoire', 'pedale', 'in-ears', 'technique', 'autre']),
    owner_type: z.enum(['personal', 'shared']),
    owner_id: z.string().email('Email invalide').optional().nullable().or(z.literal('')),
    stored_at_user_id: z.string().email('Email invalide').optional().nullable().or(z.literal('')),
    description: z.string().optional().nullable(),
    serial_number: z.string().optional().nullable(),
    photo_url: z.string().url('URL invalide').optional().nullable().or(z.literal('')),
    notes: z.string().optional().nullable(),
    is_active: z.coerce.boolean().optional().default(true),
  })
  .superRefine((v, ctx) => {
    const owner = (v.owner_id ?? '').toString().trim()
    if (v.owner_type === 'personal' && !owner) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['owner_id'], message: 'Propriétaire requis' })
    }
    if (v.owner_type === 'shared' && owner) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['owner_id'], message: 'Le matériel partagé ne doit pas avoir de propriétaire' })
    }
  })

export type VenueFormValues = z.infer<typeof venueSchema>
export type ContactFormValues = z.infer<typeof contactSchema>

export type ConcertFormValues = z.infer<typeof concertSchema>
export type ConcertExpenseFormValues = z.infer<typeof concertExpenseSchema>
export type ConcertIncomeFormValues = z.infer<typeof concertIncomeSchema>
export type ConcertTransactionFormValues = z.infer<typeof concertTransactionSchema>
export type ConcertParkingFormValues = z.infer<typeof concertParkingSchema>
export type ConcertCaptationFormValues = z.infer<typeof concertCaptationSchema>
export type ConcertLineupFormValues = z.infer<typeof concertLineupSchema>

export type EquipmentFormValues = z.infer<typeof equipmentSchema>
