export type MotionMode = "full" | "lite" | "none";

export interface MotionEnvironmentSignals {
  prefersReducedMotion: boolean;
  hardwareConcurrency?: number | undefined;
  deviceMemory?: number | undefined;
  saveData?: boolean | undefined;
  effectiveType?: string | undefined;
  lowFpsDetected?: boolean | undefined;
}

const SLOW_CONNECTION_TYPES = new Set(["slow-2g", "2g"]);

/**
 * Pure decision function determining the animation tier for public pages.
 * - "none": user prefers reduced motion
 * - "lite": constrained CPU/memory, Save-Data, 2G network, or measured <40fps for 2s
 * - "full": capable device and user preferences allow full 3D/canvas motion
 */
export function resolveMotionMode(signals: MotionEnvironmentSignals): MotionMode {
  if (signals.prefersReducedMotion) {
    return "none";
  }

  if (signals.saveData) {
    return "lite";
  }

  if (
    typeof signals.effectiveType === "string" &&
    SLOW_CONNECTION_TYPES.has(signals.effectiveType)
  ) {
    return "lite";
  }

  if (
    typeof signals.hardwareConcurrency === "number" &&
    signals.hardwareConcurrency > 0 &&
    signals.hardwareConcurrency <= 4
  ) {
    return "lite";
  }

  if (
    typeof signals.deviceMemory === "number" &&
    signals.deviceMemory > 0 &&
    signals.deviceMemory <= 4
  ) {
    return "lite";
  }

  if (signals.lowFpsDetected) {
    return "lite";
  }

  return "full";
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

interface NavigatorWithCapabilities extends Navigator {
  deviceMemory?: number;
  connection?: NetworkInformationLike;
}

/**
 * Reads browser capability signals safely in client environments.
 */
export function readClientMotionSignals(lowFpsDetected = false): MotionEnvironmentSignals {
  if (typeof window === "undefined") {
    return { prefersReducedMotion: false };
  }

  const nav = window.navigator as NavigatorWithCapabilities;
  const prefersReducedMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;

  return {
    prefersReducedMotion,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : undefined,
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
    lowFpsDetected,
  };
}
