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
          role: 'admin' | 'member'
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          email: string
          name?: string | null
          role?: 'admin' | 'member'
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          email?: string
          name?: string | null
          role?: 'admin' | 'member'
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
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
          expenses: number | null
          notes: string | null
          setlist_id: string | null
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
          expenses?: number | null
          notes?: string | null
          setlist_id?: string | null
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
          expenses?: number | null
          notes?: string | null
          setlist_id?: string | null
          gmail_thread_id?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
      }
      concert_expenses: {
        Row: {
          id: string
          concert_id: string
          category: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description: string | null
          amount: number
          paid_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          concert_id: string
          category: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description?: string | null
          amount: number
          paid_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          concert_id?: string
          category?: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
          description?: string | null
          amount?: number
          paid_by?: string | null
          created_at?: string
        }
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
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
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
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
      }
      concert_lineup: {
        Row: {
          id: string
          concert_id: string
          artist_name: string
          set_start_time: string | null
          set_end_time: string | null
          set_duration_minutes: number | null
          order_index: number
          is_headliner: boolean
          is_own_band: boolean
          notes: string | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          concert_id: string
          artist_name: string
          set_start_time?: string | null
          set_end_time?: string | null
          set_duration_minutes?: number | null
          order_index: number
          is_headliner?: boolean
          is_own_band?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          concert_id?: string
          artist_name?: string
          set_start_time?: string | null
          set_end_time?: string | null
          set_duration_minutes?: number | null
          order_index?: number
          is_headliner?: boolean
          is_own_band?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
      }
      equipment: {
        Row: {
          id: string
          name: string
          description: string | null
          category: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre'
          owner_type: 'personal' | 'shared'
          owner_id: string | null
          stored_at_user_id: string | null
          photo_url: string | null
          notes: string | null
          is_active: boolean
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          name: string
          description?: string | null
          category?: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre'
          owner_type?: 'personal' | 'shared'
          owner_id?: string | null
          stored_at_user_id?: string | null
          photo_url?: string | null
          notes?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          name?: string
          description?: string | null
          category?: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre'
          owner_type?: 'personal' | 'shared'
          owner_id?: string | null
          stored_at_user_id?: string | null
          photo_url?: string | null
          notes?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
      }
      concert_equipment: {
        Row: {
          id: string
          concert_id: string
          equipment_id: string
          is_required: boolean
          status: 'pending' | 'ready' | 'missing' | 'issue'
          checked_by: string | null
          checked_at: string | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          concert_id: string
          equipment_id: string
          is_required?: boolean
          status?: 'pending' | 'ready' | 'missing' | 'issue'
          checked_by?: string | null
          checked_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          concert_id?: string
          equipment_id?: string
          is_required?: boolean
          status?: 'pending' | 'ready' | 'missing' | 'issue'
          checked_by?: string | null
          checked_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      concert_preparation: {
        Row: {
          id: string
          concert_id: string
          status: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days: boolean
          reminder_sent_1_day: boolean
          completed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          concert_id: string
          status?: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days?: boolean
          reminder_sent_1_day?: boolean
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          concert_id?: string
          status?: 'not_started' | 'in_progress' | 'completed' | 'overdue'
          reminder_sent_3_days?: boolean
          reminder_sent_1_day?: boolean
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      publications: {
        Row: {
          id: string
          type: 'post' | 'story' | 'reel'
          platform: 'instagram' | 'facebook' | 'tiktok' | 'youtube'
          scheduled_date: string | null
          published_date: string | null
          status: 'draft' | 'in_review' | 'approved' | 'refused' | 'published'
          current_version: number
          author_id: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          type: 'post' | 'story' | 'reel'
          platform: 'instagram' | 'facebook' | 'tiktok' | 'youtube'
          scheduled_date?: string | null
          published_date?: string | null
          status?: 'draft' | 'in_review' | 'approved' | 'refused' | 'published'
          current_version?: number
          author_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          type?: 'post' | 'story' | 'reel'
          platform?: 'instagram' | 'facebook' | 'tiktok' | 'youtube'
          scheduled_date?: string | null
          published_date?: string | null
          status?: 'draft' | 'in_review' | 'approved' | 'refused' | 'published'
          current_version?: number
          author_id?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      publication_versions: {
        Row: {
          id: string
          publication_id: string
          version_group_id: string
          version_number: number
          previous_version_id: string | null
          description: string | null
          hashtags: string[] | null
          status: 'in_review' | 'approved' | 'refused'
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          publication_id: string
          version_group_id: string
          version_number: number
          previous_version_id?: string | null
          description?: string | null
          hashtags?: string[] | null
          status?: 'in_review' | 'approved' | 'refused'
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          publication_id?: string
          version_group_id?: string
          version_number?: number
          previous_version_id?: string | null
          description?: string | null
          hashtags?: string[] | null
          status?: 'in_review' | 'approved' | 'refused'
          created_at?: string
          created_by?: string | null
        }
      }
      publication_media: {
        Row: {
          id: string
          version_id: string
          type: 'photo' | 'video' | 'audio'
          source: 'google_drive' | 'spotify' | 'upload'
          google_drive_id: string | null
          spotify_track_id: string | null
          file_url: string | null
          file_name: string | null
          mime_type: string | null
          duration: number | null
          order_index: number
          created_at: string
        }
        Insert: {
          id?: string
          version_id: string
          type: 'photo' | 'video' | 'audio'
          source: 'google_drive' | 'spotify' | 'upload'
          google_drive_id?: string | null
          spotify_track_id?: string | null
          file_url?: string | null
          file_name?: string | null
          mime_type?: string | null
          duration?: number | null
          order_index?: number
          created_at?: string
        }
        Update: {
          id?: string
          version_id?: string
          type?: 'photo' | 'video' | 'audio'
          source?: 'google_drive' | 'spotify' | 'upload'
          google_drive_id?: string | null
          spotify_track_id?: string | null
          file_url?: string | null
          file_name?: string | null
          mime_type?: string | null
          duration?: number | null
          order_index?: number
          created_at?: string
        }
      }
      publication_votes: {
        Row: {
          card_id: string
          item_id: string
          user_id: string
          vote: number | null
          comment: string | null
          updated_at: string
        }
        Insert: {
          card_id: string
          item_id: string
          user_id: string
          vote?: number | null
          comment?: string | null
          updated_at?: string
        }
        Update: {
          card_id?: string
          item_id?: string
          user_id?: string
          vote?: number | null
          comment?: string | null
          updated_at?: string
        }
      }
      publication_comments: {
        Row: {
          id: string
          version_id: string
          element_type: 'description' | 'hashtags' | 'media' | 'general'
          element_id: string | null
          user_id: string
          parent_comment_id: string | null
          comment: string
          timestamp_seconds: number | null
          is_read: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          version_id: string
          element_type: 'description' | 'hashtags' | 'media' | 'general'
          element_id?: string | null
          user_id: string
          parent_comment_id?: string | null
          comment: string
          timestamp_seconds?: number | null
          is_read?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          version_id?: string
          element_type?: 'description' | 'hashtags' | 'media' | 'general'
          element_id?: string | null
          user_id?: string
          parent_comment_id?: string | null
          comment?: string
          timestamp_seconds?: number | null
          is_read?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      custom_dictionary: {
        Row: {
          user_id: string
          word: string
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          word: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          word?: string
          created_at?: string
          updated_at?: string
        }
      }
      gmail_threads: {
        Row: {
          id: string
          thread_id: string
          contact_email: string | null
          subject: string | null
          snippet: string | null
          last_message_date: string | null
          message_count: number | null
          is_processed: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          thread_id: string
          contact_email?: string | null
          subject?: string | null
          snippet?: string | null
          last_message_date?: string | null
          message_count?: number | null
          is_processed?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          thread_id?: string
          contact_email?: string | null
          subject?: string | null
          snippet?: string | null
          last_message_date?: string | null
          message_count?: number | null
          is_processed?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      setlists: {
        Row: {
          id: string
          name: string
          duration_minutes: number | null
          created_at: string
          updated_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          name: string
          duration_minutes?: number | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          name?: string
          duration_minutes?: number | null
          created_at?: string
          updated_at?: string
          created_by?: string | null
        }
      }
      songs: {
        Row: {
          id: string
          title: string
          artist: string | null
          duration_minutes: number | null
          created_at: string
        }
        Insert: {
          id?: string
          title: string
          artist?: string | null
          duration_minutes?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          title?: string
          artist?: string | null
          duration_minutes?: number | null
          created_at?: string
        }
      }
      setlist_songs: {
        Row: {
          id: string
          setlist_id: string
          song_id: string
          order_index: number
        }
        Insert: {
          id?: string
          setlist_id: string
          song_id: string
          order_index: number
        }
        Update: {
          id?: string
          setlist_id?: string
          song_id?: string
          order_index?: number
        }
      }
    }
    Views: Record<string, never>
    Functions: Record<string, never>
    Enums: {
      user_role: 'admin' | 'member'
      venue_type: 'salle' | 'festival' | 'bar' | 'autre'
      concert_status: 'contacted' | 'negotiating' | 'accepted' | 'refused' | 'completed' | 'cancelled'
      expense_category: 'transport' | 'hebergement' | 'repas' | 'materiel' | 'captation' | 'parking' | 'autre'
      parking_status: 'reserved' | 'to_book' | 'not_needed' | 'free_parking'
      captation_type: 'photo' | 'video' | 'audio'
      equipment_category: 'instrument' | 'amplification' | 'cable' | 'accessoire' | 'in-ears' | 'technique' | 'autre'
      equipment_owner_type: 'personal' | 'shared'
      equipment_status: 'pending' | 'ready' | 'missing' | 'issue'
      preparation_status: 'not_started' | 'in_progress' | 'completed' | 'overdue'
      publication_type: 'post' | 'story' | 'reel'
      platform: 'instagram' | 'facebook' | 'tiktok' | 'youtube'
      publication_status: 'draft' | 'in_review' | 'approved' | 'refused' | 'published'
      version_status: 'in_review' | 'approved' | 'refused'
      media_type: 'photo' | 'video' | 'audio'
      media_source: 'google_drive' | 'spotify' | 'upload'
      comment_element_type: 'description' | 'hashtags' | 'media' | 'general'
    }
  }
}
