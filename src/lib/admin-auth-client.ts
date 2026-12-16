import { adminClient } from "@/lib/admin-client";

export type OrganiserSignInOutcome =
  { status: "signed_in" } | { status: "mfa_required"; factorId: string };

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
  const payload: {
    email: string;
    password: string;
    options?: { captchaToken: string };
  } = {
    email: params.email.trim(),
    password: params.password,
  };
  if (params.turnstileToken && params.turnstileToken !== "__manual_tick__") {
    payload.options = { captchaToken: params.turnstileToken };
  }

  const result = await adminClient.auth.signInWithPassword(payload);
  if (result.error) {
    throw new Error("Incorrect email or password. Please try again.");
  }

  const { data: verified } = await adminClient.auth.getUser();
  if (!verified.user) {
    throw new Error("Incorrect email or password. Please try again.");
  }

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

  const aal = await adminClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") {
    const factorsRes = await adminClient.auth.mfa.listFactors();
    const verifiedTotp = factorsRes.data?.totp?.find((f) => f.status === "verified");
    if (verifiedTotp) {
      return { status: "mfa_required", factorId: verifiedTotp.id };
    }
  }

  return { status: "signed_in" };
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
