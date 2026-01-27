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
    }
    Views: Record<string, never>
    Functions: Record<string, never>
    Enums: {
      user_role: 'admin' | 'member' | 'viewer'
      venue_type: 'salle' | 'festival' | 'bar' | 'autre'
    }
    CompositeTypes: Record<string, never>
  }
}

export type AppUser = Database['public']['Tables']['app_users']['Row']
export type AppUserIdentity = Database['public']['Tables']['app_user_identities']['Row']
