export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      activity_log: {
        Row: {
          actor_uid: string | null
          band_id: string
          changed_fields: string[] | null
          entity_id: string | null
          entity_type: string | null
          event_type: string
          id: number
          is_sensitive: boolean
          label: string | null
          module: string
          occurred_at: string
        }
        ComputedFields: never
        Insert: {
          actor_uid?: string | null
          band_id?: string
          changed_fields?: string[] | null
          entity_id?: string | null
          entity_type?: string | null
          event_type: string
          id?: never
          is_sensitive?: boolean
          label?: string | null
          module: string
          occurred_at?: string
        }
        Update: {
          actor_uid?: string | null
          band_id?: string
          changed_fields?: string[] | null
          entity_id?: string | null
          entity_type?: string | null
          event_type?: string
          id?: never
          is_sensitive?: boolean
          label?: string | null
          module?: string
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_log_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          band_id: string
          key: string
          updated_at: string
          value: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          band_id?: string
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_settings_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      app_user_identities: {
        Row: {
          auth_uid: string
          created_at: string | null
          email: string
          last_login_at: string | null
          previous_login_at: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          auth_uid: string
          created_at?: string | null
          email: string
          last_login_at?: string | null
          previous_login_at?: string | null
          updated_at?: string | null
        }
        Update: {
          auth_uid?: string
          created_at?: string | null
          email?: string
          last_login_at?: string | null
          previous_login_at?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_user_identities_email_fkey"
            columns: ["email"]
            isOneToOne: true
            referencedRelation: "app_users"
            referencedColumns: ["email"]
          },
        ]
      }
      app_users: {
        Row: {
          band_id: string
          color: string | null
          created_at: string | null
          email: string
          instruments: string[]
          is_active: boolean | null
          name: string
          phone: string | null
          role: Database["public"]["Enums"]["user_role"] | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          color?: string | null
          created_at?: string | null
          email: string
          instruments?: string[]
          is_active?: boolean | null
          name: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          color?: string | null
          created_at?: string | null
          email?: string
          instruments?: string[]
          is_active?: boolean | null
          name?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_users_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      band_drive_roots: {
        Row: {
          band_id: string
          created_at: string
          folder_id: string
          label: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string
          folder_id: string
          label?: string | null
        }
        Update: {
          band_id?: string
          created_at?: string
          folder_id?: string
          label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "band_drive_roots_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      bands: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
        }
        Relationships: []
      }
      concert_captation: {
        Row: {
          amount: number | null
          band_id: string
          concert_id: string
          contact_email: string | null
          contact_id: string | null
          contact_name: string | null
          contact_phone: string | null
          created_at: string | null
          created_by: string | null
          id: string
          is_paid: boolean | null
          notes: string | null
          transaction_id: string | null
          type: Database["public"]["Enums"]["captation_type"]
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          band_id?: string
          concert_id: string
          contact_email?: string | null
          contact_id?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_paid?: boolean | null
          notes?: string | null
          transaction_id?: string | null
          type: Database["public"]["Enums"]["captation_type"]
          updated_at?: string | null
        }
        Update: {
          amount?: number | null
          band_id?: string
          concert_id?: string
          contact_email?: string | null
          contact_id?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_paid?: boolean | null
          notes?: string | null
          transaction_id?: string | null
          type?: Database["public"]["Enums"]["captation_type"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_captation_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_captation_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_captation_contact_id_fkey"
            columns: ["contact_id", "band_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_captation_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "concert_captation_transaction_id_fkey"
            columns: ["transaction_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concert_transactions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_contacts: {
        Row: {
          band_id: string
          concert_id: string
          contact_id: string
          created_at: string
          id: string
          is_primary: boolean
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          concert_id: string
          contact_id: string
          created_at?: string
          id?: string
          is_primary?: boolean
        }
        Update: {
          band_id?: string
          concert_id?: string
          contact_id?: string
          created_at?: string
          id?: string
          is_primary?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "concert_contacts_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_contacts_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_contacts_contact_id_fkey"
            columns: ["contact_id", "band_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_equipment: {
        Row: {
          band_id: string
          checked_at: string | null
          checked_by: string | null
          concert_id: string
          created_at: string | null
          equipment_id: string
          id: string
          is_required: boolean | null
          notes: string | null
          status: Database["public"]["Enums"]["equipment_check_status"] | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          checked_at?: string | null
          checked_by?: string | null
          concert_id: string
          created_at?: string | null
          equipment_id: string
          id?: string
          is_required?: boolean | null
          notes?: string | null
          status?: Database["public"]["Enums"]["equipment_check_status"] | null
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          checked_at?: string | null
          checked_by?: string | null
          concert_id?: string
          created_at?: string | null
          equipment_id?: string
          id?: string
          is_required?: boolean | null
          notes?: string | null
          status?: Database["public"]["Enums"]["equipment_check_status"] | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_equipment_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_equipment_checked_by_fkey"
            columns: ["checked_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "concert_equipment_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_equipment_equipment_id_fkey"
            columns: ["equipment_id", "band_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_incomes: {
        Row: {
          amount: number
          band_id: string
          category: Database["public"]["Enums"]["concert_income_category"]
          collected_by: string | null
          concert_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          band_id?: string
          category: Database["public"]["Enums"]["concert_income_category"]
          collected_by?: string | null
          concert_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          band_id?: string
          category?: Database["public"]["Enums"]["concert_income_category"]
          collected_by?: string | null
          concert_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "concert_incomes_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_incomes_collected_by_fkey"
            columns: ["collected_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "concert_incomes_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_lineup: {
        Row: {
          artist_name: string
          band_id: string
          concert_id: string
          created_at: string | null
          created_by: string | null
          id: string
          is_headliner: boolean | null
          is_our_band: boolean
          is_own_band: boolean | null
          notes: string | null
          order_index: number
          set_duration_minutes: number | null
          set_end_time: string | null
          set_start_time: string | null
          slot_end: string | null
          slot_start: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          artist_name: string
          band_id?: string
          concert_id: string
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_headliner?: boolean | null
          is_our_band?: boolean
          is_own_band?: boolean | null
          notes?: string | null
          order_index: number
          set_duration_minutes?: number | null
          set_end_time?: string | null
          set_start_time?: string | null
          slot_end?: string | null
          slot_start?: string | null
          updated_at?: string | null
        }
        Update: {
          artist_name?: string
          band_id?: string
          concert_id?: string
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_headliner?: boolean | null
          is_our_band?: boolean
          is_own_band?: boolean | null
          notes?: string | null
          order_index?: number
          set_duration_minutes?: number | null
          set_end_time?: string | null
          set_start_time?: string | null
          slot_end?: string | null
          slot_start?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_lineup_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_lineup_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_lineup_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      concert_parking: {
        Row: {
          access_code: string | null
          address: string | null
          band_id: string
          concert_id: string
          created_at: string | null
          created_by: string | null
          google_maps_url: string | null
          id: string
          lat: number | null
          lng: number | null
          notes: string | null
          price: number | null
          status: Database["public"]["Enums"]["parking_status"] | null
          transaction_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          access_code?: string | null
          address?: string | null
          band_id?: string
          concert_id: string
          created_at?: string | null
          created_by?: string | null
          google_maps_url?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          notes?: string | null
          price?: number | null
          status?: Database["public"]["Enums"]["parking_status"] | null
          transaction_id?: string | null
          updated_at?: string | null
        }
        Update: {
          access_code?: string | null
          address?: string | null
          band_id?: string
          concert_id?: string
          created_at?: string | null
          created_by?: string | null
          google_maps_url?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          notes?: string | null
          price?: number | null
          status?: Database["public"]["Enums"]["parking_status"] | null
          transaction_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_parking_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_parking_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: true
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_parking_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "concert_parking_transaction_id_fkey"
            columns: ["transaction_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concert_transactions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_preparation: {
        Row: {
          band_id: string
          completed_at: string | null
          concert_id: string
          created_at: string | null
          id: string
          reminder_sent_1_day: boolean | null
          reminder_sent_3_days: boolean | null
          status: Database["public"]["Enums"]["preparation_status"] | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          completed_at?: string | null
          concert_id: string
          created_at?: string | null
          id?: string
          reminder_sent_1_day?: boolean | null
          reminder_sent_3_days?: boolean | null
          status?: Database["public"]["Enums"]["preparation_status"] | null
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          completed_at?: string | null
          concert_id?: string
          created_at?: string | null
          id?: string
          reminder_sent_1_day?: boolean | null
          reminder_sent_3_days?: boolean | null
          status?: Database["public"]["Enums"]["preparation_status"] | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_preparation_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_preparation_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: true
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concert_preparation_member_statuses: {
        Row: {
          band_id: string
          completed_at: string | null
          concert_id: string
          created_at: string
          id: string
          member_email: string
          reminder_sent_1_day_at: string | null
          reminder_sent_14_days_at: string | null
          reminder_sent_7_days_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          completed_at?: string | null
          concert_id: string
          created_at?: string
          id?: string
          member_email: string
          reminder_sent_1_day_at?: string | null
          reminder_sent_14_days_at?: string | null
          reminder_sent_7_days_at?: string | null
          updated_at?: string
        }
        Update: {
          band_id?: string
          completed_at?: string | null
          concert_id?: string
          created_at?: string
          id?: string
          member_email?: string
          reminder_sent_1_day_at?: string | null
          reminder_sent_14_days_at?: string | null
          reminder_sent_7_days_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "concert_preparation_member_statuses_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_preparation_member_statuses_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concert_preparation_member_statuses_member_email_fkey"
            columns: ["member_email", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      concert_transactions: {
        Row: {
          amount: number
          band_id: string
          beneficiary: string
          beneficiary_type: Database["public"]["Enums"]["transaction_party_type"]
          concert_id: string
          created_at: string | null
          created_by: string | null
          description: string | null
          id: string
          payer: string
          payer_type: Database["public"]["Enums"]["transaction_party_type"]
          reimbursable: boolean
          source_id: string | null
          source_table: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          band_id?: string
          beneficiary: string
          beneficiary_type: Database["public"]["Enums"]["transaction_party_type"]
          concert_id: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          payer: string
          payer_type: Database["public"]["Enums"]["transaction_party_type"]
          reimbursable?: boolean
          source_id?: string | null
          source_table?: string | null
          updated_at?: string | null
        }
        Update: {
          amount?: number
          band_id?: string
          beneficiary?: string
          beneficiary_type?: Database["public"]["Enums"]["transaction_party_type"]
          concert_id?: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          payer?: string
          payer_type?: Database["public"]["Enums"]["transaction_party_type"]
          reimbursable?: boolean
          source_id?: string | null
          source_table?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concert_transactions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concert_transactions_concert_id_fkey"
            columns: ["concert_id", "band_id"]
            isOneToOne: false
            referencedRelation: "concerts"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      concerts: {
        Row: {
          band_id: string
          cachet: number | null
          concert_start_time: string | null
          contact_id: string | null
          created_at: string | null
          created_by: string | null
          date_end: string | null
          date_start: string
          doors_time: string | null
          expenses: number | null
          gmail_thread_id: string | null
          id: string
          notes: string | null
          setlist_id: string | null
          soundcheck_time: string | null
          status: Database["public"]["Enums"]["concert_status"] | null
          updated_at: string | null
          venue_id: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          cachet?: number | null
          concert_start_time?: string | null
          contact_id?: string | null
          created_at?: string | null
          created_by?: string | null
          date_end?: string | null
          date_start: string
          doors_time?: string | null
          expenses?: number | null
          gmail_thread_id?: string | null
          id?: string
          notes?: string | null
          setlist_id?: string | null
          soundcheck_time?: string | null
          status?: Database["public"]["Enums"]["concert_status"] | null
          updated_at?: string | null
          venue_id?: string | null
        }
        Update: {
          band_id?: string
          cachet?: number | null
          concert_start_time?: string | null
          contact_id?: string | null
          created_at?: string | null
          created_by?: string | null
          date_end?: string | null
          date_start?: string
          doors_time?: string | null
          expenses?: number | null
          gmail_thread_id?: string | null
          id?: string
          notes?: string | null
          setlist_id?: string | null
          soundcheck_time?: string | null
          status?: Database["public"]["Enums"]["concert_status"] | null
          updated_at?: string | null
          venue_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "concerts_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concerts_contact_id_fkey"
            columns: ["contact_id", "band_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concerts_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "concerts_setlist_id_fkey"
            columns: ["setlist_id", "band_id"]
            isOneToOne: false
            referencedRelation: "setlists"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "concerts_venue_id_fkey"
            columns: ["venue_id", "band_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      contact_roles: {
        Row: {
          band_id: string
          created_at: string
          id: string
          label: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string
          id?: string
          label: string
          sort_order?: number
        }
        Update: {
          band_id?: string
          created_at?: string
          id?: string
          label?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "contact_roles_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          band_id: string
          created_at: string | null
          created_by: string | null
          email: string | null
          first_name: string | null
          id: string
          instagram: string | null
          last_name: string | null
          notes: string | null
          phone: string | null
          role: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          first_name?: string | null
          id?: string
          instagram?: string | null
          last_name?: string | null
          notes?: string | null
          phone?: string | null
          role?: string | null
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          first_name?: string | null
          id?: string
          instagram?: string | null
          last_name?: string | null
          notes?: string | null
          phone?: string | null
          role?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contacts_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      custom_dictionary: {
        Row: {
          band_id: string
          created_at: string | null
          updated_at: string | null
          user_id: string
          word: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string | null
          updated_at?: string | null
          user_id: string
          word: string
        }
        Update: {
          band_id?: string
          created_at?: string | null
          updated_at?: string | null
          user_id?: string
          word?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_dictionary_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_dictionary_user_id_fkey"
            columns: ["user_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      decision_comments: {
        Row: {
          band_id: string
          content: string
          created_at: string
          decision_id: string
          element_id: string | null
          id: string
          updated_at: string
          user_id: string
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          content: string
          created_at?: string
          decision_id: string
          element_id?: string | null
          id?: string
          updated_at?: string
          user_id: string
          version_id?: string | null
        }
        Update: {
          band_id?: string
          content?: string
          created_at?: string
          decision_id?: string
          element_id?: string | null
          id?: string
          updated_at?: string
          user_id?: string
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "decision_comments_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_comments_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "decision_comments_element_fkey"
            columns: ["element_id", "version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_elements"
            referencedColumns: ["id", "version_id", "decision_id", "band_id"]
          },
          {
            foreignKeyName: "decision_comments_version_id_fkey"
            columns: ["version_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_versions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      decision_element_votes: {
        Row: {
          band_id: string
          carried_from: string | null
          comment: string | null
          created_at: string
          decision_id: string
          element_id: string
          id: string
          updated_at: string
          user_id: string
          value: Database["public"]["Enums"]["decision_element_vote_value"]
          version_id: string
          voter_email: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          carried_from?: string | null
          comment?: string | null
          created_at?: string
          decision_id: string
          element_id: string
          id?: string
          updated_at?: string
          user_id: string
          value: Database["public"]["Enums"]["decision_element_vote_value"]
          version_id: string
          voter_email: string
        }
        Update: {
          band_id?: string
          carried_from?: string | null
          comment?: string | null
          created_at?: string
          decision_id?: string
          element_id?: string
          id?: string
          updated_at?: string
          user_id?: string
          value?: Database["public"]["Enums"]["decision_element_vote_value"]
          version_id?: string
          voter_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_element_votes_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_element_votes_carried_from_fkey"
            columns: ["carried_from", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_element_votes"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "decision_element_votes_element_fkey"
            columns: ["element_id", "version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_elements"
            referencedColumns: ["id", "version_id", "decision_id", "band_id"]
          },
          {
            foreignKeyName: "decision_element_votes_voter_email_fkey"
            columns: ["voter_email", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      decision_elements: {
        Row: {
          band_id: string
          caption: string | null
          created_at: string
          decision_id: string
          drive_file_id: string | null
          drive_revision: string | null
          file_name: string | null
          fingerprint: string
          format: Database["public"]["Enums"]["publication_format"] | null
          id: string
          kind: Database["public"]["Enums"]["decision_element_kind"]
          legacy_url: string | null
          media_type: Database["public"]["Enums"]["media_type"] | null
          mime_type: string | null
          music_artist: string | null
          music_title: string | null
          music_url: string | null
          position: number
          publication_date: string | null
          tags: string[] | null
          version_id: string
          decision_element_fingerprint: string | null
        }
        ComputedFields: "decision_element_fingerprint"
        Insert: {
          band_id?: string
          caption?: string | null
          created_at?: string
          decision_id: string
          drive_file_id?: string | null
          drive_revision?: string | null
          file_name?: string | null
          fingerprint: string
          format?: Database["public"]["Enums"]["publication_format"] | null
          id?: string
          kind: Database["public"]["Enums"]["decision_element_kind"]
          legacy_url?: string | null
          media_type?: Database["public"]["Enums"]["media_type"] | null
          mime_type?: string | null
          music_artist?: string | null
          music_title?: string | null
          music_url?: string | null
          position: number
          publication_date?: string | null
          tags?: string[] | null
          version_id: string
        }
        Update: {
          band_id?: string
          caption?: string | null
          created_at?: string
          decision_id?: string
          drive_file_id?: string | null
          drive_revision?: string | null
          file_name?: string | null
          fingerprint?: string
          format?: Database["public"]["Enums"]["publication_format"] | null
          id?: string
          kind?: Database["public"]["Enums"]["decision_element_kind"]
          legacy_url?: string | null
          media_type?: Database["public"]["Enums"]["media_type"] | null
          mime_type?: string | null
          music_artist?: string | null
          music_title?: string | null
          music_url?: string | null
          position?: number
          publication_date?: string | null
          tags?: string[] | null
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_elements_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_elements_version_fkey"
            columns: ["version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_versions"
            referencedColumns: ["id", "decision_id", "band_id"]
          },
        ]
      }
      decision_options: {
        Row: {
          band_id: string
          created_at: string
          date_at: string | null
          decision_id: string
          id: string
          label: string | null
          position: number
          version_id: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string
          date_at?: string | null
          decision_id: string
          id?: string
          label?: string | null
          position: number
          version_id: string
        }
        Update: {
          band_id?: string
          created_at?: string
          date_at?: string | null
          decision_id?: string
          id?: string
          label?: string | null
          position?: number
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_options_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_options_version_fkey"
            columns: ["version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_versions"
            referencedColumns: ["id", "decision_id", "band_id"]
          },
        ]
      }
      decision_participations: {
        Row: {
          band_id: string
          created_at: string
          decision_id: string
          voter_email: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string
          decision_id: string
          voter_email: string
        }
        Update: {
          band_id?: string
          created_at?: string
          decision_id?: string
          voter_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_participations_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_participations_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "decision_participations_voter_email_fkey"
            columns: ["voter_email", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      decision_reprise_dates_lot3: {
        Row: {
          action: string
          ballots_inserted: string[]
          ballots_updated: string[]
          band_id: string
          decision_id: string
          latest_version_id: string | null
          migrated_at: string
          options_created: number
        }
        ComputedFields: never
        Insert: {
          action: string
          ballots_inserted?: string[]
          ballots_updated?: string[]
          band_id?: string
          decision_id: string
          latest_version_id?: string | null
          migrated_at?: string
          options_created?: number
        }
        Update: {
          action?: string
          ballots_inserted?: string[]
          ballots_updated?: string[]
          band_id?: string
          decision_id?: string
          latest_version_id?: string | null
          migrated_at?: string
          options_created?: number
        }
        Relationships: [
          {
            foreignKeyName: "decision_reprise_dates_lot3_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_reprise_dates_lot3_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: true
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      decision_reprise_publications_lot4: {
        Row: {
          action: string
          band_id: string
          decision_id: string
          elements_created: string[]
          latest_version_id: string | null
          migrated_at: string
          previous_auto_close: boolean | null
          votes_created: string[]
        }
        ComputedFields: never
        Insert: {
          action: string
          band_id?: string
          decision_id: string
          elements_created?: string[]
          latest_version_id?: string | null
          migrated_at?: string
          previous_auto_close?: boolean | null
          votes_created?: string[]
        }
        Update: {
          action?: string
          band_id?: string
          decision_id?: string
          elements_created?: string[]
          latest_version_id?: string | null
          migrated_at?: string
          previous_auto_close?: boolean | null
          votes_created?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "decision_reprise_publications_lot4_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_reprise_publications_lot4_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: true
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      decision_results: {
        Row: {
          active_members_count: number
          band_id: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by: string | null
          created_at: string
          decision_id: string
          migrated: boolean
          non_voters_count: number
          privacy: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id: string | null
          version_number: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        ComputedFields: never
        Insert: {
          active_members_count: number
          band_id?: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by?: string | null
          created_at?: string
          decision_id: string
          migrated?: boolean
          non_voters_count: number
          privacy?: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id?: string | null
          version_number?: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        Update: {
          active_members_count?: number
          band_id?: string
          close_reason?: Database["public"]["Enums"]["decision_close_reason"]
          closed_at?: string
          closed_by?: string | null
          created_at?: string
          decision_id?: string
          migrated?: boolean
          non_voters_count?: number
          privacy?: Database["public"]["Enums"]["decision_privacy"]
          tally?: NonNullable<Json>
          verdict?: Database["public"]["Enums"]["decision_verdict"]
          version_id?: string | null
          version_number?: number | null
          vote_system?: Database["public"]["Enums"]["decision_vote_system"]
          voters_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "decision_results_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_results_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: true
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "decision_results_version_fkey"
            columns: ["version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_versions"
            referencedColumns: ["id", "decision_id", "band_id"]
          },
        ]
      }
      decision_versions: {
        Row: {
          band_id: string
          content_text: string | null
          content_urls: Json | null
          created_at: string
          created_by: string | null
          date_option: string | null
          decision_id: string
          description: string | null
          drive_file_id: string | null
          drive_file_name: string | null
          drive_mime_type: string | null
          google_drive_url: string | null
          id: string
          is_active: boolean
          is_draft: boolean
          media_url: string | null
          music: string | null
          publication_date: string | null
          tags: string[] | null
          title: string | null
          version_number: number
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          content_text?: string | null
          content_urls?: Json | null
          created_at?: string
          created_by?: string | null
          date_option?: string | null
          decision_id: string
          description?: string | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_mime_type?: string | null
          google_drive_url?: string | null
          id?: string
          is_active?: boolean
          is_draft?: boolean
          media_url?: string | null
          music?: string | null
          publication_date?: string | null
          tags?: string[] | null
          title?: string | null
          version_number: number
        }
        Update: {
          band_id?: string
          content_text?: string | null
          content_urls?: Json | null
          created_at?: string
          created_by?: string | null
          date_option?: string | null
          decision_id?: string
          description?: string | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_mime_type?: string | null
          google_drive_url?: string | null
          id?: string
          is_active?: boolean
          is_draft?: boolean
          media_url?: string | null
          music?: string | null
          publication_date?: string | null
          tags?: string[] | null
          title?: string | null
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "decision_versions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_versions_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      decision_votes: {
        Row: {
          band_id: string
          choice: Json | null
          created_at: string
          decision_id: string
          id: string
          updated_at: string
          user_id: string
          version_id: string
          vote: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          choice?: Json | null
          created_at?: string
          decision_id: string
          id?: string
          updated_at?: string
          user_id: string
          version_id: string
          vote?: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email?: string | null
        }
        Update: {
          band_id?: string
          choice?: Json | null
          created_at?: string
          decision_id?: string
          id?: string
          updated_at?: string
          user_id?: string
          version_id?: string
          vote?: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "decision_votes_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_votes_decision_id_fkey"
            columns: ["decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decisions"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "decision_votes_version_id_decision_id_fkey"
            columns: ["version_id", "decision_id", "band_id"]
            isOneToOne: false
            referencedRelation: "decision_versions"
            referencedColumns: ["id", "decision_id", "band_id"]
          },
        ]
      }
      decisions: {
        Row: {
          allow_multiple: boolean
          auto_close_when_all_voted: boolean
          band_id: string
          client_request_id: string | null
          created_at: string
          created_by: string | null
          deadline: string | null
          description: string | null
          id: string
          privacy: Database["public"]["Enums"]["decision_privacy"]
          status: Database["public"]["Enums"]["decision_status"]
          subject: Database["public"]["Enums"]["decision_subject"]
          template_type:
            | Database["public"]["Enums"]["decision_template_type"]
            | null
          title: string
          updated_at: string
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
        }
        ComputedFields: never
        Insert: {
          allow_multiple?: boolean
          auto_close_when_all_voted?: boolean
          band_id?: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          deadline?: string | null
          description?: string | null
          id?: string
          privacy?: Database["public"]["Enums"]["decision_privacy"]
          status?: Database["public"]["Enums"]["decision_status"]
          subject: Database["public"]["Enums"]["decision_subject"]
          template_type?:
            | Database["public"]["Enums"]["decision_template_type"]
            | null
          title: string
          updated_at?: string
          vote_system?: Database["public"]["Enums"]["decision_vote_system"]
        }
        Update: {
          allow_multiple?: boolean
          auto_close_when_all_voted?: boolean
          band_id?: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          deadline?: string | null
          description?: string | null
          id?: string
          privacy?: Database["public"]["Enums"]["decision_privacy"]
          status?: Database["public"]["Enums"]["decision_status"]
          subject?: Database["public"]["Enums"]["decision_subject"]
          template_type?:
            | Database["public"]["Enums"]["decision_template_type"]
            | null
          title?: string
          updated_at?: string
          vote_system?: Database["public"]["Enums"]["decision_vote_system"]
        }
        Relationships: [
          {
            foreignKeyName: "decisions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      drive_file_revisions: {
        Row: {
          band_id: string
          changed_at: string | null
          drive_file_id: string
          mime_type: string | null
          observed_at: string
          revision: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          changed_at?: string | null
          drive_file_id: string
          mime_type?: string | null
          observed_at?: string
          revision?: string | null
        }
        Update: {
          band_id?: string
          changed_at?: string | null
          drive_file_id?: string
          mime_type?: string | null
          observed_at?: string
          revision?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drive_file_revisions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment: {
        Row: {
          band_id: string
          category: Database["public"]["Enums"]["equipment_category"] | null
          created_at: string | null
          created_by: string | null
          description: string | null
          id: string
          is_active: boolean | null
          name: string
          notes: string | null
          owner_id: string | null
          owner_type: Database["public"]["Enums"]["equipment_owner_type"] | null
          photo_url: string | null
          serial_number: string | null
          sort_order: number | null
          stored_at_user_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          category?: Database["public"]["Enums"]["equipment_category"] | null
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          notes?: string | null
          owner_id?: string | null
          owner_type?:
            | Database["public"]["Enums"]["equipment_owner_type"]
            | null
          photo_url?: string | null
          serial_number?: string | null
          sort_order?: number | null
          stored_at_user_id?: string | null
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          category?: Database["public"]["Enums"]["equipment_category"] | null
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          notes?: string | null
          owner_id?: string | null
          owner_type?:
            | Database["public"]["Enums"]["equipment_owner_type"]
            | null
          photo_url?: string | null
          serial_number?: string | null
          sort_order?: number | null
          stored_at_user_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "equipment_owner_id_fkey"
            columns: ["owner_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "equipment_stored_at_user_id_fkey"
            columns: ["stored_at_user_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      gmail_threads: {
        Row: {
          band_id: string
          contact_email: string | null
          created_at: string | null
          id: string
          is_processed: boolean | null
          last_message_date: string | null
          message_count: number | null
          snippet: string | null
          subject: string | null
          thread_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          contact_email?: string | null
          created_at?: string | null
          id?: string
          is_processed?: boolean | null
          last_message_date?: string | null
          message_count?: number | null
          snippet?: string | null
          subject?: string | null
          thread_id: string
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          contact_email?: string | null
          created_at?: string | null
          id?: string
          is_processed?: boolean | null
          last_message_date?: string | null
          message_count?: number | null
          snippet?: string | null
          subject?: string | null
          thread_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gmail_threads_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_tokens: {
        Row: {
          access_token: string | null
          band_id: string
          expires_at: number | null
          refresh_token: string | null
          service: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          band_id?: string
          expires_at?: number | null
          refresh_token?: string | null
          service: string
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          band_id?: string
          expires_at?: number | null
          refresh_token?: string | null
          service?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_tokens_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      publication_comments: {
        Row: {
          band_id: string
          comment: string
          created_at: string | null
          element_id: string | null
          element_type: Database["public"]["Enums"]["comment_element_type"]
          id: string
          is_read: boolean | null
          parent_comment_id: string | null
          timestamp_seconds: number | null
          updated_at: string | null
          user_id: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          comment: string
          created_at?: string | null
          element_id?: string | null
          element_type: Database["public"]["Enums"]["comment_element_type"]
          id?: string
          is_read?: boolean | null
          parent_comment_id?: string | null
          timestamp_seconds?: number | null
          updated_at?: string | null
          user_id: string
          version_id: string
        }
        Update: {
          band_id?: string
          comment?: string
          created_at?: string | null
          element_id?: string | null
          element_type?: Database["public"]["Enums"]["comment_element_type"]
          id?: string
          is_read?: boolean | null
          parent_comment_id?: string | null
          timestamp_seconds?: number | null
          updated_at?: string | null
          user_id?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "publication_comments_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_comments_parent_comment_id_fkey"
            columns: ["parent_comment_id", "band_id"]
            isOneToOne: false
            referencedRelation: "publication_comments"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "publication_comments_user_id_fkey"
            columns: ["user_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "publication_comments_version_id_fkey"
            columns: ["version_id", "band_id"]
            isOneToOne: false
            referencedRelation: "publication_versions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      publication_media: {
        Row: {
          band_id: string
          created_at: string | null
          duration: number | null
          file_name: string | null
          file_url: string | null
          google_drive_id: string | null
          id: string
          mime_type: string | null
          order_index: number | null
          source: Database["public"]["Enums"]["media_source"]
          spotify_track_id: string | null
          type: Database["public"]["Enums"]["media_type"]
          version_id: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string | null
          duration?: number | null
          file_name?: string | null
          file_url?: string | null
          google_drive_id?: string | null
          id?: string
          mime_type?: string | null
          order_index?: number | null
          source: Database["public"]["Enums"]["media_source"]
          spotify_track_id?: string | null
          type: Database["public"]["Enums"]["media_type"]
          version_id: string
        }
        Update: {
          band_id?: string
          created_at?: string | null
          duration?: number | null
          file_name?: string | null
          file_url?: string | null
          google_drive_id?: string | null
          id?: string
          mime_type?: string | null
          order_index?: number | null
          source?: Database["public"]["Enums"]["media_source"]
          spotify_track_id?: string | null
          type?: Database["public"]["Enums"]["media_type"]
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "publication_media_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_media_version_id_fkey"
            columns: ["version_id", "band_id"]
            isOneToOne: false
            referencedRelation: "publication_versions"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      publication_versions: {
        Row: {
          band_id: string
          created_at: string | null
          created_by: string | null
          description: string | null
          hashtags: string[] | null
          id: string
          previous_version_id: string | null
          publication_id: string
          status: Database["public"]["Enums"]["version_status"] | null
          version_group_id: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          hashtags?: string[] | null
          id?: string
          previous_version_id?: string | null
          publication_id: string
          status?: Database["public"]["Enums"]["version_status"] | null
          version_group_id: string
          version_number: number
        }
        Update: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          hashtags?: string[] | null
          id?: string
          previous_version_id?: string | null
          publication_id?: string
          status?: Database["public"]["Enums"]["version_status"] | null
          version_group_id?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "publication_versions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_versions_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "publication_versions_previous_version_id_fkey"
            columns: ["previous_version_id", "band_id"]
            isOneToOne: false
            referencedRelation: "publication_versions"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "publication_versions_publication_id_fkey"
            columns: ["publication_id", "band_id"]
            isOneToOne: false
            referencedRelation: "publications"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      publication_votes: {
        Row: {
          band_id: string
          card_id: string
          comment: string | null
          item_id: string
          updated_at: string | null
          user_id: string
          vote: number | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          card_id: string
          comment?: string | null
          item_id: string
          updated_at?: string | null
          user_id: string
          vote?: number | null
        }
        Update: {
          band_id?: string
          card_id?: string
          comment?: string | null
          item_id?: string
          updated_at?: string | null
          user_id?: string
          vote?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "publication_votes_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_votes_user_id_fkey"
            columns: ["user_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      publications: {
        Row: {
          author_id: string | null
          band_id: string
          created_at: string | null
          current_version: number | null
          id: string
          platform: Database["public"]["Enums"]["platform_type"]
          published_date: string | null
          scheduled_date: string | null
          status: Database["public"]["Enums"]["publication_status"] | null
          type: Database["public"]["Enums"]["publication_type"]
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          band_id?: string
          created_at?: string | null
          current_version?: number | null
          id?: string
          platform: Database["public"]["Enums"]["platform_type"]
          published_date?: string | null
          scheduled_date?: string | null
          status?: Database["public"]["Enums"]["publication_status"] | null
          type: Database["public"]["Enums"]["publication_type"]
          updated_at?: string | null
        }
        Update: {
          author_id?: string | null
          band_id?: string
          created_at?: string | null
          current_version?: number | null
          id?: string
          platform?: Database["public"]["Enums"]["platform_type"]
          published_date?: string | null
          scheduled_date?: string | null
          status?: Database["public"]["Enums"]["publication_status"] | null
          type?: Database["public"]["Enums"]["publication_type"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "publications_author_id_fkey"
            columns: ["author_id", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "publications_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          app_user_email: string
          auth: string
          band_id: string
          created_at: string
          endpoint: string
          expiration_time: string | null
          id: string
          last_failure_at: string | null
          last_failure_reason: string | null
          last_success_at: string | null
          p256dh: string
          updated_at: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          app_user_email: string
          auth: string
          band_id?: string
          created_at?: string
          endpoint: string
          expiration_time?: string | null
          id?: string
          last_failure_at?: string | null
          last_failure_reason?: string | null
          last_success_at?: string | null
          p256dh: string
          updated_at?: string
          user_agent?: string | null
        }
        Update: {
          app_user_email?: string
          auth?: string
          band_id?: string
          created_at?: string
          endpoint?: string
          expiration_time?: string | null
          id?: string
          last_failure_at?: string | null
          last_failure_reason?: string | null
          last_success_at?: string | null
          p256dh?: string
          updated_at?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_app_user_email_fkey"
            columns: ["app_user_email", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
          {
            foreignKeyName: "push_subscriptions_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      setlist_songs: {
        Row: {
          band_id: string
          id: string
          order_index: number
          setlist_id: string
          song_id: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          id?: string
          order_index: number
          setlist_id: string
          song_id: string
        }
        Update: {
          band_id?: string
          id?: string
          order_index?: number
          setlist_id?: string
          song_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "setlist_songs_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "setlist_songs_setlist_id_fkey"
            columns: ["setlist_id", "band_id"]
            isOneToOne: false
            referencedRelation: "setlists"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "setlist_songs_song_id_fkey"
            columns: ["song_id", "band_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      setlists: {
        Row: {
          band_id: string
          created_at: string | null
          created_by: string | null
          duration_minutes: number | null
          id: string
          name: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          duration_minutes?: number | null
          id?: string
          name: string
          updated_at?: string | null
        }
        Update: {
          band_id?: string
          created_at?: string | null
          created_by?: string | null
          duration_minutes?: number | null
          id?: string
          name?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "setlists_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "setlists_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
      songs: {
        Row: {
          artist: string | null
          band_id: string
          created_at: string | null
          duration_minutes: number | null
          id: string
          title: string
        }
        ComputedFields: never
        Insert: {
          artist?: string | null
          band_id?: string
          created_at?: string | null
          duration_minutes?: number | null
          id?: string
          title: string
        }
        Update: {
          artist?: string | null
          band_id?: string
          created_at?: string | null
          duration_minutes?: number | null
          id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "songs_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
        ]
      }
      venue_contacts: {
        Row: {
          band_id: string
          contact_id: string
          created_at: string | null
          id: string
          is_primary: boolean | null
          venue_id: string
        }
        ComputedFields: never
        Insert: {
          band_id?: string
          contact_id: string
          created_at?: string | null
          id?: string
          is_primary?: boolean | null
          venue_id: string
        }
        Update: {
          band_id?: string
          contact_id?: string
          created_at?: string | null
          id?: string
          is_primary?: boolean | null
          venue_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "venue_contacts_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venue_contacts_contact_id_fkey"
            columns: ["contact_id", "band_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "band_id"]
          },
          {
            foreignKeyName: "venue_contacts_venue_id_fkey"
            columns: ["venue_id", "band_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id", "band_id"]
          },
        ]
      }
      venues: {
        Row: {
          address: string | null
          band_id: string
          capacity: number | null
          city: string | null
          closing_time: string | null
          country: string | null
          created_at: string | null
          created_by: string | null
          email: string | null
          id: string
          instagram: string | null
          lat: number | null
          lng: number | null
          name: string
          notes: string | null
          opening_time: string | null
          phone: string | null
          postal_code: string | null
          type: Database["public"]["Enums"]["venue_type"] | null
          updated_at: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          band_id?: string
          capacity?: number | null
          city?: string | null
          closing_time?: string | null
          country?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          id?: string
          instagram?: string | null
          lat?: number | null
          lng?: number | null
          name: string
          notes?: string | null
          opening_time?: string | null
          phone?: string | null
          postal_code?: string | null
          type?: Database["public"]["Enums"]["venue_type"] | null
          updated_at?: string | null
          website?: string | null
        }
        Update: {
          address?: string | null
          band_id?: string
          capacity?: number | null
          city?: string | null
          closing_time?: string | null
          country?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          id?: string
          instagram?: string | null
          lat?: number | null
          lng?: number | null
          name?: string
          notes?: string | null
          opening_time?: string | null
          phone?: string | null
          postal_code?: string | null
          type?: Database["public"]["Enums"]["venue_type"] | null
          updated_at?: string | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "venues_band_id_fkey"
            columns: ["band_id"]
            isOneToOne: false
            referencedRelation: "bands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venues_created_by_fkey"
            columns: ["created_by", "band_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["email", "band_id"]
          },
        ]
      }
    }
    Views: {
      decision_current_votes: {
        Row: {
          choice: Json | null
          created_at: string | null
          decision_id: string | null
          id: string | null
          updated_at: string | null
          user_id: string | null
          version_id: string | null
          vote: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email: string | null
        }
        ComputedFields: never
        Insert: {
          choice?: Json | null
          created_at?: string | null
          decision_id?: string | null
          id?: string | null
          updated_at?: string | null
          user_id?: string | null
          version_id?: string | null
          vote?: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email?: string | null
        }
        Update: {
          choice?: Json | null
          created_at?: string | null
          decision_id?: string | null
          id?: string | null
          updated_at?: string | null
          user_id?: string | null
          version_id?: string | null
          vote?: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email?: string | null
        }
        Relationships: []
      }
      decision_element_states: {
        Row: {
          change: number | null
          decision_id: string | null
          element_id: string | null
          kind: Database["public"]["Enums"]["decision_element_kind"] | null
          my_vote:
            | Database["public"]["Enums"]["decision_element_vote_value"]
            | null
          ok: number | null
          pending: number | null
          position: number | null
          status: string | null
          version_id: string | null
          version_number: number | null
          veto: number | null
          voters_expected: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      decision_publication_states: {
        Row: {
          blocked_count: number | null
          changes_count: number | null
          closed_at: string | null
          content_changed_count: number | null
          created_by: string | null
          deadline: string | null
          deadline_passed: boolean | null
          decision_id: string | null
          decision_status: Database["public"]["Enums"]["decision_status"] | null
          draft_version_id: string | null
          elements_count: number | null
          my_remaining_count: number | null
          pending_count: number | null
          published_at: string | null
          published_url: string | null
          state: string | null
          validated_count: number | null
          verdict: Database["public"]["Enums"]["decision_verdict"] | null
          version_id: string | null
          version_number: number | null
          voters_expected: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      _activity_log_filtered: {
        Args: {
          p_actor_emails: string[]
          p_entity_id: string
          p_entity_type: string
          p_event_types: string[]
          p_from: string
          p_modules: string[]
          p_search: string
          p_sensitive_only: boolean
          p_to: string
        }
        Returns: {
          actor_uid: string | null
          band_id: string
          changed_fields: string[] | null
          entity_id: string | null
          entity_type: string | null
          event_type: string
          id: number
          is_sensitive: boolean
          label: string | null
          module: string
          occurred_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "activity_log"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      add_decision_version: {
        Args: { p_decision_id: string; p_version?: Json }
        Returns: {
          band_id: string
          content_text: string | null
          content_urls: Json | null
          created_at: string
          created_by: string | null
          date_option: string | null
          decision_id: string
          description: string | null
          drive_file_id: string | null
          drive_file_name: string | null
          drive_mime_type: string | null
          google_drive_url: string | null
          id: string
          is_active: boolean
          is_draft: boolean
          media_url: string | null
          music: string | null
          publication_date: string | null
          tags: string[] | null
          title: string | null
          version_number: number
        }
        SetofOptions: {
          from: "*"
          to: "decision_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      app_users_instruments_valides: {
        Args: { p_instruments: string[] }
        Returns: boolean
      }
      approve_remaining_elements: {
        Args: { p_decision_id: string; p_version_id: string }
        Returns: number
      }
      band_public_name: { Args: { p_slug: string }; Returns: string }
      cast_anonymous_ballot: {
        Args: { p_ballot: Json; p_decision_id: string; p_version_id: string }
        Returns: undefined
      }
      cast_decision_ballot: {
        Args: { p_choice: Json; p_decision_id: string; p_version_id: string }
        Returns: {
          band_id: string
          choice: Json | null
          created_at: string
          decision_id: string
          id: string
          updated_at: string
          user_id: string
          version_id: string
          vote: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email: string | null
        }
        SetofOptions: {
          from: "*"
          to: "decision_votes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      cast_decision_vote: {
        Args: {
          p_choice?: Json
          p_decision_id: string
          p_version_id?: string
          p_vote: Database["public"]["Enums"]["decision_vote_value"]
        }
        Returns: {
          band_id: string
          choice: Json | null
          created_at: string
          decision_id: string
          id: string
          updated_at: string
          user_id: string
          version_id: string
          vote: Database["public"]["Enums"]["decision_vote_value"] | null
          voter_email: string | null
        }
        SetofOptions: {
          from: "*"
          to: "decision_votes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      cast_element_vote: {
        Args: {
          p_comment?: string
          p_decision_id: string
          p_element_id: string
          p_value: Database["public"]["Enums"]["decision_element_vote_value"]
          p_version_id: string
        }
        Returns: {
          band_id: string
          carried_from: string | null
          comment: string | null
          created_at: string
          decision_id: string
          element_id: string
          id: string
          updated_at: string
          user_id: string
          value: Database["public"]["Enums"]["decision_element_vote_value"]
          version_id: string
          voter_email: string
        }
        SetofOptions: {
          from: "*"
          to: "decision_element_votes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      close_decision: {
        Args: { p_decision_id: string }
        Returns: {
          active_members_count: number
          band_id: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by: string | null
          created_at: string
          decision_id: string
          migrated: boolean
          non_voters_count: number
          privacy: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id: string | null
          version_number: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        SetofOptions: {
          from: "*"
          to: "decision_results"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      count_activity_log: {
        Args: {
          p_actor_emails?: string[]
          p_entity_id?: string
          p_entity_type?: string
          p_event_types?: string[]
          p_from?: string
          p_modules?: string[]
          p_search?: string
          p_sensitive_only?: boolean
          p_to?: string
        }
        Returns: number
      }
      create_decision: {
        Args: {
          p_allow_multiple?: boolean
          p_auto_close_when_all_voted?: boolean
          p_client_request_id?: string
          p_deadline?: string
          p_description?: string
          p_privacy?: Database["public"]["Enums"]["decision_privacy"]
          p_subject?: Database["public"]["Enums"]["decision_subject"]
          p_template_type?: Database["public"]["Enums"]["decision_template_type"]
          p_title: string
          p_versions?: Json
          p_vote_system?: Database["public"]["Enums"]["decision_vote_system"]
        }
        Returns: {
          allow_multiple: boolean
          auto_close_when_all_voted: boolean
          band_id: string
          client_request_id: string | null
          created_at: string
          created_by: string | null
          deadline: string | null
          description: string | null
          id: string
          privacy: Database["public"]["Enums"]["decision_privacy"]
          status: Database["public"]["Enums"]["decision_status"]
          subject: Database["public"]["Enums"]["decision_subject"]
          template_type:
            | Database["public"]["Enums"]["decision_template_type"]
            | null
          title: string
          updated_at: string
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
        }
        SetofOptions: {
          from: "*"
          to: "decisions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      creer_groupe: {
        Args: {
          p_admin_email: string
          p_admin_nom: string
          p_nom: string
          p_slug: string
        }
        Returns: {
          band_id: string
          resultat: string
        }[]
      }
      current_band_id: { Args: Record<PropertyKey, never>; Returns: string }
      decision_all_voted: { Args: { p_version_id: string }; Returns: boolean }
      decision_ballot_complete: {
        Args: {
          p_choice: Json
          p_system: Database["public"]["Enums"]["decision_vote_system"]
          p_version_id: string
          p_vote: Database["public"]["Enums"]["decision_vote_value"]
        }
        Returns: boolean
      }
      decision_ballot_nonempty: { Args: { p_choice: Json }; Returns: boolean }
      decision_ballots_hidden: {
        Args: { p_decision_id: string }
        Returns: boolean
      }
      decision_choice_error: {
        Args: {
          p_allow_multiple: boolean
          p_choice: Json
          p_system: Database["public"]["Enums"]["decision_vote_system"]
          p_version_id: string
        }
        Returns: string
      }
      decision_close_if_all_voted: {
        Args: { p_decision_id: string }
        Returns: boolean
      }
      decision_compute_result: {
        Args: {
          p_allow_multiple?: boolean
          p_system: Database["public"]["Enums"]["decision_vote_system"]
          p_version_id: string
        }
        Returns: Record<string, unknown>
      }
      decision_element_content_changed: {
        Args: {
          p_band_id: string
          p_created_at: string
          p_drive_file_id: string
          p_drive_revision: string
        }
        Returns: boolean
      }
      decision_element_fingerprint: {
        Args: {
          e: Omit<
            Database["public"]["Tables"]["decision_elements"]["Row"],
            Database["public"]["Tables"]["decision_elements"]["ComputedFields"]
          >
        }
        Returns: string
      }
      decision_element_media_type_invalid: {
        Args: {
          p_band_id: string
          p_drive_file_id: string
          p_media_type: Database["public"]["Enums"]["media_type"]
        }
        Returns: boolean
      }
      decision_element_review_counts: {
        Args: { p_version_id: string }
        Returns: {
          change: number
          element_id: string
          kind: Database["public"]["Enums"]["decision_element_kind"]
          ok: number
          pending: number
          position: number
          status: string
          veto: number
          voters_expected: number
        }[]
      }
      decision_element_review_tally: {
        Args: { p_version_id: string }
        Returns: {
          change: number
          element_id: string
          kind: Database["public"]["Enums"]["decision_element_kind"]
          my_vote: Database["public"]["Enums"]["decision_element_vote_value"]
          ok: number
          pending: number
          position: number
          status: string
          veto: number
          voters_expected: number
        }[]
      }
      decision_expected_voters: {
        Args: { p_decision_id: string }
        Returns: string[]
      }
      decision_freeze_publication: {
        Args: {
          p_closed_at?: string
          p_closed_by?: string
          p_decision_id: string
          p_extra?: Json
          p_migrated?: boolean
          p_reason: Database["public"]["Enums"]["decision_close_reason"]
          p_verdict: Database["public"]["Enums"]["decision_verdict"]
        }
        Returns: {
          active_members_count: number
          band_id: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by: string | null
          created_at: string
          decision_id: string
          migrated: boolean
          non_voters_count: number
          privacy: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id: string | null
          version_number: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        SetofOptions: {
          from: "*"
          to: "decision_results"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      decision_freeze_result: {
        Args: {
          p_closed_at?: string
          p_closed_by?: string
          p_decision_id: string
          p_migrated?: boolean
          p_reason: Database["public"]["Enums"]["decision_close_reason"]
        }
        Returns: {
          active_members_count: number
          band_id: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by: string | null
          created_at: string
          decision_id: string
          migrated: boolean
          non_voters_count: number
          privacy: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id: string | null
          version_number: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        SetofOptions: {
          from: "*"
          to: "decision_results"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      decision_has_votes: { Args: { p_decision_id: string }; Returns: boolean }
      decision_is_author: { Args: { p_decision_id: string }; Returns: boolean }
      decision_latest_version_id: {
        Args: { p_decision_id: string }
        Returns: string
      }
      decision_lock: { Args: { p_decision_id: string }; Returns: undefined }
      decision_subject_from_template: {
        Args: {
          p_template: Database["public"]["Enums"]["decision_template_type"]
        }
        Returns: Database["public"]["Enums"]["decision_subject"]
      }
      decision_version_verrouillee: {
        Args: { p_version_id: string }
        Returns: boolean
      }
      decision_voters: {
        Args: { p_decision_id: string }
        Returns: {
          voter_email: string
        }[]
      }
      decisions_close_due: { Args: Record<PropertyKey, never>; Returns: number }
      drive_media_record_revisions: {
        Args: { p_band_id: string; p_items: Json }
        Returns: number
      }
      drive_media_root_owners: {
        Args: { p_band_id: string; p_folder_ids: string[] }
        Returns: {
          folder_id: string
          own: boolean
        }[]
      }
      get_activity_log: {
        Args: {
          p_actor_emails?: string[]
          p_before_id?: number
          p_before_occurred_at?: string
          p_entity_id?: string
          p_entity_type?: string
          p_event_types?: string[]
          p_from?: string
          p_limit?: number
          p_modules?: string[]
          p_search?: string
          p_sensitive_only?: boolean
          p_to?: string
        }
        Returns: {
          actor_email: string
          actor_name: string
          actor_uid: string
          changed_fields: string[]
          entity_id: string
          entity_type: string
          event_type: string
          id: number
          is_sensitive: boolean
          label: string
          module: string
          occurred_at: string
        }[]
      }
      get_user_email: { Args: Record<PropertyKey, never>; Returns: string }
      identite_visible_par_membre: {
        Args: { p_email: string }
        Returns: boolean
      }
      is_active_user: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_admin_user: { Args: Record<PropertyKey, never>; Returns: boolean }
      log_sign_out: { Args: Record<PropertyKey, never>; Returns: undefined }
      mark_publication_published: {
        Args: {
          p_decision_id: string
          p_published_at?: string
          p_published_url?: string
        }
        Returns: {
          active_members_count: number
          band_id: string
          close_reason: Database["public"]["Enums"]["decision_close_reason"]
          closed_at: string
          closed_by: string | null
          created_at: string
          decision_id: string
          migrated: boolean
          non_voters_count: number
          privacy: Database["public"]["Enums"]["decision_privacy"]
          tally: NonNullable<Json>
          verdict: Database["public"]["Enums"]["decision_verdict"]
          version_id: string | null
          version_number: number | null
          vote_system: Database["public"]["Enums"]["decision_vote_system"]
          voters_count: number
        }
        SetofOptions: {
          from: "*"
          to: "decision_results"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      publication_content_error: { Args: { p_content: Json }; Returns: string }
      publication_default_deadline: {
        Args: { p_publication_date: string }
        Returns: string
      }
      publication_diff: { Args: { p_decision_id: string }; Returns: Json }
      publication_version_error: {
        Args: { p_version_id: string }
        Returns: string
      }
      purge_activity_log: { Args: { p_older_than?: string }; Returns: number }
      releve_beta: {
        Args: { p_slug: string }
        Returns: {
          indicateur: string
          valeur: number
        }[]
      }
      retract_decision_vote: {
        Args: { p_decision_id: string; p_version_id?: string }
        Returns: boolean
      }
      save_publication: {
        Args: {
          p_client_request_id?: string
          p_content?: Json
          p_decision_id?: string
          p_title?: string
        }
        Returns: Json
      }
      submit_publication: {
        Args: {
          p_deadline?: string
          p_decision_id: string
          p_version_id: string
        }
        Returns: Json
      }
      supprimer_groupe: {
        Args: { p_slug: string }
        Returns: {
          lignes: number
          nom_table: string
        }[]
      }
    }
    Enums: {
      captation_type: "photo" | "video" | "audio"
      comment_element_type: "description" | "hashtags" | "media" | "general"
      concert_income_category:
        | "merch"
        | "billets"
        | "bar"
        | "subvention"
        | "autre"
        | "cachet"
      concert_preparation_status:
        | "not_started"
        | "in_progress"
        | "completed"
        | "overdue"
      concert_status:
        | "contacted"
        | "negotiating"
        | "accepted"
        | "refused"
        | "completed"
        | "cancelled"
      decision_close_reason: "manual" | "auto_deadline" | "auto_all_voted"
      decision_element_kind:
        | "media"
        | "caption"
        | "tags"
        | "music"
        | "publication_date"
      decision_element_vote_value: "ok" | "change" | "veto"
      decision_privacy: "nominative" | "anonymous"
      decision_status: "open" | "closed" | "draft"
      decision_subject:
        | "question"
        | "date"
        | "options"
        | "social_post"
        | "document"
      decision_template_type:
        | "story"
        | "post"
        | "reel"
        | "date"
        | "binary"
        | "google_drive"
      decision_verdict:
        | "adopted"
        | "rejected"
        | "selected"
        | "tie"
        | "no_result"
        | "published"
        | "withdrawn"
        | "withheld"
      decision_vote_system:
        | "approve_reject"
        | "availability"
        | "choice"
        | "rating"
        | "element_review"
        | "majority_judgment"
        | "ranking"
        | "elimination"
      decision_vote_value: "approve" | "reject" | "abstain"
      equipment_category:
        | "instrument"
        | "amplification"
        | "cable"
        | "accessoire"
        | "in-ears"
        | "technique"
        | "autre"
        | "pedale"
      equipment_check_status: "pending" | "ready" | "missing" | "issue"
      equipment_owner_type: "personal" | "shared"
      media_source: "google_drive" | "spotify" | "upload"
      media_type: "photo" | "video" | "audio"
      parking_status: "reserved" | "to_book" | "not_needed" | "free_parking"
      platform_type: "instagram" | "facebook" | "tiktok" | "youtube"
      preparation_status:
        | "not_started"
        | "in_progress"
        | "completed"
        | "overdue"
      publication_format: "post" | "story" | "reel"
      publication_status:
        | "draft"
        | "in_review"
        | "approved"
        | "refused"
        | "published"
      publication_type: "post" | "story" | "reel"
      transaction_party_type: "band" | "member" | "external"
      user_role: "admin" | "member"
      venue_type: "salle" | "festival" | "bar" | "autre" | "restaurant"
      version_status: "in_review" | "approved" | "refused"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      captation_type: ["photo", "video", "audio"],
      comment_element_type: ["description", "hashtags", "media", "general"],
      concert_income_category: [
        "merch",
        "billets",
        "bar",
        "subvention",
        "autre",
        "cachet",
      ],
      concert_preparation_status: [
        "not_started",
        "in_progress",
        "completed",
        "overdue",
      ],
      concert_status: [
        "contacted",
        "negotiating",
        "accepted",
        "refused",
        "completed",
        "cancelled",
      ],
      decision_close_reason: ["manual", "auto_deadline", "auto_all_voted"],
      decision_element_kind: [
        "media",
        "caption",
        "tags",
        "music",
        "publication_date",
      ],
      decision_element_vote_value: ["ok", "change", "veto"],
      decision_privacy: ["nominative", "anonymous"],
      decision_status: ["open", "closed", "draft"],
      decision_subject: [
        "question",
        "date",
        "options",
        "social_post",
        "document",
      ],
      decision_template_type: [
        "story",
        "post",
        "reel",
        "date",
        "binary",
        "google_drive",
      ],
      decision_verdict: [
        "adopted",
        "rejected",
        "selected",
        "tie",
        "no_result",
        "published",
        "withdrawn",
        "withheld",
      ],
      decision_vote_system: [
        "approve_reject",
        "availability",
        "choice",
        "rating",
        "element_review",
        "majority_judgment",
        "ranking",
        "elimination",
      ],
      decision_vote_value: ["approve", "reject", "abstain"],
      equipment_category: [
        "instrument",
        "amplification",
        "cable",
        "accessoire",
        "in-ears",
        "technique",
        "autre",
        "pedale",
      ],
      equipment_check_status: ["pending", "ready", "missing", "issue"],
      equipment_owner_type: ["personal", "shared"],
      media_source: ["google_drive", "spotify", "upload"],
      media_type: ["photo", "video", "audio"],
      parking_status: ["reserved", "to_book", "not_needed", "free_parking"],
      platform_type: ["instagram", "facebook", "tiktok", "youtube"],
      preparation_status: [
        "not_started",
        "in_progress",
        "completed",
        "overdue",
      ],
      publication_format: ["post", "story", "reel"],
      publication_status: [
        "draft",
        "in_review",
        "approved",
        "refused",
        "published",
      ],
      publication_type: ["post", "story", "reel"],
      transaction_party_type: ["band", "member", "external"],
      user_role: ["admin", "member"],
      venue_type: ["salle", "festival", "bar", "autre", "restaurant"],
      version_status: ["in_review", "approved", "refused"],
    },
  },
} as const
