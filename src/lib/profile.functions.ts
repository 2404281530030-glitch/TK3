import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AppError, SERVER_NOT_CONFIGURED_MESSAGE, serializeServerError } from "@/lib/errors";
import { detectImageSignature } from "@/lib/file-signature";
import { getSupabaseAdminSafe } from "@/lib/server-env";
import { saveProfileRequestSchema } from "@/lib/validation/profile";
import {
  asExtendedParticipantsQuery,
  asExtendedRpc,
  PROFILE_SELECT_COLUMNS,
  type ParticipantProfile,
  type ParticipantProfileRow,
} from "@/lib/supabase-extended";

const AVATAR_SIGNED_URL_TTL_SECONDS = 3600;
const MAX_AVATAR_BYTES = 1_048_576; // 1 MB
const CONFIRM_AVATAR_PATH_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:webp|jpg|jpeg|png)$/i;

export type SaveProfileResult =
  | { ok: true; profile: ParticipantProfile }
  | { ok: false; code: "VALIDATION_ERROR"; message: string; fieldErrors?: Record<string, string> }
  | { ok: false; code: "VERSION_CONFLICT"; message: string; latest: ParticipantProfile }
  | { ok: false; code: "RATE_LIMITED"; message: string; retryAfterSeconds: number }
  | { ok: false; code: "SERVER_NOT_CONFIGURED" | "INTERNAL_ERROR"; message: string };

export type ConfirmAvatarResult =
  | { ok: true; avatarPath: string; signedUrl: string }
  | { ok: false; code: "RATE_LIMITED"; message: string; retryAfterSeconds: number }
  | {
      ok: false;
      code: "INVALID_FILE" | "NOT_FOUND" | "SERVER_NOT_CONFIGURED" | "INTERNAL_ERROR";
      message: string;
    };

function parseRateLimitSeconds(message: string): number | null {
  const match = /rate_limited:(\d+)/i.exec(message);
  if (!match) return null;
  return Math.max(1, Number(match[1]) || 60);
}

async function signAvatarAdmin(
  adminClient: {
    storage: {
      from: (bucket: string) => {
        createSignedUrl: (
          path: string,
          expiresIn: number,
        ) => Promise<{ data: { signedUrl: string } | null; error: unknown }>;
      };
    };
  },
  avatarPath: string | null,
): Promise<string | null> {
  if (!avatarPath) return null;
  const { data, error } = await adminClient.storage
    .from("avatars")
    .createSignedUrl(avatarPath, AVATAR_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export const saveProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => {
    const parsed = saveProfileRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return { valid: false as const, issues: parsed.error.issues };
    }
    return { valid: true as const, value: parsed.data };
  })
  .handler(async ({ data: input, context }): Promise<SaveProfileResult> => {
    if (!input.valid) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of input.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
      }
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Please check the highlighted profile fields.",
        fieldErrors,
      };
    }

    const { userId } = context;
    const payload = input.value;
    let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
    try {
      supabaseAdmin = await getSupabaseAdminSafe();
    } catch (err) {
      const serialized = serializeServerError(
        err,
        "Could not save your profile right now. Please try again.",
      );
      return {
        ok: false,
        code:
          serialized.code === "SERVER_NOT_CONFIGURED" ? "SERVER_NOT_CONFIGURED" : "INTERNAL_ERROR",
        message:
          serialized.code === "SERVER_NOT_CONFIGURED"
            ? SERVER_NOT_CONFIGURED_MESSAGE
            : serialized.message,
      };
    }
    const rpcClient = asExtendedRpc(supabaseAdmin);

    // Rate-limit profile writes per user (20 per 10 minutes)
    const rateRes = await rpcClient.rpc<number>("check_rate_limit", {
      _key: `profile_save:${userId}`,
      _max: 20,
      _window_seconds: 600,
    });
    if (rateRes.error) {
      const retryAfter = parseRateLimitSeconds(rateRes.error.message);
      if (retryAfter !== null) {
        return {
          ok: false,
          code: "RATE_LIMITED",
          message: `Too many profile updates. Try again in ${retryAfter}s.`,
          retryAfterSeconds: retryAfter,
        };
      }
      console.error("[saveProfile] rate-limit check failed", { code: rateRes.error.code });
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Could not save your profile right now. Please try again.",
      };
    }

    const allowListedPayload = {
      fullName: payload.fullName,
      mobile: payload.mobile,
      college: payload.college,
      course: payload.course,
      courseOther: payload.course === "Other" ? payload.courseOther : "",
      branch: payload.branch,
      year: payload.year,
      semester: payload.semester ?? "",
      rollNo: payload.rollNo ?? "",
      gender: payload.gender ?? "",
      city: payload.city,
      state: payload.state,
    };

    const saveRes = await rpcClient.rpc<ParticipantProfileRow[]>("save_profile", {
      _user: userId,
      _payload: allowListedPayload,
      _expected_version: payload.expectedVersion,
    });

    if (saveRes.error) {
      const msg = saveRes.error.message ?? "";
      if (msg.includes("version_conflict")) {
        const latestRes = await asExtendedParticipantsQuery(supabaseAdmin)
          .from("participants")
          .select(PROFILE_SELECT_COLUMNS)
          .eq("user_id", userId)
          .single<ParticipantProfileRow>();

        if (latestRes.data) {
          const avatarUrl = await signAvatarAdmin(supabaseAdmin, latestRes.data.avatar_path);
          return {
            ok: false,
            code: "VERSION_CONFLICT",
            message: "Your profile was updated elsewhere.",
            latest: { ...latestRes.data, avatarUrl },
          };
        }
      }

      console.error("[saveProfile] save_profile RPC failed", { code: saveRes.error.code });
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Could not save your profile right now. Please try again.",
      };
    }

    const updated = Array.isArray(saveRes.data) ? saveRes.data[0] : saveRes.data;
    if (!updated) {
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Profile update returned no record.",
      };
    }

    // Re-read full row projection for payment fields alongside updated profile fields
    const fullRes = await asExtendedParticipantsQuery(supabaseAdmin)
      .from("participants")
      .select(PROFILE_SELECT_COLUMNS)
      .eq("user_id", userId)
      .single<ParticipantProfileRow>();

    const finalRow = fullRes.data ?? {
      ...updated,
      payment_status: "pending",
      amount_paid: 0,
      razorpay_order_id: null,
      razorpay_payment_id: null,
    };
    const avatarUrl = await signAvatarAdmin(supabaseAdmin, finalRow.avatar_path);

    return {
      ok: true,
      profile: { ...finalRow, avatarUrl },
    };
  });

