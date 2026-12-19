import type { PostgrestError } from "@supabase/supabase-js";
import type { CourseOption, YearOption, GenderValue } from "@/config/profile-options-types";

export interface ParticipantProfileRow {
  user_id: string;
  participant_code: string;
  full_name: string;
  email: string;
  phone: string;
  college: string;
  course: CourseOption | "";
  course_other: string;
  branch: string;
  year: YearOption | "";
  semester?: string;
  roll_no?: string;
  gender: GenderValue | null;
  city: string;
  state: string | null;
  avatar_path: string | null;
  profile_completed: boolean;
  profile_version: number;
  profile_updated_at: string | null;
  payment_status: string;
  amount_paid: number;
  paid_at?: string | null;
  razorpay_order_id: string | null;
  razorpay_payment_id?: string | null;
}

export interface ParticipantProfile extends ParticipantProfileRow {
  avatarUrl: string | null;
}

export const PROFILE_SELECT_COLUMNS = [
  "user_id",
  "participant_code",
  "full_name",
  "email",
  "phone",
  "college",
  "course",
  "course_other",
  "branch",
  "year",
  "semester",
  "roll_no",
  "gender",
  "city",
  "state",
  "avatar_path",
  "profile_completed",
  "profile_version",
  "profile_updated_at",
  "payment_status",
  "amount_paid",
  "paid_at",
  "razorpay_order_id",
  "razorpay_payment_id",
].join(", ");

export type DynamicQueryResult<T> = Promise<{
  data: T | null;
  error: PostgrestError | null;
}>;

/**
 * Helper typing bridge for Day 3 columns/RPCs before `supabase gen types` is re-run
 * after applying migrations 0003–0005 on dev. Generated `src/integrations/supabase/*`
 * files remain unmodified.
 */
export function asExtendedRpc(client: unknown) {
  return client as {
    rpc: <T>(fn: string, args: Record<string, unknown>) => DynamicQueryResult<T>;
  };
}

export function asExtendedParticipantsQuery(client: unknown) {
  return client as {
    from: (table: "participants") => {
      select: (columns: string) => {
        eq: (
          column: string,
          value: string,
        ) => {
          single: <T>() => DynamicQueryResult<T>;
        };
      };
      update: (values: Record<string, unknown>) => {
        eq: (column: string, value: string) => DynamicQueryResult<unknown>;
      };
    };
  };
}
