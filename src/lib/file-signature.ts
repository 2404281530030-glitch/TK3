export type VerifiedImageMime = "image/webp" | "image/jpeg" | "image/png";

const TEXT_PREFIX_DANGER_RE = /^(?:\s*(?:<\?php|<!doctype\s+html|<html|<script|<svg)\b)/i;

/**
 * Inspects real magic bytes of uploaded image files and rejects SVG/HTML/PHP polyglots.
 */
export function detectImageSignature(bytes: Uint8Array): VerifiedImageMime | null {
  if (!bytes || bytes.length < 12) return null;

  const headText = new TextDecoder("ascii", { fatal: false }).decode(bytes.subarray(0, 256));
  if (TEXT_PREFIX_DANGER_RE.test(headText)) {
    return null;
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  return null;
}
