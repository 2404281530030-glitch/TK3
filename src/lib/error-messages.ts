import {
  AppError,
  GENERIC_SERVER_ERROR_MESSAGE,
  isMissingEnvErrorMessage,
  SERVER_NOT_CONFIGURED_MESSAGE,
  type AppErrorCode,
} from "@/lib/errors";

export interface ResolvedUiError {
  code: AppErrorCode;
  message: string;
  showContactLink: boolean;
  canRetry: boolean;
  retryAfterSeconds?: number;
}

const DEFAULT_MESSAGES: Record<AppErrorCode, string> = {
  SERVER_NOT_CONFIGURED: SERVER_NOT_CONFIGURED_MESSAGE,
  UNAUTHENTICATED: "Your session has expired. Please sign in again.",
  VALIDATION: "Please check the highlighted fields and try again.",
  VERSION_CONFLICT: "Your profile was updated elsewhere.",
  RATE_LIMITED: "Too many attempts right now. Please wait a moment and retry.",
  NETWORK: "Network issue — check your internet connection and retry.",
  UNKNOWN: GENERIC_SERVER_ERROR_MESSAGE,
};

/**
 * Final UI safety net: strips raw environment variable names or Lovable hints
 * so technical configuration details never reach end users.
 */
export function sanitizeUserErrorMessage(
  rawMessage: string | null | undefined,
  fallback: string = GENERIC_SERVER_ERROR_MESSAGE,
): string {
  if (!rawMessage || !rawMessage.trim()) {
    return fallback;
  }
  if (isMissingEnvErrorMessage(rawMessage)) {
    return SERVER_NOT_CONFIGURED_MESSAGE;
  }
  return rawMessage;
}

export function isRealNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (err instanceof AppError && err.code === "NETWORK") {
    return true;
  }
  if (err instanceof TypeError) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("fetch") ||
      msg.includes("network") ||
      msg.includes("failed to load") ||
      msg.includes("load failed") ||
      msg.includes("internet") ||
      msg.trim() === ""
    );
  }
  return false;
}

function normalizeErrorCode(rawCode: string): AppErrorCode {
  switch (rawCode) {
    case "SERVER_NOT_CONFIGURED":
      return "SERVER_NOT_CONFIGURED";
    case "UNAUTHENTICATED":
      return "UNAUTHENTICATED";
    case "VALIDATION":
    case "VALIDATION_ERROR":
    case "INVALID_FILE":
      return "VALIDATION";
    case "VERSION_CONFLICT":
      return "VERSION_CONFLICT";
    case "RATE_LIMITED":
      return "RATE_LIMITED";
    case "NETWORK":
      return "NETWORK";
    default:
      return "UNKNOWN";
  }
}

export function mapErrorToUi(
  err: unknown,
  options?: {
    networkMessage?: string;
    unknownMessage?: string;
  },
): ResolvedUiError {
  const networkMsg = options?.networkMessage ?? DEFAULT_MESSAGES.NETWORK;
  const unknownMsg = options?.unknownMessage ?? DEFAULT_MESSAGES.UNKNOWN;

  if (err instanceof AppError) {
    return {
      code: err.code,
      message: sanitizeUserErrorMessage(err.userMessage, DEFAULT_MESSAGES[err.code]),
      showContactLink: err.code === "SERVER_NOT_CONFIGURED",
      canRetry: err.code !== "UNAUTHENTICATED",
    };
  }

  if (typeof err === "object" && err !== null && (err as { ok?: unknown }).ok === false) {
    const obj = err as {
      code?: unknown;
      message?: unknown;
      retryAfterSeconds?: unknown;
    };
    const rawMsg = typeof obj.message === "string" ? obj.message : "";
    const normalizedCode = isMissingEnvErrorMessage(rawMsg)
      ? "SERVER_NOT_CONFIGURED"
      : normalizeErrorCode(typeof obj.code === "string" ? obj.code : "UNKNOWN");
    const retryAfterSeconds =
      typeof obj.retryAfterSeconds === "number" ? obj.retryAfterSeconds : undefined;

    if (normalizedCode === "SERVER_NOT_CONFIGURED") {
      return {
        code: "SERVER_NOT_CONFIGURED",
        message: SERVER_NOT_CONFIGURED_MESSAGE,
        showContactLink: true,
        canRetry: true,
      };
    }

    return {
      code: normalizedCode,
      message: sanitizeUserErrorMessage(
        rawMsg,
        normalizedCode === "UNKNOWN" ? unknownMsg : DEFAULT_MESSAGES[normalizedCode],
      ),
      showContactLink: false,
      canRetry: true,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }

  const rawMessage = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (isMissingEnvErrorMessage(rawMessage)) {
    return {
      code: "SERVER_NOT_CONFIGURED",
      message: SERVER_NOT_CONFIGURED_MESSAGE,
      showContactLink: true,
      canRetry: true,
    };
  }

  if (isRealNetworkFailure(err)) {
    return {
      code: "NETWORK",
      message: networkMsg,
      showContactLink: false,
      canRetry: true,
    };
  }

  return {
    code: "UNKNOWN",
    message: sanitizeUserErrorMessage(rawMessage, unknownMsg),
    showContactLink: false,
    canRetry: true,
  };
}
