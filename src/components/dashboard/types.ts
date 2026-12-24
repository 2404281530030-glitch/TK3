import type { ParticipantProfile } from "@/lib/supabase-extended";

export type Participant = ParticipantProfile;

export interface PassCapabilities {
  hasBasePass: boolean;
  paidEventIds: string[];
  paidEventSlugs: string[];
}

export type Reg = {
  id: string;
  event_slug: string;
  team_id: string | null;
};

export type Team = {
  id: string;
  name: string;
  event_slug: string;
  leader_id: string;
  is_finalized?: boolean;
  finalized_at?: string | null;
};

export type Invite = {
  invite_id: string;
  team_name: string;
  event_slug: string;
  leader_name: string;
  leader_code: string;
};

export type Roster = {
  participant_code: string;
  full_name: string;
  status: string;
};

export type DashboardSettings = {
  fee_amount: number;
  max_events: number;
  registrations_open: boolean;
  announcement: string | null;
};
