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
  public: {
    Tables: {
      _schema_migrations: {
        Row: {
          applied_at: string
          filename: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string
          filename: string
        }
        Update: {
          applied_at?: string
          filename?: string
        }
        Relationships: []
      }
      announcements: {
        Row: {
          audience: string
          body: string
          created_at: string
          created_by: string | null
          event_id: string | null
          expires_at: string | null
          id: string
          publish_at: string | null
          status: string
          title: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          audience?: string
          body: string
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string
          publish_at?: string | null
          status?: string
          title: string
          updated_at?: string
          version?: number
        }
        Update: {
          audience?: string
          body?: string
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string
          publish_at?: string | null
          status?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "announcements_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcements_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance: {
        Row: {
          checked_in_at: string
          created_at: string
          edit_reason: string | null
          edited_by: string | null
          event_id: string
          id: string
          marked_by: string | null
          method: string
          registration_id: string
          status: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          checked_in_at?: string
          created_at?: string
          edit_reason?: string | null
          edited_by?: string | null
          event_id: string
          id?: string
          marked_by?: string | null
          method?: string
          registration_id: string
          status?: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          checked_in_at?: string
          created_at?: string
          edit_reason?: string | null
          edited_by?: string | null
          event_id?: string
          id?: string
          marked_by?: string | null
          method?: string
          registration_id?: string
          status?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "attendance_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: true
            referencedRelation: "coordinator_participants"
            referencedColumns: ["registration_id"]
          },
          {
            foreignKeyName: "attendance_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: true
            referencedRelation: "event_registrations"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_reports: {
        Row: {
          absent_count: number
          channel: string
          created_at: string
          event_id: string
          generated_by: string | null
          id: string
          present_count: number
          sent_at: string | null
          total_count: number
        }
        ComputedFields: never
        Insert: {
          absent_count: number
          channel?: string
          created_at?: string
          event_id: string
          generated_by?: string | null
          id?: string
          present_count: number
          sent_at?: string | null
          total_count: number
        }
        Update: {
          absent_count?: number
          channel?: string
          created_at?: string
          event_id?: string
          generated_by?: string | null
          id?: string
          present_count?: number
          sent_at?: string | null
          total_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "attendance_reports_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_reports_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_email_masked: string
          actor_id: string | null
          changes: NonNullable<Json>
          created_at: string
          id: number
          ip_hint: string | null
          record_id: string
          request_id: string | null
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email_masked?: string
          actor_id?: string | null
          changes?: NonNullable<Json>
          created_at?: string
          id?: never
          ip_hint?: string | null
          record_id: string
          request_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor_email_masked?: string
          actor_id?: string | null
          changes?: NonNullable<Json>
          created_at?: string
          id?: never
          ip_hint?: string | null
          record_id?: string
          request_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      certificates: {
        Row: {
          created_at: string
          emailed_at: string | null
          event_id: string
          file_path: string | null
          id: string
          issued_at: string
          issued_by: string | null
          kind: string
          registration_id: string
          revoked_reason: string | null
          serial: string
          status: string
          updated_at: string
          user_id: string
          verify_code: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          emailed_at?: string | null
          event_id: string
          file_path?: string | null
          id?: string
          issued_at?: string
          issued_by?: string | null
          kind: string
          registration_id: string
          revoked_reason?: string | null
          serial: string
          status?: string
          updated_at?: string
          user_id: string
          verify_code: string
          version?: number
        }
        Update: {
          created_at?: string
          emailed_at?: string | null
          event_id?: string
          file_path?: string | null
          id?: string
          issued_at?: string
          issued_by?: string | null
          kind?: string
          registration_id?: string
          revoked_reason?: string | null
          serial?: string
          status?: string
          updated_at?: string
          user_id?: string
          verify_code?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "certificates_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "certificates_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "certificates_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "coordinator_participants"
            referencedColumns: ["registration_id"]
          },
          {
            foreignKeyName: "certificates_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "event_registrations"
            referencedColumns: ["id"]
          },
        ]
      }
      checkout_items: {
        Row: {
          amount_paise: number
          checkout_id: string
          created_at: string
          event_id: string | null
          id: string
          item_type: string
          team_id: string | null
          title_snapshot: string
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          checkout_id: string
          created_at?: string
          event_id?: string | null
          id?: string
          item_type: string
          team_id?: string | null
          title_snapshot: string
        }
        Update: {
          amount_paise?: number
          checkout_id?: string
          created_at?: string
          event_id?: string | null
          id?: string
          item_type?: string
          team_id?: string | null
          title_snapshot?: string
        }
        Relationships: [
          {
            foreignKeyName: "checkout_items_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "admin_abandoned_checkouts"
            referencedColumns: ["checkout_id"]
          },
          {
            foreignKeyName: "checkout_items_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "checkouts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_items_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      checkouts: {
        Row: {
          created_at: string
          currency: string
          events_fee_paise: number
          expires_at: string
          id: string
          idempotency_key: string
          paid_at: string | null
          pass_fee_paise: number
          status: string
          total_paise: number
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency?: string
          events_fee_paise?: number
          expires_at: string
          id?: string
          idempotency_key: string
          paid_at?: string | null
          pass_fee_paise?: number
          status?: string
          total_paise: number
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          created_at?: string
          currency?: string
          events_fee_paise?: number
          expires_at?: string
          id?: string
          idempotency_key?: string
          paid_at?: string | null
          pass_fee_paise?: number
          status?: string
          total_paise?: number
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      coordinator_events: {
        Row: {
          assigned_by: string | null
          coordinator_id: string
          created_at: string
          event_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          coordinator_id: string
          created_at?: string
          event_id: string
          id?: string
        }
        Update: {
          assigned_by?: string | null
          coordinator_id?: string
          created_at?: string
          event_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coordinator_events_coordinator_id_fkey"
            columns: ["coordinator_id"]
            isOneToOne: false
            referencedRelation: "coordinators"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coordinator_events_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coordinator_events_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      coordinators: {
        Row: {
          activated_at: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          invited_by: string | null
          notes: string
          phone: string | null
          status: string
          updated_at: string
          user_id: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          created_at?: string
          email: string
          full_name: string
          id?: string
          invited_by?: string | null
          notes?: string
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Update: {
          activated_at?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          invited_by?: string | null
          notes?: string
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Relationships: []
      }
      event_departments: {
        Row: {
          created_at: string
          is_active: boolean
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          is_active?: boolean
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          is_active?: boolean
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      event_registrations: {
        Row: {
          cancelled_at: string | null
          cancelled_by: string | null
          cancelled_reason: string | null
          checkout_id: string | null
          created_at: string
          created_by: string | null
          event_id: string
          event_slug: string
          event_title_snapshot: string
          fee_paise_snapshot: number
          id: string
          pass_token: string
          payment_id: string | null
          registration_code: string
          status: string
          team_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_reason?: string | null
          checkout_id?: string | null
          created_at?: string
          created_by?: string | null
          event_id: string
          event_slug: string
          event_title_snapshot?: string
          fee_paise_snapshot?: number
          id?: string
          pass_token: string
          payment_id?: string | null
          registration_code: string
          status?: string
          team_id?: string | null
          user_id: string
        }
        Update: {
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_reason?: string | null
          checkout_id?: string | null
          created_at?: string
          created_by?: string | null
          event_id?: string
          event_slug?: string
          event_title_snapshot?: string
          fee_paise_snapshot?: number
          id?: string
          pass_token?: string
          payment_id?: string | null
          registration_code?: string
          status?: string
          team_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_registrations_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "admin_abandoned_checkouts"
            referencedColumns: ["checkout_id"]
          },
          {
            foreignKeyName: "event_registrations_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "checkouts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "event_registrations_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "event_registrations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "admin_abandoned_checkouts"
            referencedColumns: ["payment_id"]
          },
          {
            foreignKeyName: "event_registrations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      event_results: {
        Row: {
          created_at: string
          event_id: string
          id: string
          is_published: boolean
          position: number
          prize: string | null
          registration_id: string | null
          team_id: string | null
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          is_published?: boolean
          position: number
          prize?: string | null
          registration_id?: string | null
          team_id?: string | null
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          is_published?: boolean
          position?: number
          prize?: string | null
          registration_id?: string | null
          team_id?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "event_results_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_results_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_results_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "coordinator_participants"
            referencedColumns: ["registration_id"]
          },
          {
            foreignKeyName: "event_results_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "event_registrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_results_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          admin_notes: string
          brief: string
          checkin_closes_at: string | null
          checkin_opens_at: string | null
          code_prefix: string
          coordinator_can_see_contact: boolean
          coordinator_email: string | null
          coordinator_name: string | null
          coordinator_phone: string | null
          created_at: string
          created_by: string | null
          department: string
          description: string
          ends_at: string | null
          fee_amount: number
          fee_mode: string
          flagship: boolean
          id: string
          image_url: string | null
          is_team: boolean
          max_team: number
          min_team: number
          prize: string | null
          registration_deadline: string | null
          rules: string[]
          seats_total: number | null
          show_coordinator_contact: boolean
          slug: string
          sort_order: number
          starts_at: string | null
          status: string
          title: string
          type_label: string
          updated_at: string
          updated_by: string | null
          venue: string
          version: number
        }
        ComputedFields: never
        Insert: {
          admin_notes?: string
          brief?: string
          checkin_closes_at?: string | null
          checkin_opens_at?: string | null
          code_prefix: string
          coordinator_can_see_contact?: boolean
          coordinator_email?: string | null
          coordinator_name?: string | null
          coordinator_phone?: string | null
          created_at?: string
          created_by?: string | null
          department: string
          description?: string
          ends_at?: string | null
          fee_amount?: number
          fee_mode?: string
          flagship?: boolean
          id?: string
          image_url?: string | null
          is_team?: boolean
          max_team?: number
          min_team?: number
          prize?: string | null
          registration_deadline?: string | null
          rules?: string[]
          seats_total?: number | null
          show_coordinator_contact?: boolean
          slug: string
          sort_order?: number
          starts_at?: string | null
          status?: string
          title: string
          type_label?: string
          updated_at?: string
          updated_by?: string | null
          venue?: string
          version?: number
        }
        Update: {
          admin_notes?: string
          brief?: string
          checkin_closes_at?: string | null
          checkin_opens_at?: string | null
          code_prefix?: string
          coordinator_can_see_contact?: boolean
          coordinator_email?: string | null
          coordinator_name?: string | null
          coordinator_phone?: string | null
          created_at?: string
          created_by?: string | null
          department?: string
          description?: string
          ends_at?: string | null
          fee_amount?: number
          fee_mode?: string
          flagship?: boolean
          id?: string
          image_url?: string | null
          is_team?: boolean
          max_team?: number
          min_team?: number
          prize?: string | null
          registration_deadline?: string | null
          rules?: string[]
          seats_total?: number | null
          show_coordinator_contact?: boolean
          slug?: string
          sort_order?: number
          starts_at?: string | null
          status?: string
          title?: string
          type_label?: string
          updated_at?: string
          updated_by?: string | null
          venue?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "events_department_fkey"
            columns: ["department"]
            isOneToOne: false
            referencedRelation: "event_departments"
            referencedColumns: ["name"]
          },
        ]
      }
      export_jobs: {
        Row: {
          created_at: string
          filters: NonNullable<Json>
          id: string
          kind: string
          requested_by: string
          row_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          filters?: NonNullable<Json>
          id?: string
          kind: string
          requested_by: string
          row_count: number
        }
        Update: {
          created_at?: string
          filters?: NonNullable<Json>
          id?: string
          kind?: string
          requested_by?: string
          row_count?: number
        }
        Relationships: []
      }
      faculty_contacts: {
        Row: {
          created_at: string
          email: string | null
          event_id: string
          id: string
          name: string
          notify: boolean
          phone: string | null
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          event_id: string
          id?: string
          name: string
          notify?: boolean
          phone?: string | null
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          email?: string | null
          event_id?: string
          id?: string
          name?: string
          notify?: boolean
          phone?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "faculty_contacts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "faculty_contacts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      faqs: {
        Row: {
          answer: string
          created_at: string
          id: string
          is_active: boolean
          question: string
          sort_order: number
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          answer: string
          created_at?: string
          id?: string
          is_active?: boolean
          question: string
          sort_order?: number
          updated_at?: string
          version?: number
        }
        Update: {
          answer?: string
          created_at?: string
          id?: string
          is_active?: boolean
          question?: string
          sort_order?: number
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      indian_states: {
        Row: {
          is_ut: boolean
          name: string
        }
        ComputedFields: never
        Insert: {
          is_ut?: boolean
          name: string
        }
        Update: {
          is_ut?: boolean
          name?: string
        }
        Relationships: []
      }
      job_locks: {
        Row: {
          job_name: string
          locked_by: string
          locked_until: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          job_name: string
          locked_by: string
          locked_until: string
          updated_at?: string
        }
        Update: {
          job_name?: string
          locked_by?: string
          locked_until?: string
          updated_at?: string
        }
        Relationships: []
      }
      meal_slots: {
        Row: {
          code_prefix: string
          created_at: string
          eligibility: string
          ends_at: string | null
          event_id: string | null
          id: string
          meal_date: string
          name: string
          starts_at: string | null
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          code_prefix?: string
          created_at?: string
          eligibility?: string
          ends_at?: string | null
          event_id?: string | null
          id?: string
          meal_date: string
          name: string
          starts_at?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          code_prefix?: string
          created_at?: string
          eligibility?: string
          ends_at?: string | null
          event_id?: string | null
          id?: string
          meal_date?: string
          name?: string
          starts_at?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "meal_slots_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_slots_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_token_counters: {
        Row: {
          last_value: number
          slot_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          last_value?: number
          slot_id: string
          updated_at?: string
        }
        Update: {
          last_value?: number
          slot_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meal_token_counters_slot_id_fkey"
            columns: ["slot_id"]
            isOneToOne: true
            referencedRelation: "meal_slots"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_token_scans: {
        Row: {
          created_at: string
          id: number
          result: string
          scanned_by: string | null
          token_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          result: string
          scanned_by?: string | null
          token_id?: string | null
        }
        Update: {
          created_at?: string
          id?: never
          result?: string
          scanned_by?: string | null
          token_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meal_token_scans_token_id_fkey"
            columns: ["token_id"]
            isOneToOne: false
            referencedRelation: "meal_tokens"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_tokens: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          created_by: string | null
          id: string
          registration_id: string
          replaced_by: string | null
          secret: string
          serial: string
          slot_id: string
          status: string
          updated_at: string
          used_at: string | null
          used_by: string | null
          verify_code: string
          version: number
        }
        ComputedFields: never
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          registration_id: string
          replaced_by?: string | null
          secret: string
          serial: string
          slot_id: string
          status?: string
          updated_at?: string
          used_at?: string | null
          used_by?: string | null
          verify_code: string
          version?: number
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          registration_id?: string
          replaced_by?: string | null
          secret?: string
          serial?: string
          slot_id?: string
          status?: string
          updated_at?: string
          used_at?: string | null
          used_by?: string | null
          verify_code?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "meal_tokens_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "coordinator_participants"
            referencedColumns: ["registration_id"]
          },
          {
            foreignKeyName: "meal_tokens_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "event_registrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_tokens_replaced_by_fkey"
            columns: ["replaced_by"]
            isOneToOne: false
            referencedRelation: "meal_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_tokens_slot_id_fkey"
            columns: ["slot_id"]
            isOneToOne: false
            referencedRelation: "meal_slots"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          attempts: number
          channel: string
          created_at: string
          dedupe_key: string | null
          id: string
          last_error: string | null
          payload: NonNullable<Json>
          scheduled_at: string
          sent_at: string | null
          status: string
          template: string
          to_address: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          channel: string
          created_at?: string
          dedupe_key?: string | null
          id?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          scheduled_at?: string
          sent_at?: string | null
          status?: string
          template: string
          to_address?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          attempts?: number
          channel?: string
          created_at?: string
          dedupe_key?: string | null
          id?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          scheduled_at?: string
          sent_at?: string | null
          status?: string
          template?: string
          to_address?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      participants: {
        Row: {
          amount_paid: number
          avatar_path: string | null
          branch: string
          city: string
          college: string
          course: string
          course_other: string
          created_at: string
          email: string
          full_name: string
          gender: string | null
          notes: string | null
          paid_at: string | null
          participant_code: string
          payment_status: string
          phone: string
          profile_completed: boolean
          profile_updated_at: string | null
          profile_version: number
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          state: string | null
          updated_at: string
          user_id: string
          year: string
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number
          avatar_path?: string | null
          branch?: string
          city?: string
          college?: string
          course?: string
          course_other?: string
          created_at?: string
          email?: string
          full_name?: string
          gender?: string | null
          notes?: string | null
          paid_at?: string | null
          participant_code?: string
          payment_status?: string
          phone?: string
          profile_completed?: boolean
          profile_updated_at?: string | null
          profile_version?: number
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          state?: string | null
          updated_at?: string
          user_id: string
          year?: string
        }
        Update: {
          amount_paid?: number
          avatar_path?: string | null
          branch?: string
          city?: string
          college?: string
          course?: string
          course_other?: string
          created_at?: string
          email?: string
          full_name?: string
          gender?: string | null
          notes?: string | null
          paid_at?: string | null
          participant_code?: string
          payment_status?: string
          phone?: string
          profile_completed?: boolean
          profile_updated_at?: string | null
          profile_version?: number
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          state?: string | null
          updated_at?: string
          user_id?: string
          year?: string
        }
        Relationships: [
          {
            foreignKeyName: "participants_state_fkey"
            columns: ["state"]
            isOneToOne: false
            referencedRelation: "indian_states"
            referencedColumns: ["name"]
          },
        ]
      }
      payment_events: {
        Row: {
          event_type: string
          gateway_event_id: string
          id: string
          payload: NonNullable<Json>
          processed_at: string | null
          processing_error: string | null
          received_at: string
          signature_valid: boolean
        }
        ComputedFields: never
        Insert: {
          event_type: string
          gateway_event_id: string
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
          signature_valid?: boolean
        }
        Update: {
          event_type?: string
          gateway_event_id?: string
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
          signature_valid?: boolean
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount_paise: number
          attempts: number
          checkout_id: string
          created_at: string
          currency: string
          failure_code: string | null
          failure_reason: string | null
          gateway: string
          gateway_order_id: string
          gateway_payment_id: string | null
          id: string
          last_event_at: string | null
          method: string | null
          mismatch_note: string | null
          receipt: string | null
          source: string | null
          status: string
          updated_at: string
          user_id: string
          verified_at: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          attempts?: number
          checkout_id: string
          created_at?: string
          currency?: string
          failure_code?: string | null
          failure_reason?: string | null
          gateway?: string
          gateway_order_id: string
          gateway_payment_id?: string | null
          id?: string
          last_event_at?: string | null
          method?: string | null
          mismatch_note?: string | null
          receipt?: string | null
          source?: string | null
          status?: string
          updated_at?: string
          user_id: string
          verified_at?: string | null
          version?: number
        }
        Update: {
          amount_paise?: number
          attempts?: number
          checkout_id?: string
          created_at?: string
          currency?: string
          failure_code?: string | null
          failure_reason?: string | null
          gateway?: string
          gateway_order_id?: string
          gateway_payment_id?: string | null
          id?: string
          last_event_at?: string | null
          method?: string | null
          mismatch_note?: string | null
          receipt?: string | null
          source?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          verified_at?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "payments_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "admin_abandoned_checkouts"
            referencedColumns: ["checkout_id"]
          },
          {
            foreignKeyName: "payments_checkout_id_fkey"
            columns: ["checkout_id"]
            isOneToOne: false
            referencedRelation: "checkouts"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_hits: {
        Row: {
          hits: number
          key: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          hits?: number
          key: string
          window_start: string
        }
        Update: {
          hits?: number
          key?: string
          window_start?: string
        }
        Relationships: []
      }
      refunds: {
        Row: {
          amount_paise: number
          approved_by: string | null
          cancel_registration: boolean
          created_at: string
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          idempotency_key: string
          payment_id: string
          reason: string
          registration_id: string | null
          requested_by: string | null
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          approved_by?: string | null
          cancel_registration?: boolean
          created_at?: string
          failure_reason?: string | null
          gateway_refund_id?: string | null
          id?: string
          idempotency_key: string
          payment_id: string
          reason: string
          registration_id?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          amount_paise?: number
          approved_by?: string | null
          cancel_registration?: boolean
          created_at?: string
          failure_reason?: string | null
          gateway_refund_id?: string | null
          id?: string
          idempotency_key?: string
          payment_id?: string
          reason?: string
          registration_id?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "admin_abandoned_checkouts"
            referencedColumns: ["payment_id"]
          },
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "coordinator_participants"
            referencedColumns: ["registration_id"]
          },
          {
            foreignKeyName: "refunds_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "event_registrations"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_counters: {
        Row: {
          event_id: string
          last_value: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          last_value?: number
          updated_at?: string
        }
        Update: {
          event_id?: string
          last_value?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "registration_counters_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registration_counters_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          created_at: string
          permission: string
          role: Database["public"]["Enums"]["app_role"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          permission: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Update: {
          created_at?: string
          permission?: string
          role?: Database["public"]["Enums"]["app_role"]
        }
        Relationships: []
      }
      settings: {
        Row: {
          about: NonNullable<Json>
          address: string
          announcement: string | null
          banner_url: string | null
          college_name: string
          college_short_name: string
          contact_email: string
          contact_phone: string
          event_edition: number
          event_end: string | null
          event_name: string
          event_start: string | null
          fee_amount: number
          gaming_fee: number
          hero_eyebrow: string
          id: number
          logo_url: string | null
          max_events: number
          registrations_open: boolean
          seo: NonNullable<Json>
          site_version: number
          social: NonNullable<Json>
          stats: NonNullable<Json>
          tagline: string
          team_fee: number
          updated_at: string
          venue: string
          whatsapp: string
        }
        ComputedFields: never
        Insert: {
          about?: NonNullable<Json>
          address?: string
          announcement?: string | null
          banner_url?: string | null
          college_name?: string
          college_short_name?: string
          contact_email?: string
          contact_phone?: string
          event_edition?: number
          event_end?: string | null
          event_name?: string
          event_start?: string | null
          fee_amount?: number
          gaming_fee?: number
          hero_eyebrow?: string
          id?: number
          logo_url?: string | null
          max_events?: number
          registrations_open?: boolean
          seo?: NonNullable<Json>
          site_version?: number
          social?: NonNullable<Json>
          stats?: NonNullable<Json>
          tagline?: string
          team_fee?: number
          updated_at?: string
          venue?: string
          whatsapp?: string
        }
        Update: {
          about?: NonNullable<Json>
          address?: string
          announcement?: string | null
          banner_url?: string | null
          college_name?: string
          college_short_name?: string
          contact_email?: string
          contact_phone?: string
          event_edition?: number
          event_end?: string | null
          event_name?: string
          event_start?: string | null
          fee_amount?: number
          gaming_fee?: number
          hero_eyebrow?: string
          id?: number
          logo_url?: string | null
          max_events?: number
          registrations_open?: boolean
          seo?: NonNullable<Json>
          site_version?: number
          social?: NonNullable<Json>
          stats?: NonNullable<Json>
          tagline?: string
          team_fee?: number
          updated_at?: string
          venue?: string
          whatsapp?: string
        }
        Relationships: []
      }
      signup_allowlist: {
        Row: {
          created_at: string
          email: string
          note: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          note?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          note?: string | null
        }
        Relationships: []
      }
      staff_invites: {
        Row: {
          claimed_at: string | null
          claimed_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          note: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          note?: string
          role: Database["public"]["Enums"]["app_role"]
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          note?: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      support_queries: {
        Row: {
          assigned_to: string | null
          category: string
          created_at: string
          description: string
          email: string
          event_id: string | null
          id: string
          mobile: string | null
          name: string
          resolved_at: string | null
          status: string
          subject: string
          updated_at: string
          user_id: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          category: string
          created_at?: string
          description: string
          email: string
          event_id?: string | null
          id?: string
          mobile?: string | null
          name: string
          resolved_at?: string | null
          status?: string
          subject: string
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Update: {
          assigned_to?: string | null
          category?: string
          created_at?: string
          description?: string
          email?: string
          event_id?: string | null
          id?: string
          mobile?: string | null
          name?: string
          resolved_at?: string | null
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "support_queries_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_queries_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      support_query_messages: {
        Row: {
          author_id: string | null
          author_type: string
          body: string
          created_at: string
          id: string
          query_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          author_type: string
          body: string
          created_at?: string
          id?: string
          query_id: string
        }
        Update: {
          author_id?: string | null
          author_type?: string
          body?: string
          created_at?: string
          id?: string
          query_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_query_messages_query_id_fkey"
            columns: ["query_id"]
            isOneToOne: false
            referencedRelation: "support_queries"
            referencedColumns: ["id"]
          },
        ]
      }
      team_invites: {
        Row: {
          created_at: string
          id: string
          invitee_id: string
          status: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invitee_id: string
          status?: string
          team_id: string
        }
        Update: {
          created_at?: string
          id?: string
          invitee_id?: string
          status?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_invites_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          confirmed_at: string | null
          created_at: string
          event_id: string
          event_slug: string
          id: string
          leader_id: string
          name: string
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string | null
          created_at?: string
          event_id: string
          event_slug: string
          id?: string
          leader_id: string
          name: string
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          confirmed_at?: string | null
          created_at?: string
          event_id?: string
          event_slug?: string
          id?: string
          leader_id?: string
          name?: string
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "teams_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teams_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teams_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "teams_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["slug"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      admin_abandoned_checkouts: {
        Row: {
          checkout_id: string | null
          checkout_status: string | null
          created_at: string | null
          expires_at: string | null
          gateway_order_id: string | null
          participant_code: string | null
          payment_id: string | null
          payment_status: string | null
          total_paise: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      coordinator_participants: {
        Row: {
          attendance_status: string | null
          branch: string | null
          checked_in_at: string | null
          college: string | null
          created_at: string | null
          event_id: string | null
          event_slug: string | null
          event_title: string | null
          full_name: string | null
          participant_code: string | null
          payment_status: string | null
          registration_id: string | null
          team_id: string | null
          team_name: string | null
          year: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "event_registrations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_registrations_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "event_registrations_event_slug_fkey"
            columns: ["event_slug"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "event_registrations_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      events_public: {
        Row: {
          brief: string | null
          coordinator_email: string | null
          coordinator_name: string | null
          coordinator_phone: string | null
          department: string | null
          description: string | null
          ends_at: string | null
          fee_amount: number | null
          fee_mode: string | null
          flagship: boolean | null
          id: string | null
          image_url: string | null
          is_team: boolean | null
          max_team: number | null
          min_team: number | null
          prize: string | null
          registration_deadline: string | null
          rules: string[] | null
          seats_left: number | null
          seats_total: number | null
          slug: string | null
          sort_order: number | null
          starts_at: string | null
          title: string | null
          type_label: string | null
          venue: string | null
        }
        ComputedFields: never
        Insert: {
          brief?: string | null
          coordinator_email?: never
          coordinator_name?: string | null
          coordinator_phone?: never
          department?: string | null
          description?: string | null
          ends_at?: string | null
          fee_amount?: number | null
          fee_mode?: string | null
          flagship?: boolean | null
          id?: string | null
          image_url?: string | null
          is_team?: boolean | null
          max_team?: number | null
          min_team?: number | null
          prize?: string | null
          registration_deadline?: string | null
          rules?: string[] | null
          seats_left?: never
          seats_total?: number | null
          slug?: string | null
          sort_order?: number | null
          starts_at?: string | null
          title?: string | null
          type_label?: string | null
          venue?: string | null
        }
        Update: {
          brief?: string | null
          coordinator_email?: never
          coordinator_name?: string | null
          coordinator_phone?: never
          department?: string | null
          description?: string | null
          ends_at?: string | null
          fee_amount?: number | null
          fee_mode?: string | null
          flagship?: boolean | null
          id?: string | null
          image_url?: string | null
          is_team?: boolean | null
          max_team?: number | null
          min_team?: number | null
          prize?: string | null
          registration_deadline?: string | null
          rules?: string[] | null
          seats_left?: never
          seats_total?: number | null
          slug?: string | null
          sort_order?: number | null
          starts_at?: string | null
          title?: string | null
          type_label?: string | null
          venue?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "events_department_fkey"
            columns: ["department"]
            isOneToOne: false
            referencedRelation: "event_departments"
            referencedColumns: ["name"]
          },
        ]
      }
      my_announcements: {
        Row: {
          audience: string | null
          body: string | null
          created_at: string | null
          event_id: string | null
          expires_at: string | null
          id: string | null
          publish_at: string | null
          title: string | null
        }
        ComputedFields: never
        Insert: {
          audience?: string | null
          body?: string | null
          created_at?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string | null
          publish_at?: string | null
          title?: string | null
        }
        Update: {
          audience?: string | null
          body?: string | null
          created_at?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string | null
          publish_at?: string | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "announcements_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcements_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      site_settings_public: {
        Row: {
          about: Json | null
          address: string | null
          announcement: string | null
          banner_url: string | null
          college_name: string | null
          college_short_name: string | null
          contact_email: string | null
          contact_phone: string | null
          event_edition: number | null
          event_end: string | null
          event_name: string | null
          event_start: string | null
          fee_amount: number | null
          hero_eyebrow: string | null
          id: number | null
          logo_url: string | null
          max_events: number | null
          registrations_open: boolean | null
          seo: Json | null
          site_version: number | null
          social: Json | null
          stats: Json | null
          tagline: string | null
          updated_at: string | null
          venue: string | null
          whatsapp: string | null
        }
        ComputedFields: never
        Insert: {
          about?: Json | null
          address?: string | null
          announcement?: string | null
          banner_url?: string | null
          college_name?: string | null
          college_short_name?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          event_edition?: number | null
          event_end?: string | null
          event_name?: string | null
          event_start?: string | null
          fee_amount?: number | null
          hero_eyebrow?: string | null
          id?: number | null
          logo_url?: string | null
          max_events?: number | null
          registrations_open?: boolean | null
          seo?: Json | null
          site_version?: number | null
          social?: Json | null
          stats?: Json | null
          tagline?: string | null
          updated_at?: string | null
          venue?: string | null
          whatsapp?: string | null
        }
        Update: {
          about?: Json | null
          address?: string | null
          announcement?: string | null
          banner_url?: string | null
          college_name?: string | null
          college_short_name?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          event_edition?: number | null
          event_end?: string | null
          event_name?: string | null
          event_start?: string | null
          fee_amount?: number | null
          hero_eyebrow?: string | null
          id?: number | null
          logo_url?: string | null
          max_events?: number | null
          registrations_open?: boolean | null
          seo?: Json | null
          site_version?: number | null
          social?: Json | null
          stats?: Json | null
          tagline?: string | null
          updated_at?: string | null
          venue?: string | null
          whatsapp?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      admin_attendance_summary: { Args: { _event?: string }; Returns: Json }
      admin_daily_registrations: { Args: { _days?: number }; Returns: Json }
      admin_export_payments: {
        Args: { _after_id?: string; _filters?: Json; _limit?: number }
        Returns: Json
      }
      admin_export_registrations: {
        Args: { _after_id?: string; _filters?: Json; _limit?: number }
        Returns: Json
      }
      admin_export_students: {
        Args: { _after_id?: string; _filters?: Json; _limit?: number }
        Returns: Json
      }
      admin_list_coordinators: {
        Args: { _filters?: Json; _page?: number; _page_size?: number }
        Returns: Json
      }
      admin_list_payments: {
        Args: {
          _dir?: string
          _filters?: Json
          _page?: number
          _page_size?: number
          _sort?: string
        }
        Returns: Json
      }
      admin_list_queries: {
        Args: {
          _dir?: string
          _filters?: Json
          _page?: number
          _page_size?: number
          _sort?: string
        }
        Returns: Json
      }
      admin_list_registrations: {
        Args: {
          _dir?: string
          _filters?: Json
          _page?: number
          _page_size?: number
          _sort?: string
        }
        Returns: Json
      }
      admin_list_staff: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_list_students: {
        Args: {
          _dir?: string
          _filters?: Json
          _page?: number
          _page_size?: number
          _sort?: string
        }
        Returns: Json
      }
      admin_overview_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_payment_breakdown: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_registrations_by_event: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      attach_payment_order: {
        Args: {
          _amount_paise: number
          _checkout: string
          _gateway_order_id: string
        }
        Returns: string
      }
      attendance_summary: { Args: { _event: string }; Returns: Json }
      cancel_payment: {
        Args: { _gateway_order_id: string; _reason?: string }
        Returns: undefined
      }
      check_can_join: {
        Args: { _event: string; _user: string }
        Returns: undefined
      }
      check_rate_limit: {
        Args: { _key: string; _max: number; _window_seconds: number }
        Returns: number
      }
      claim_notifications: {
        Args: { _limit?: number }
        Returns: {
          attempts: number
          channel: string
          created_at: string
          dedupe_key: string | null
          id: string
          last_error: string | null
          payload: NonNullable<Json>
          scheduled_at: string
          sent_at: string | null
          status: string
          template: string
          to_address: string | null
          updated_at: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_staff_access: {
        Args: { _email: string; _email_verified: boolean; _user: string }
        Returns: Json
      }
      cleanup_rate_limits: { Args: { _older_than?: string }; Returns: number }
      compute_checkout: {
        Args: { _event_ids: string[]; _user: string }
        Returns: Json
      }
      confirm_team: { Args: { _team: string }; Returns: undefined }
      coordinator_event_ids_for: { Args: { _user: string }; Returns: string[] }
      coordinator_list_participants: {
        Args: {
          _event: string
          _filters?: Json
          _page?: number
          _page_size?: number
        }
        Returns: Json
      }
      coordinator_my_events: { Args: Record<PropertyKey, never>; Returns: Json }
      create_checkout: {
        Args: {
          _event_ids: string[]
          _hold_minutes?: number
          _idempotency_key: string
          _user: string
        }
        Returns: Json
      }
      create_coordinator_announcement: {
        Args: {
          _actor: string
          _body: string
          _event_id: string
          _expires_at?: string
          _publish?: boolean
          _title: string
        }
        Returns: string
      }
      create_support_query: {
        Args: {
          _category: string
          _description: string
          _email: string
          _event_id: string
          _mobile: string
          _name: string
          _subject: string
          _user: string
        }
        Returns: string
      }
      create_team: { Args: { _event: string; _name: string }; Returns: string }
      deactivate_staff: {
        Args: { _actor: string; _reason: string; _target: string }
        Returns: undefined
      }
      edit_attendance: {
        Args: {
          _actor: string
          _reason: string
          _registration: string
          _status: string
        }
        Returns: undefined
      }
      enqueue_payment_confirmation_notification: {
        Args: { _payment_id: string }
        Returns: undefined
      }
      escape_like_pattern: { Args: { _val: string }; Returns: string }
      expire_checkouts: { Args: { _limit?: number }; Returns: number }
      fail_payment: {
        Args: { _code?: string; _gateway_order_id: string; _reason: string }
        Returns: undefined
      }
      finalize_attendance_report: {
        Args: { _actor: string; _channel?: string; _event: string }
        Returns: string
      }
      finalize_payment: {
        Args: {
          _amount_paise: number
          _currency: string
          _gateway_order_id: string
          _gateway_payment_id: string
          _method: string
          _source: string
        }
        Returns: Json
      }
      find_stuck_payments: {
        Args: { _limit?: number; _older_than_minutes?: number }
        Returns: {
          amount_paise: number
          checkout_id: string
          created_at: string
          gateway_order_id: string
          payment_id: string
          status: string
          user_id: string
        }[]
      }
      generate_opaque_token: {
        Args: { _len?: number; _prefix?: string }
        Returns: string
      }
      generate_participant_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      generate_verify_code: { Args: { _len?: number }; Returns: string }
      get_my_dashboard: { Args: Record<PropertyKey, never>; Returns: Json }
      has_permission: { Args: { _perm: string }; Returns: boolean }
      has_permission_for: {
        Args: { _perm: string; _user: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_unsafe_text_chars: {
        Args: { _allow_newlines?: boolean; _val: string }
        Returns: boolean
      }
      invite_member: {
        Args: { _code: string; _max: number; _team: string }
        Returns: undefined
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_allowed_public_asset_url: { Args: { _url: string }; Returns: boolean }
      is_assigned_coordinator: { Args: { _event: string }; Returns: boolean }
      is_coordinator_assigned_user: {
        Args: { _event: string; _user: string }
        Returns: boolean
      }
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_team_member: {
        Args: { _team: string; _user: string }
        Returns: boolean
      }
      is_valid_about_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_event_rules: { Args: { _rules: string[] }; Returns: boolean }
      is_valid_seo_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_social_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_stats_jsonb: { Args: { _val: Json }; Returns: boolean }
      issue_certificates: {
        Args: { _actor: string; _event: string; _kind: string }
        Returns: Json
      }
      issue_meal_tokens: {
        Args: { _actor: string; _slot: string }
        Returns: Json
      }
      join_event: { Args: { _event: string }; Returns: undefined }
      leave_event: { Args: { _event: string }; Returns: undefined }
      list_orphan_avatars: {
        Args: { _grace?: string }
        Returns: {
          created_at: string
          name: string
          object_id: string
        }[]
      }
      lookup_participant: {
        Args: { _code: string }
        Returns: {
          full_name: string
          participant_code: string
        }[]
      }
      mark_attendance: {
        Args: {
          _actor: string
          _event: string
          _method?: string
          _pass_token_or_code: string
        }
        Returns: Json
      }
      mark_notification_result: {
        Args: { _error?: string; _id: string; _success: boolean }
        Returns: undefined
      }
      mask_audit_email: { Args: { _email: string }; Returns: string }
      mask_audit_token: { Args: { _val: string }; Returns: string }
      mask_display_name: { Args: { _full_name: string }; Returns: string }
      my_coordinator_event_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      my_invites: {
        Args: Record<PropertyKey, never>
        Returns: {
          event_slug: string
          invite_id: string
          leader_code: string
          leader_name: string
          team_name: string
        }[]
      }
      next_meal_token_serial: { Args: { _slot: string }; Returns: string }
      next_registration_code: { Args: { _event: string }; Returns: string }
      pick_unique_event_prefix: {
        Args: { _exclude_id?: string; _slug: string; _title: string }
        Returns: string
      }
      public_assets_storage_path_prefix: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      purge_old_notifications: {
        Args: { _older_than?: string }
        Returns: number
      }
      purge_rate_limit_hits: { Args: { _older_than?: string }; Returns: number }
      record_payment_event: {
        Args: {
          _event_type: string
          _gateway_event_id: string
          _payload: Json
          _signature_valid: boolean
        }
        Returns: boolean
      }
      reissue_meal_token: {
        Args: {
          _actor: string
          _force?: boolean
          _reason: string
          _token: string
        }
        Returns: Json
      }
      release_job_lock: {
        Args: { _job: string; _owner?: string }
        Returns: boolean
      }
      reply_support_query: {
        Args: {
          _actor: string
          _body: string
          _new_status?: string
          _query: string
        }
        Returns: string
      }
      request_refund: {
        Args: {
          _actor: string
          _amount_paise: number
          _idempotency_key: string
          _payment: string
          _reason: string
          _registration: string
        }
        Returns: string
      }
      respond_invite: {
        Args: { _accept: boolean; _invite: string }
        Returns: undefined
      }
      revoke_certificate: {
        Args: { _actor: string; _cert: string; _reason: string }
        Returns: undefined
      }
      sanitize_audit_value: {
        Args: { _col_name: string; _table_name: string; _val: Json }
        Returns: Json
      }
      sanitize_gateway_payload: { Args: { _val: Json }; Returns: Json }
      save_profile: {
        Args: { _expected_version: number; _payload: Json; _user: string }
        Returns: {
          avatar_path: string
          branch: string
          city: string
          college: string
          course: string
          course_other: string
          email: string
          full_name: string
          gender: string
          participant_code: string
          phone: string
          profile_completed: boolean
          profile_updated_at: string
          profile_version: number
          state: string
          user_id: string
          year: string
        }[]
      }
      seats_left: { Args: { _event: string }; Returns: number }
      set_coordinator_status: {
        Args: {
          _actor: string
          _coordinator: string
          _reason?: string
          _status: string
        }
        Returns: undefined
      }
      set_refund_status: {
        Args: {
          _cancel_registration?: boolean
          _failure_reason?: string
          _gateway_refund_id: string
          _refund_id?: string
          _status: string
        }
        Returns: undefined
      }
      set_staff_role: {
        Args: {
          _actor: string
          _reason: string
          _role: Database["public"]["Enums"]["app_role"]
          _target: string
        }
        Returns: undefined
      }
      team_roster: {
        Args: { _team: string }
        Returns: {
          full_name: string
          participant_code: string
          status: string
        }[]
      }
      team_size_ok: { Args: { _team: string }; Returns: boolean }
      try_lock_job: {
        Args: { _job: string; _owner?: string; _ttl_sec?: number }
        Returns: boolean
      }
      use_meal_token: {
        Args: { _actor: string; _secret: string }
        Returns: Json
      }
      verify_certificate: { Args: { _verify_code: string }; Returns: Json }
      verify_meal_token: { Args: { _verify_code: string }; Returns: Json }
      verify_pass: { Args: { _token: string }; Returns: Json }
    }
    Enums: {
      app_role:
        | "admin"
        | "user"
        | "super_admin"
        | "finance"
        | "viewer"
        | "coordinator"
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
  public: {
    Enums: {
      app_role: [
        "admin",
        "user",
        "super_admin",
        "finance",
        "viewer",
        "coordinator",
      ],
    },
  },
} as const
