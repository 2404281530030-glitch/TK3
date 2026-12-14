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
          created_at: string
          event_slug: string
          id: string
          team_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_slug: string
          id?: string
          team_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          event_slug?: string
          id?: string
          team_id?: string | null
          user_id?: string
        }
        Relationships: [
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
      events: {
        Row: {
          admin_notes: string
          brief: string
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
          created_at: string
          event_slug: string
          id: string
          leader_id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_slug: string
          id?: string
          leader_id: string
          name: string
        }
        Update: {
          created_at?: string
          event_slug?: string
          id?: string
          leader_id?: string
          name?: string
        }
        Relationships: [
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
      check_can_join: {
        Args: { _event: string; _user: string }
        Returns: undefined
      }
      check_rate_limit: {
        Args: { _key: string; _max: number; _window_seconds: number }
        Returns: number
      }
      cleanup_rate_limits: { Args: { _older_than?: string }; Returns: number }
      create_team: { Args: { _event: string; _name: string }; Returns: string }
      generate_participant_code: {
        Args: Record<PropertyKey, never>
        Returns: string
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
      is_allowed_public_asset_url: { Args: { _url: string }; Returns: boolean }
      is_team_member: {
        Args: { _team: string; _user: string }
        Returns: boolean
      }
      is_valid_about_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_event_rules: { Args: { _rules: string[] }; Returns: boolean }
      is_valid_seo_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_social_jsonb: { Args: { _val: Json }; Returns: boolean }
      is_valid_stats_jsonb: { Args: { _val: Json }; Returns: boolean }
      join_event: { Args: { _event: string }; Returns: undefined }
      leave_event: { Args: { _event: string }; Returns: undefined }
      lookup_participant: {
        Args: { _code: string }
        Returns: {
          full_name: string
          participant_code: string
        }[]
      }
      mask_audit_email: { Args: { _email: string }; Returns: string }
      mask_audit_token: { Args: { _val: string }; Returns: string }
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
      public_assets_storage_path_prefix: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      respond_invite: {
        Args: { _accept: boolean; _invite: string }
        Returns: undefined
      }
      sanitize_audit_value: {
        Args: { _col_name: string; _table_name: string; _val: Json }
        Returns: Json
      }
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
      team_roster: {
        Args: { _team: string }
        Returns: {
          full_name: string
          participant_code: string
          status: string
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "user"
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
      app_role: ["admin", "user"],
    },
  },
} as const
