export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      app_users: {
        Row: {
          email: string
          name: string | null
          role: 'admin' | 'member' | 'viewer'
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          email: string
          name?: string | null
          role?: 'admin' | 'member' | 'viewer'
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          email?: string
          name?: string | null
          role?: 'admin' | 'member' | 'viewer'
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      app_user_identities: {
        Row: {
          auth_uid: string
          email: string
          last_login_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          auth_uid: string
          email: string
          last_login_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          auth_uid?: string
          email?: string
          last_login_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_user_identities_email_fkey"
            columns: ["email"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          }
        ]
      }
      venues: {
        Row: {
          id: string
          name: string
          type: 'salle' | 'festival' | 'bar' | 'autre'
          address: string | null
          city: string | null
          country: string | null
          postal_code: string | null
          lat: number | null
          lng: number | null
          capacity: number | null
          opening_time: string | null
          closing_time: string | null
          website: string | null
          phone: string | null
          email: string | null
          instagram: string | null
          notes: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          name: string
          type: 'salle' | 'festival' | 'bar' | 'autre'
          address?: string | null
          city?: string | null
          country?: string | null
          postal_code?: string | null
          lat?: number | null
          lng?: number | null
          capacity?: number | null
          opening_time?: string | null
          closing_time?: string | null
          website?: string | null
          phone?: string | null
          email?: string | null
          instagram?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          name?: string
          type?: 'salle' | 'festival' | 'bar' | 'autre'
          address?: string | null
          city?: string | null
          country?: string | null
          postal_code?: string | null
          lat?: number | null
          lng?: number | null
          capacity?: number | null
          opening_time?: string | null
          closing_time?: string | null
          website?: string | null
          phone?: string | null
          email?: string | null
          instagram?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: []
      }
      contacts: {
        Row: {
          id: string
          first_name: string | null
          last_name: string | null
          role: string | null
          email: string | null
          phone: string | null
          instagram: string | null
          notes: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          first_name?: string | null
          last_name?: string | null
          role?: string | null
          email?: string | null
          phone?: string | null
          instagram?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          first_name?: string | null
          last_name?: string | null
          role?: string | null
          email?: string | null
          phone?: string | null
          instagram?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: []
      }
      venue_contacts: {
        Row: {
          id: string
          venue_id: string
          contact_id: string
          is_primary: boolean
          created_at: string
        }
        Insert: {
          id?: string
          venue_id: string
          contact_id: string
          is_primary?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          venue_id?: string
          contact_id?: string
          is_primary?: boolean
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "venue_contacts_venue_id_fkey"
            columns: ["venue_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venue_contacts_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          }
        ]
      }

      concerts: {
        Row: {
          id: string
          date_start: string
          date_end: string | null
          doors_time: string | null
          soundcheck_time: string | null
          concert_start_time: string | null
          status: 'contacted' | 'negotiating' | 'accepted' | 'refused' | 'completed' | 'cancelled'
          venue_id: string | null
          contact_id: string | null
          cachet: number | null
          notes: string | null
          gmail_thread_id: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          date_start: string
          date_end?: string | null
          doors_time?: string | null
          soundcheck_time?: string | null
          concert_start_time?: string | null
          status?: 'contacted' | 'negotiating' | 'accepted' | 'refused' | 'completed' | 'cancelled'
          venue_id?: string | null
          contact_id?: string | null
          cachet?: number | null
          notes?: string | null
          gmail_thread_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          date_start?: string
          date_end?: string | null
          doors_time?: string | null
          soundcheck_time?: string | null
          concert_start_time?: string | null
          status?: 'contacted' | 'negotiating' | 'accepted' | 'refused' | 'completed' | 'cancelled'
          venue_id?: string | null
          contact_id?: string | null
          cachet?: number | null
          notes?: string | null
          gmail_thread_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concerts_venue_id_fkey"
            columns: ["venue_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concerts_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          }
        ]
      }

      concert_expenses: {
        Row: {
          id: string
          concert_id: string
          category: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description: string | null
          amount: number
          paid_by: string | null
          source_table: string | null
          source_id: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          category: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description?: string | null
          amount?: number
          paid_by?: string | null
          source_table?: string | null
          source_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          category?: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description?: string | null
          amount?: number
          paid_by?: string | null
          source_table?: string | null
          source_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_expenses_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_expenses_paid_by_fkey"
            columns: ["paid_by"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          }
        ]
      }

      concert_parking: {
        Row: {
          id: string
          concert_id: string
          status: 'reserved' | 'to_book' | 'not_needed' | 'free_parking'
          address: string | null
          lat: number | null
          lng: number | null
          google_maps_url: string | null
          access_code: string | null
          price: number | null
          notes: string | null
          expense_id: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          status?: 'reserved' | 'to_book' | 'not_needed' | 'free_parking'
          address?: string | null
          lat?: number | null
          lng?: number | null
          google_maps_url?: string | null
          access_code?: string | null
          price?: number | null
          notes?: string | null
          expense_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          status?: 'reserved' | 'to_book' | 'not_needed' | 'free_parking'
          address?: string | null
          lat?: number | null
          lng?: number | null
          google_maps_url?: string | null
          access_code?: string | null
          price?: number | null
          notes?: string | null
          expense_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_parking_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: true
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_parking_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "concert_expenses"
            referencedColumns: ["id"]
          }
        ]
      }

      concert_captation: {
        Row: {
          id: string
          concert_id: string
          type: 'photo' | 'video' | 'audio'
          contact_id: string | null
          contact_name: string | null
          contact_email: string | null
          contact_phone: string | null
          is_paid: boolean
          amount: number | null
          notes: string | null
          expense_id: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          type: 'photo' | 'video' | 'audio'
          contact_id?: string | null
          contact_name?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          is_paid?: boolean
          amount?: number | null
          notes?: string | null
          expense_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          type?: 'photo' | 'video' | 'audio'
          contact_id?: string | null
          contact_name?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          is_paid?: boolean
          amount?: number | null
          notes?: string | null
          expense_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_captation_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_captation_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_captation_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "concert_expenses"
            referencedColumns: ["id"]
          }
        ]
      }

      concert_lineup: {
        Row: {
          id: string
          concert_id: string
          order_index: number
          artist_name: string
          is_our_band: boolean
          slot_start: string | null
          slot_end: string | null
          notes: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          order_index?: number
          artist_name: string
          is_our_band?: boolean
          slot_start?: string | null
          slot_end?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          order_index?: number
          artist_name?: string
          is_our_band?: boolean
          slot_start?: string | null
          slot_end?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_lineup_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          }
        ]
      }

      equipment: {
        Row: {
          id: string
          name: string
          description: string | null
          serial_number: string | null
          category: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre' | null
          owner_type: 'personal' | 'shared' | null
          owner_id: string | null
          stored_at_user_id: string | null
          photo_url: string | null
          notes: string | null
          is_active: boolean | null
          created_at: string | null
          updated_at: string | null
          created_by: string | null
        }
        Insert: {
          id?: string
          name: string
          description?: string | null
          serial_number?: string | null
          category?: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre' | null
          owner_type?: 'personal' | 'shared' | null
          owner_id?: string | null
          stored_at_user_id?: string | null
          photo_url?: string | null
          notes?: string | null
          is_active?: boolean | null
          created_at?: string | null
          updated_at?: string | null
          created_by?: string | null
        }
        Update: {
          id?: string
          name?: string
          description?: string | null
          serial_number?: string | null
          category?: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre' | null
          owner_type?: 'personal' | 'shared' | null
          owner_id?: string | null
          stored_at_user_id?: string | null
          photo_url?: string | null
          notes?: string | null
          is_active?: boolean | null
          created_at?: string | null
          updated_at?: string | null
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          },
          {
            foreignKeyName: "equipment_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          },
          {
            foreignKeyName: "equipment_stored_at_user_id_fkey"
            columns: ["stored_at_user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          }
        ]
      }

      concert_equipment: {
        Row: {
          id: string
          concert_id: string
          equipment_id: string
          is_required: boolean | null
          status: 'pending' | 'ready' | 'missing' | 'issue' | null
          checked_by: string | null
          checked_at: string | null
          notes: string | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          equipment_id: string
          is_required?: boolean | null
          status?: 'pending' | 'ready' | 'missing' | 'issue' | null
          checked_by?: string | null
          checked_at?: string | null
          notes?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          equipment_id?: string
          is_required?: boolean | null
          status?: 'pending' | 'ready' | 'missing' | 'issue' | null
          checked_by?: string | null
          checked_at?: string | null
          notes?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_equipment_checked_by_fkey"
            columns: ["checked_by"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          },
          {
            foreignKeyName: "concert_equipment_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_equipment_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          }
        ]
      }

      concert_preparation: {
        Row: {
          id: string
          concert_id: string
          status: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days: boolean
          reminder_sent_1_day: boolean
          completed_at: string | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          status?: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days?: boolean
          reminder_sent_1_day?: boolean
          completed_at?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          status?: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days?: boolean
          reminder_sent_1_day?: boolean
          completed_at?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_preparation_concert_id_fkey"
            columns: ["concert_id"]
            isOneToOne: true
            referencedRelation: "concerts"
            referencedColumns: ["id"]
          }
        ]
      }
    }
    Views: Record<string, never>
    Functions: Record<string, never>
    Enums: {
      user_role: 'admin' | 'member' | 'viewer'
      venue_type: 'salle' | 'festival' | 'bar' | 'autre'
      concert_status: 'contacted' | 'negotiating' | 'accepted' | 'refused' | 'completed' | 'cancelled'
      concert_expense_category:
        | 'transport'
        | 'hebergement'
        | 'repas'
        | 'materiel'
        | 'captation'
        | 'parking'
        | 'autre'
      concert_parking_status: 'reserved' | 'to_book' | 'not_needed' | 'free_parking'
      captation_type: 'photo' | 'video' | 'audio'

      equipment_category: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre'
      equipment_owner_type: 'personal' | 'shared'
      equipment_check_status: 'pending' | 'ready' | 'missing' | 'issue'
      concert_preparation_status: 'not_started' | 'in_progress' | 'completed' | 'overdue'
    }
    CompositeTypes: Record<string, never>
  }
}

export type AppUser = Database['public']['Tables']['app_users']['Row']
export type AppUserIdentity = Database['public']['Tables']['app_user_identities']['Row']
