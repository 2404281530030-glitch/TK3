import { supabase } from "@/integrations/supabase/client";
import {
  asExtendedParticipantsQuery,
  PROFILE_SELECT_COLUMNS,
  type ParticipantProfile,
  type ParticipantProfileRow,
} from "@/lib/supabase-extended";

export const AVATAR_SIGNED_URL_TTL_SECONDS = 3600;

export async function createSignedAvatarUrl(avatarPath: string | null): Promise<string | null> {
  if (!avatarPath) return null;
  const { data, error } = await supabase.storage
    .from("avatars")
    .createSignedUrl(avatarPath, AVATAR_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/**
 * Direct authenticated RLS read path for the signed-in participant's profile.
 * Never selects "*"; requests only needed columns and pairs with a 1-hour signed avatar URL.
 */
export async function getMyProfile(userId?: string): Promise<ParticipantProfile | null> {
  let uid = userId;
  if (!uid) {
    const { data: userData, error } = await supabase.auth.getUser();
    if (error || !userData.user) return null;
    uid = userData.user.id;
  }

  const { data, error } = await asExtendedParticipantsQuery(supabase)
    .from("participants")
    .select(PROFILE_SELECT_COLUMNS)
    .eq("user_id", uid)
    .single<ParticipantProfileRow>();

  if (error || !data) return null;

  const avatarUrl = await createSignedAvatarUrl(data.avatar_path);
  return { ...data, avatarUrl };
}

/**
 * Fetches lightweight completion state for banners and registration gates.
 */
export async function getMyProfileGateState(userId: string): Promise<{
  profileCompleted: boolean;
  fullName: string;
  participantCode: string | null;
} | null> {
  const { data, error } = await asExtendedParticipantsQuery(supabase)
    .from("participants")
    .select("profile_completed, full_name, participant_code")
    .eq("user_id", userId)
    .single<{
      profile_completed: boolean;
      full_name: string;
      participant_code: string | null;
    }>();

  if (error || !data) return null;
  return {
    profileCompleted: Boolean(data.profile_completed),
    fullName: data.full_name ?? "",
    participantCode: data.participant_code ?? null,
  };
}
