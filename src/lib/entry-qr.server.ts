import { AppError } from "@/lib/errors";
import { getServerEnv } from "@/lib/server-env";

export const ENTRY_QR_KEY_ID = "TK1";
export const INVALID_QR_MESSAGE = "Invalid or expired QR";

const PUBLIC_ID_RE = /^[A-Za-z0-9]{12}$/;
const TOKEN_RE = /^TK1\.([A-Za-z0-9]{12})\.(\d{1,12})\.([A-Za-z0-9_-]{22})$/;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return null;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Constant-time comparison of two byte arrays.
 * Always runs across full max length to avoid length/index timing leaks.
 */
export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const keyCopy = new Uint8Array(keyBytes);
  const dataCopy = new Uint8Array(data);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyCopy,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, dataCopy);
  return new Uint8Array(sig);
}

export function getEntryQrSecret(): string {
  const secret = getServerEnv("ENTRY_QR_SECRET");
  if (!secret || secret.length < 16) {
    console.error("[entry-qr] Missing or too-short server secret: ENTRY_QR_SECRET");
    throw new AppError(
      "SERVER_NOT_CONFIGURED",
      "The server is not fully set up yet. Please try again later or contact the organisers.",
      503,
    );
  }
  return secret;
}

async function deriveMac(params: {
  rootSecret: string;
  participantSecret: Uint8Array;
  publicId: string;
  step: number;
  rotation: number;
}): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const rootBytes = encoder.encode(params.rootSecret);
  const derivedKey = await hmacSha256(rootBytes, params.participantSecret);
  const msg = encoder.encode(`${params.publicId}|${params.step}|${params.rotation}`);
  const fullMac = await hmacSha256(derivedKey, msg);
  return fullMac.slice(0, 16);
}

export async function signEntryQrToken(params: {
  rootSecret: string;
  participantSecret: Uint8Array;
  publicId: string;
  rotation: number;
  stepSeconds?: number;
  nowMs?: number;
}): Promise<{
  payload: string;
  step: number;
  stepSeconds: number;
  serverTime: number;
  expiresAt: number;
}> {
  if (!PUBLIC_ID_RE.test(params.publicId)) {
    throw new Error("Invalid participant QR publicId");
  }
  const stepSeconds = Math.max(300, Math.min(600, Math.floor(params.stepSeconds ?? 300)));
  const serverTime = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const step = Math.floor(serverTime / stepSeconds);
  const expiresAt = (step + 1) * stepSeconds;

  const macBytes = await deriveMac({
    rootSecret: params.rootSecret,
    participantSecret: params.participantSecret,
    publicId: params.publicId,
    step,
    rotation: params.rotation,
  });

  return {
    payload: `${ENTRY_QR_KEY_ID}.${params.publicId}.${step}.${toBase64Url(macBytes)}`,
    step,
    stepSeconds,
    serverTime,
    expiresAt,
  };
}

export function parseEntryQrToken(
  token: string,
): { publicId: string; step: number; macBytes: Uint8Array } | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const match = TOKEN_RE.exec(token.trim());
  if (!match) return null;
  const publicId = match[1]!;
  const step = Number(match[2]);
  const macBytes = fromBase64Url(match[3]!);
  if (!Number.isSafeInteger(step) || step < 0 || !macBytes || macBytes.length !== 16) {
    return null;
  }
  return { publicId, step, macBytes };
}

export function isStepWithinWindow(step: number, stepSeconds = 300, nowMs = Date.now()): boolean {
  const safeStepSec = Math.max(300, Math.min(600, Math.floor(stepSeconds)));
  const currentStep = Math.floor(Math.floor(nowMs / 1000) / safeStepSec);
  return step === currentStep || step === currentStep - 1;
}

/**
 * Validates token format and coarse rotation step expiry BEFORE touching any database.
 * Prevents expired or malformed tokens from consuming Postgres/PostgREST capacity.
 */
export function validateQrTokenPreDb(
  token: string,
  knownStepSeconds: number | null = null,
  nowMs = Date.now(),
):
  | { valid: true; parsed: { publicId: string; step: number; macBytes: Uint8Array } }
  | { valid: false; reason: "malformed" | "expired" } {
  const parsed = parseEntryQrToken(token);
  if (!parsed) {
    return { valid: false, reason: "malformed" };
  }
  if (knownStepSeconds !== null) {
    if (!isStepWithinWindow(parsed.step, knownStepSeconds, nowMs)) {
      return { valid: false, reason: "expired" };
    }
    return { valid: true, parsed };
  }
  const nowSec = Math.floor(nowMs / 1000);
  const candidateStepSeconds = parsed.step > 0 ? Math.floor(nowSec / parsed.step) : 0;
  if (
    candidateStepSeconds < 300 ||
    candidateStepSeconds > 600 ||
    !isStepWithinWindow(parsed.step, candidateStepSeconds, nowMs)
  ) {
    return { valid: false, reason: "expired" };
  }
  return { valid: true, parsed };
}

/**
 * Verifies an entry QR token against current step and immediate previous step (grace).
 * Performs dummy work on malformed tokens and returns a uniform error on all failures.
 */
export async function verifyEntryQrToken(params: {
  token: string;
  rootSecret: string;
  participantSecret?: Uint8Array | null;
  rotation?: number;
  stepSeconds?: number;
  nowMs?: number;
}): Promise<{ valid: true; publicId: string; step: number } | { valid: false; error: string }> {
  const parsed = parseEntryQrToken(params.token);
  const stepSeconds = Math.max(300, Math.min(600, Math.floor(params.stepSeconds ?? 300)));
  const currentStep = Math.floor(Math.floor((params.nowMs ?? Date.now()) / 1000) / stepSeconds);

  const dummySecret = new Uint8Array(32);
  const effectiveSecret =
    params.participantSecret && params.participantSecret.length === 32
      ? params.participantSecret
      : dummySecret;

  if (!parsed) {
    await deriveMac({
      rootSecret: params.rootSecret,
      participantSecret: dummySecret,
      publicId: "000000000000",
      step: currentStep,
      rotation: 0,
    });
    return { valid: false, error: INVALID_QR_MESSAGE };
  }

  const expectedMac = await deriveMac({
    rootSecret: params.rootSecret,
    participantSecret: effectiveSecret,
    publicId: parsed.publicId,
    step: parsed.step,
    rotation: params.rotation ?? 0,
  });

  const macMatches = timingSafeEqualBytes(parsed.macBytes, expectedMac);
  const stepInWindow = parsed.step === currentStep || parsed.step === currentStep - 1;
  const hasRealSecret = Boolean(params.participantSecret && params.participantSecret.length === 32);

  if (!macMatches || !stepInWindow || !hasRealSecret) {
    return { valid: false, error: INVALID_QR_MESSAGE };
  }

  return { valid: true, publicId: parsed.publicId, step: parsed.step };
}
