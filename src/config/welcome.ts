/**
 * Feature switches and tunable animation timings for the post-login welcome envelope.
 * Toggle `WELCOME_ENVELOPE_ENABLED` to disable the overlay cleanly with zero code changes elsewhere.
 */
export const WELCOME_ENVELOPE_ENABLED = true;

export const WELCOME_MARKER_STORAGE_KEY = "techkriti_welcome_pending";

export const WELCOME_TIMINGS = {
  /** Maximum age for a pending login marker before it expires cleanly (10 minutes). */
  markerMaxAgeMs: 10 * 60 * 1000,
  /** Show the Skip button early so users are never delayed. */
  skipVisibleAtMs: 300,
  /** Step 1: 3D envelope rises into the center with soft neon glow. */
  envelopeRiseAtMs: 600,
  /** Step 2: Top flap unfolds smoothly (~1.8s transition). */
  flapOpenAtMs: 1600,
  flapOpenDurationMs: 1800,
  /** Step 3: Invitation card slides upward out of the pocket. */
  cardRiseAtMs: 3200,
  /** Step 4: Card typography lines appear sequentially. */
  textLinesAtMs: 4200,
  /** Step 5: Primary Enter CTA appears with soft glow and receives focus. */
  ctaAtMs: 5400,
  /** Nominal full-mode sequence length (~6.5s). */
  totalFullMs: 6500,
  /** Compressed non-3D timeline for "lite" devices (~3s). */
  liteCardAtMs: 800,
  liteTextAtMs: 1500,
  liteCtaAtMs: 2400,
  totalLiteMs: 3000,
  /** Hard safety timeout guaranteeing the Enter button is always revealed and interactive. */
  safetyTimeoutMs: 7500,
  /** FPS monitoring window during initial playback to downgrade weak devices automatically. */
  fpsWindowMs: 1500,
  minFpsThreshold: 40,
  /** Upper bound for CSS-only sparkle accents in full mode (0 in lite/none). */
  maxSparkles: 24,
} as const;