const confirmAvatarSchema = z
  .object({
    path: z.string().trim().min(10).max(160),
  })
  .strict();

export const confirmAvatar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => {
    const parsed = confirmAvatarSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  })
  .handler(async ({ data, context }): Promise<ConfirmAvatarResult> => {
    const { userId } = context;

    if (
      !data ||
      !CONFIRM_AVATAR_PATH_RE.test(data.path) ||
      !data.path.toLowerCase().startsWith(`${userId.toLowerCase()}/`) ||
      data.path.includes("..")
    ) {
      return {
        ok: false,
        code: "INVALID_FILE",
        message: "Invalid photo path.",
      };
    }

    let supabaseAdmin: Awaited<ReturnType<typeof getSupabaseAdminSafe>>;
    try {
      supabaseAdmin = await getSupabaseAdminSafe();
    } catch (err) {
      if (err instanceof AppError && err.code === "SERVER_NOT_CONFIGURED") {
        return {
          ok: false,
          code: "SERVER_NOT_CONFIGURED",
          message: SERVER_NOT_CONFIGURED_MESSAGE,
        };
      }
      const serialized = serializeServerError(
        err,
        "Could not verify photo upload. Please try again.",
      );
      return {
        ok: false,
        code:
          serialized.code === "SERVER_NOT_CONFIGURED" ? "SERVER_NOT_CONFIGURED" : "INTERNAL_ERROR",
        message: serialized.message,
      };
    }
    const rpcClient = asExtendedRpc(supabaseAdmin);

    const rateRes = await rpcClient.rpc<number>("check_rate_limit", {
      _key: `avatar_confirm:${userId}`,
      _max: 5,
      _window_seconds: 600,
    });
    if (rateRes.error) {
      const retryAfter = parseRateLimitSeconds(rateRes.error.message);
      if (retryAfter !== null) {
        return {
          ok: false,
          code: "RATE_LIMITED",
          message: `Too many photo uploads. Try again in ${retryAfter}s.`,
          retryAfterSeconds: retryAfter,
        };
      }
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Could not verify photo upload. Please try again.",
      };
    }

    const storageBucket = supabaseAdmin.storage.from("avatars");
    const downloadRes = await storageBucket.download(data.path);
    if (downloadRes.error || !downloadRes.data) {
      return {
        ok: false,
        code: "NOT_FOUND",
        message: "Uploaded photo could not be found. Please retry.",
      };
    }

    const bytes = new Uint8Array(await downloadRes.data.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_AVATAR_BYTES) {
      await storageBucket.remove([data.path]).catch(() => {});
      return {
        ok: false,
        code: "INVALID_FILE",
        message: "Photo must be smaller than 1 MB.",
      };
    }

    const detectedMime = detectImageSignature(bytes.subarray(0, 512));
    if (!detectedMime) {
      await storageBucket.remove([data.path]).catch(() => {});
      return {
        ok: false,
        code: "INVALID_FILE",
        message: "Uploaded file is not a valid WebP, JPEG, or PNG photo.",
      };
    }

    const existingRes = await asExtendedParticipantsQuery(supabaseAdmin)
      .from("participants")
      .select("avatar_path")
      .eq("user_id", userId)
      .single<{ avatar_path: string | null }>();
    const previousAvatarPath = existingRes.data?.avatar_path ?? null;

    const updateRes = await asExtendedParticipantsQuery(supabaseAdmin)
      .from("participants")
      .update({
        avatar_path: data.path,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId);

    if (updateRes.error) {
      await storageBucket.remove([data.path]).catch(() => {});
      console.error("[confirmAvatar] DB update failed", { code: updateRes.error.code });
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Could not save profile photo.",
      };
    }

    if (
      previousAvatarPath &&
      previousAvatarPath !== data.path &&
      previousAvatarPath.startsWith(`${userId}/`)
    ) {
      await storageBucket.remove([previousAvatarPath]).catch(() => {});
    }

    const signedUrl = await signAvatarAdmin(supabaseAdmin, data.path);
    if (!signedUrl) {
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Photo saved, but preview URL could not be generated.",
      };
    }

    return {
      ok: true,
      avatarPath: data.path,
      signedUrl,
    };
  });
