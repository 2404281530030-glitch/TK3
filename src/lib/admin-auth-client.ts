import { adminClient } from "@/lib/admin-client";
import { mapStaffAuthErrorMessage } from "@/lib/staff-auth-errors";
import { trackStaffLoginRateLimit } from "@/lib/staff-login.functions";

export { mapStaffAuthErrorMessage };

export type OrganiserSignInOutcome =
  | { status: "signed_in"; mustChangePassword: boolean }
  | { status: "mfa_required"; factorId: string };

const STAFF_DEVICE_STORAGE_KEY = "tk3-staff-device-id";

function getOrCreateStaffDeviceId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    const existing = window.localStorage.getItem(STAFF_DEVICE_STORAGE_KEY);
    if (existing && existing.length >= 8 && existing.length <= 64) {
      return existing;
    }
    const created =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID()
        : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(STAFF_DEVICE_STORAGE_KEY, created);
    return created;
  } catch {
    return "web";
  }
}

/**
 * Authenticates an organiser, coordinator, or team member against the isolated
 * `adminClient` storage key (`techkriti-organiser-session`) and verifies a valid
 * database staff/admin role before permitting access. Student sessions are never touched.
 */
export async function signInOrganiserWithPassword(params: {
  email: string;
  password: string;
  turnstileToken?: string | null;
}): Promise<OrganiserSignInOutcome> {
  const trimmedEmail = params.email.trim();
  const deviceId = getOrCreateStaffDeviceId();

  const preflight = await trackStaffLoginRateLimit({
    data: { email: trimmedEmail, deviceId, mode: "preflight" },
  }).catch(() => ({ allowed: true as const }));

  if (!preflight.allowed) {
    throw new Error(
      `Too many sign-in attempts for this account/device. Try again in ${preflight.retryAfterSeconds}s.`,
    );
  }

  const payload: {
    email: string;
    password: string;
    options?: { captchaToken: string };
  } = {
    email: trimmedEmail,
    password: params.password,
  };
  if (params.turnstileToken && params.turnstileToken !== "__manual_tick__") {
    payload.options = { captchaToken: params.turnstileToken };
  }

  const result = await adminClient.auth.signInWithPassword(payload);
  if (result.error) {
    const authErrMeta = {
      message: result.error.message,
      code: (result.error as { code?: string }).code,
      status: result.error.status,
    };
    const isCredentialFailure =
      authErrMeta.code === "invalid_credentials" ||
      result.error.message.toLowerCase().includes("invalid login credentials");

    if (isCredentialFailure) {
      const failTrack = await trackStaffLoginRateLimit({
        data: { email: trimmedEmail, deviceId, mode: "failure" },
      }).catch(() => ({ allowed: true as const }));
      if (!failTrack.allowed) {
        throw new Error(
          `Too many failed attempts. Wait ${failTrack.retryAfterSeconds}s before trying again.`,
        );
      }
    }
    throw new Error(mapStaffAuthErrorMessage(authErrMeta));
  }

  const { data: verified } = await adminClient.auth.getUser();
  if (!verified.user) {
    throw new Error("Incorrect email or password. Please try again.");
  }

  const stateRes = await (
    adminClient as unknown as {
      rpc: (fn: string) => Promise<{
        data: {
          hasStaffRole?: boolean;
          roles?: string[];
          coordinatorStatus?: string | null;
        } | null;
        error: { message: string } | null;
      }>;
    }
  ).rpc("my_staff_access_state");

  if (!stateRes.error && stateRes.data) {
    const s = stateRes.data;
    const roles = Array.isArray(s.roles) ? s.roles : [];
    const hasAdmin = roles.includes("admin") || roles.includes("super_admin");
    const isCoordOnly = roles.length === 1 && roles[0] === "coordinator";

    if (!s.hasStaffRole || roles.length === 0) {
      await adminClient.auth.signOut();
      throw new Error(
        "Access denied: this account does not have organiser or coordinator permissions.",
      );
    }

    if (isCoordOnly && !hasAdmin) {
      if (s.coordinatorStatus === "disabled") {
        await adminClient.auth.signOut();
        throw new Error(
          "Account disabled: your coordinator access has been deactivated by an administrator.",
        );
      }
      if (s.coordinatorStatus !== "active") {
        await adminClient.auth.signOut();
        throw new Error(
          "Coordinator account not yet active. Please contact a Super Admin to activate your access.",
        );
      }
    }
  } else {
    // Backwards-compatible check when pre-0031 DB lacks my_staff_access_state()
    const role = await adminClient.rpc("has_role", {
      _user_id: verified.user.id,
      _role: "admin",
    });
    const staff = role.data
      ? { data: true, error: null }
      : await (
          adminClient as unknown as {
            rpc: (fn: string) => Promise<{ data: boolean | null; error: unknown }>;
          }
        ).rpc("is_staff");

    if (!role.data && !staff.data) {
      await adminClient.auth.signOut();
      throw new Error(
        "Access denied: this email does not have organiser or coordinator permissions.",
      );
    }
  }

  const aal = await adminClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") {
    const factorsRes = await adminClient.auth.mfa.listFactors();
    const verifiedTotp = factorsRes.data?.totp?.find((f) => f.status === "verified");
    if (verifiedTotp) {
      return { status: "mfa_required", factorId: verifiedTotp.id };
    }
  }

  const appMeta = (verified.user.app_metadata ?? {}) as Record<string, unknown>;
  return {
    status: "signed_in",
    mustChangePassword: appMeta["must_change_password"] === true,
  };
}

/**
 * Completes a pending TOTP 2FA verification challenge on the isolated organiser client.
 */
export async function verifyOrganiserMfaFactor(params: {
  factorId: string;
  code: string;
}): Promise<void> {
  const challenge = await adminClient.auth.mfa.challenge({
    factorId: params.factorId,
  });
  if (challenge.error || !challenge.data) {
    throw new Error(challenge.error?.message ?? "Could not start 2FA challenge.");
  }

  const verifyRes = await adminClient.auth.mfa.verify({
    factorId: params.factorId,
    challengeId: challenge.data.id,
    code: params.code.trim(),
  });
  if (verifyRes.error) {
    throw new Error("Invalid 6-digit authenticator code.");
  }
}
