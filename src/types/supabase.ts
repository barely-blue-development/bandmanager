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
    }
    Views: Record<string, never>
    Functions: Record<string, never>
    Enums: {
      user_role: 'admin' | 'member' | 'viewer'
    }
    CompositeTypes: Record<string, never>
  }
}

export type AppUser = Database['public']['Tables']['app_users']['Row']
export type AppUserIdentity = Database['public']['Tables']['app_user_identities']['Row']
