import { z } from 'zod'

export const venueSchema = z.object({
  name: z.string().min(1, 'Nom requis'),
  type: z.enum(['salle', 'festival', 'bar', 'autre'], { required_error: 'Type requis' }),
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

export type VenueFormValues = z.infer<typeof venueSchema>
export type ContactFormValues = z.infer<typeof contactSchema>
