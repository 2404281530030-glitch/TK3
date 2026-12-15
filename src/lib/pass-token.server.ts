import { createHmac, timingSafeEqual } from "crypto";

export const PASS_TOKEN_PREFIX = "TKPASS1";
export const PASS_TOKEN_VERSION = 1;
export const PASS_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const PASS_TOKEN_KEY_DOMAIN = "techkriti-gate-pass-signing-key-v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PARTICIPANT_CODE_RE = /^TK3-[A-Z0-9]{4,16}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface PassTokenPayload {
  v: number;
  uid: string;
  code: string;
  iat: number;
  exp: number;
}

export interface PassSignInput {
  userId: string;
  participantCode: string;
}

export interface PassTokenIssueOptions {
  nowMs?: number;
  ttlMs?: number;
  signingRootSecret?: string;
}

export interface PassTokenVerifyOptions {
  nowMs?: number;
  signingRootSecret?: string;
}

export type VerifyPassTokenResult =
  | { ok: true; payload: PassTokenPayload }
  | {
      ok: false;
      reason: "invalid_format" | "invalid_signature" | "unsupported_version" | "expired";
    };

export type VerifyGatePassResult =
  | {
      ok: true;
      payload: PassTokenPayload;
      participant: {
        user_id: string;
        participant_code: string;
        full_name: string;
        payment_status: "paid";
        amount_paid: number;
      };
    }
  | {
      ok: false;
      reason:
        | "invalid_format"
        | "invalid_signature"
        | "unsupported_version"
        | "expired"
        | "not_found"
        | "unpaid"
        | "code_mismatch";
    };

export interface PassParticipantReader {
  from: (table: "participants") => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        single: <T>() => Promise<{ data: T | null; error: { message: string } | null }>;
      };
    };
  };
}

function getRootServiceRoleKey(override?: string): string {
  const root = (override ?? process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "").trim();
  if (!root) {
    throw new Error("Pass signing is unavailable: server credentials are not configured.");
  }
  return root;
}

/**
 * Derives a dedicated HMAC signing key from SUPABASE_SERVICE_ROLE_KEY via domain separation.
 * Neither the root key nor the derived key ever leaves the server.
 */
function derivePassSigningKey(rootSecret: string): Buffer {
  return createHmac("sha256", rootSecret).update(PASS_TOKEN_KEY_DOMAIN, "utf8").digest();
}

function isValidPayloadFields(
  raw: unknown,
): raw is { v: number; uid: string; code: string; iat: number; exp: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj["v"] === "number" &&
    Number.isInteger(obj["v"]) &&
    typeof obj["uid"] === "string" &&
    UUID_RE.test(obj["uid"]) &&
    typeof obj["code"] === "string" &&
    PARTICIPANT_CODE_RE.test(obj["code"]) &&
    typeof obj["iat"] === "number" &&
    Number.isSafeInteger(obj["iat"]) &&
    typeof obj["exp"] === "number" &&
    Number.isSafeInteger(obj["exp"]) &&
    obj["exp"] > obj["iat"]
  );
}

