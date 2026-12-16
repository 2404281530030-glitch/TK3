/**
 * Authenticated AES-256-GCM encryption & integrity helpers for database backups.
 * Uses Web Crypto API (`crypto.subtle`) so it runs identically in Cloudflare Workers, Bun, and Node 22+.
 */

const ENVELOPE_FORMAT = "tk3-backup-v1";
const PBKDF2_ITERATIONS = 100_000;

export interface EncryptedBackupEnvelope {
  format: typeof ENVELOPE_FORMAT;
  alg: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  plaintextSha256: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, usage: KeyUsage[]) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}

export async function encryptBackupPayload(
  plaintextJson: string,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  if (passphrase.trim().length < 16) {
    throw new Error("Backup encryption passphrase must be at least 16 characters.");
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, ["encrypt"]);
  const encoded = new TextEncoder().encode(plaintextJson);

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded),
  );

  return {
    format: ENVELOPE_FORMAT,
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuffer)),
    plaintextSha256: await sha256Hex(plaintextJson),
    createdAt: new Date().toISOString(),
  };
}

export async function decryptAndVerifyBackupPayload(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): Promise<{ plaintextJson: string; verifiedChecksum: boolean }> {
  if (envelope.format !== ENVELOPE_FORMAT || envelope.alg !== "AES-256-GCM") {
    throw new Error("Unsupported backup envelope format.");
  }

  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const key = await deriveAesKey(passphrase, salt, ["decrypt"]);

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ciphertext),
  );

  const plaintextJson = new TextDecoder().decode(decryptedBuffer);
  const actualSha = await sha256Hex(plaintextJson);
  if (actualSha !== envelope.plaintextSha256) {
    throw new Error("Backup SHA-256 integrity verification failed.");
  }

  return { plaintextJson, verifiedChecksum: true };
}
