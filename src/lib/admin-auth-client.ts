import { adminClient } from "@/lib/admin-client";
import { mapStaffAuthErrorMessage } from "@/lib/staff-auth-errors";
import { signInStaffWithPassword } from "@/lib/staff-login.functions";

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
 * Authenticates an organiser, coordinator, or team member through the rate-limited
 * server proxy and persists the resulting session strictly in the isolated
 * `adminClient` (`sessionStorage`), never touching student sessions.
 */
export async function signInOrganiserWithPassword(params: {
  email: string;
  password: string;
  turnstileToken?: string | null;
}): Promise<OrganiserSignInOutcome> {
  const trimmedEmail = params.email.trim();
  const deviceId = getOrCreateStaffDeviceId();

  const loginRes = await signInStaffWithPassword({
    data: {
      email: trimmedEmail,
      password: params.password,
      deviceId,
      turnstileToken: params.turnstileToken ?? null,
    },
  });

  if (!loginRes.ok) {
    throw new Error(loginRes.message);
  }

  const sessionRes = await adminClient.auth.setSession({
    access_token: loginRes.accessToken,
    refresh_token: loginRes.refreshToken,
  });
  if (sessionRes.error) {
    throw new Error("Could not establish organiser session. Please try again.");
  }

  let verifiedUser = sessionRes.data.user ?? sessionRes.data.session?.user ?? null;
  if (!verifiedUser) {
    const { data: verified } = await adminClient.auth.getUser();
    verifiedUser = verified.user ?? null;
  }
  if (!verifiedUser) {
    throw new Error("Incorrect email or password. Please try again.");
  }

  const serverRoles = Array.isArray(loginRes.roles) ? loginRes.roles : null;
  if (serverRoles && serverRoles.length > 0) {
    const hasAdmin = serverRoles.includes("admin") || serverRoles.includes("super_admin");
    const isCoordOnly = serverRoles.length === 1 && serverRoles[0] === "coordinator";
    if (isCoordOnly && !hasAdmin && loginRes.coordinatorStatus !== "active") {
      await adminClient.auth.signOut();
      throw new Error(
        loginRes.coordinatorStatus === "disabled"
          ? "Account disabled: your coordinator access has been deactivated by an administrator."
          : "Coordinator account not yet active. Please contact a Super Admin to activate your access.",
      );
    }
  } else {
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
        _user_id: verifiedUser.id,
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
  }

  if (loginRes.hasVerifiedMfa !== false) {
    const aal = await adminClient.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") {
      const factorsRes = await adminClient.auth.mfa.listFactors();
      const verifiedTotp = factorsRes.data?.totp?.find((f) => f.status === "verified");
      if (verifiedTotp) {
        return { status: "mfa_required", factorId: verifiedTotp.id };
      }
    }
  }

  const appMeta = (verifiedUser.app_metadata ?? {}) as Record<string, unknown>;
  return {
    status: "signed_in",
    mustChangePassword: Boolean(
      loginRes.mustChangePassword || appMeta["must_change_password"] === true,
    ),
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