export function signPassToken(
  input: PassSignInput,
  options: PassTokenIssueOptions = {},
): { token: string; payload: PassTokenPayload } {
  const uid = input.userId.trim();
  const code = input.participantCode.trim().toUpperCase();

  if (!UUID_RE.test(uid)) {
    throw new Error("Invalid participant user ID");
  }
  if (!PARTICIPANT_CODE_RE.test(code)) {
    throw new Error("Invalid participant code");
  }

  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? PASS_TOKEN_TTL_MS;
  if (!Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("Invalid token timing parameters");
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + Math.max(1, Math.floor(ttlMs / 1000));
  const payload: PassTokenPayload = {
    v: PASS_TOKEN_VERSION,
    uid,
    code,
    iat,
    exp,
  };

  const derivedKey = derivePassSigningKey(getRootServiceRoleKey(options.signingRootSecret));
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `${PASS_TOKEN_PREFIX}.${encodedPayload}`;
  const signature = createHmac("sha256", derivedKey)
    .update(signingInput, "utf8")
    .digest("base64url");

  return {
    token: `${signingInput}.${signature}`,
    payload,
  };
}

export function verifyPassToken(
  rawToken: string,
  options: PassTokenVerifyOptions = {},
): VerifyPassTokenResult {
  if (typeof rawToken !== "string" || rawToken.length === 0 || rawToken.length > 512) {
    return { ok: false, reason: "invalid_format" };
  }

  const parts = rawToken.trim().split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "invalid_format" };
  }

  const [prefix, encodedPayload, sigB64] = parts;
  if (
    prefix !== PASS_TOKEN_PREFIX ||
    !encodedPayload ||
    !sigB64 ||
    !B64URL_RE.test(encodedPayload) ||
    !B64URL_RE.test(sigB64)
  ) {
    return { ok: false, reason: "invalid_format" };
  }

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, "base64url");
  } catch {
    return { ok: false, reason: "invalid_format" };
  }
  if (actualSig.length !== 32) {
    return { ok: false, reason: "invalid_signature" };
  }

  const derivedKey = derivePassSigningKey(getRootServiceRoleKey(options.signingRootSecret));
  const signingInput = `${prefix}.${encodedPayload}`;
  const expectedSig = createHmac("sha256", derivedKey).update(signingInput, "utf8").digest();

  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    return { ok: false, reason: "invalid_signature" };
  }

  let parsed: unknown;
  try {
    const jsonText = Buffer.from(encodedPayload, "base64url").toString("utf8");
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, reason: "invalid_format" };
  }

  if (!isValidPayloadFields(parsed)) {
    return { ok: false, reason: "invalid_format" };
  }

  if (parsed.v !== PASS_TOKEN_VERSION) {
    return { ok: false, reason: "unsupported_version" };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (nowSec >= parsed.exp) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, payload: parsed };
}

export async function issuePassTokenForUser(
  supabase: unknown,
  userId: string,
  options: PassTokenIssueOptions = {},
): Promise<{ ok: true; token: string; issuedAt: string; expiresAt: string }> {
  const client = supabase as PassParticipantReader;
  const { data: me, error } = await client
    .from("participants")
    .select("user_id, participant_code, payment_status")
    .eq("user_id", userId)
    .single<{ user_id: string; participant_code: string; payment_status: string }>();

  if (error || !me) {
    throw new Error("Participant profile not found.");
  }

  if (me.payment_status !== "paid") {
    throw new Error("Complete registration payment to unlock your festival pass QR.");
  }

  const { token, payload } = signPassToken(
    { userId: me.user_id, participantCode: me.participant_code },
    options,
  );

  return {
    ok: true,
    token,
    issuedAt: new Date(payload.iat * 1000).toISOString(),
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

/**
 * Server-side gate verification: validates HMAC signature, version, expiry,
 * and confirms live `payment_status === "paid"` in the database.
 * Never treats `participant_code` alone as proof of admission.
 */
export async function verifyGatePassToken(
  rawToken: string,
  options: PassTokenVerifyOptions & { adminClient?: unknown } = {},
): Promise<VerifyGatePassResult> {
  const verified = verifyPassToken(rawToken, options);
  if (!verified.ok) {
    return verified;
  }

  const reader = (options.adminClient ??
    (await import("@/integrations/supabase/client.server")).supabaseAdmin) as PassParticipantReader;

  const { data: participant, error } = await reader
    .from("participants")
    .select("user_id, participant_code, full_name, payment_status, amount_paid")
    .eq("user_id", verified.payload.uid)
    .single<{
      user_id: string;
      participant_code: string;
      full_name: string;
      payment_status: string;
      amount_paid: number;
    }>();

  if (error || !participant) {
    return { ok: false, reason: "not_found" };
  }

  if (participant.participant_code.toUpperCase() !== verified.payload.code.toUpperCase()) {
    return { ok: false, reason: "code_mismatch" };
  }

  if (participant.payment_status !== "paid") {
    return { ok: false, reason: "unpaid" };
  }

  return {
    ok: true,
    payload: verified.payload,
    participant: {
      ...participant,
      payment_status: "paid",
    },
  };
}
