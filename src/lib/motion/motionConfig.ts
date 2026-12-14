export const MOTION_CONFIG = {
  reveal: {
    duration: 0.9,
    liteDuration: 0.45,
    ease: [0.22, 1, 0.36, 1] as const,
    staggerStep: 0.12,
    staggerCap: 0.8,
    perspective: 1000,
    foldAngleDeg: -70,
    slideAngleDeg: 25,
    slideDistancePx: 48,
    riseDistancePx: 26,
    viewportRootMargin: "0px 0px -36px 0px",
    viewportThreshold: 0.12,
  },
  flip: {
    duration: 0.8,
    liteDuration: 0.25,
    ease: [0.22, 1, 0.36, 1] as const,
    perspective: 1100,
  },
  tilt: {
    maxDeg: 8,
    perspective: 900,
    scale: 1.015,
  },
  particles: {
    desktopMax: 60,
    mobileMax: 25,
    mobileBreakpointPx: 768,
    maxDpr: 2,
    beamCount: 4,
  },
  fpsGuard: {
    minFps: 40,
    sustainMs: 2000,
    bucketMs: 500,
  },
} as const;

/**
 * Compute capped stagger delay in seconds for list/grid reveal animations.
 */
export function computeStaggerDelay(
  index: number,
  step: number = MOTION_CONFIG.reveal.staggerStep,
  cap: number = MOTION_CONFIG.reveal.staggerCap,
): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(index * step, cap);
}
