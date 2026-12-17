export type AppErrorCode =
  | "SERVER_NOT_CONFIGURED"
  | "UNAUTHENTICATED"
  | "VALIDATION"
  | "VERSION_CONFLICT"
  | "RATE_LIMITED"
  | "NETWORK"
  | "UNKNOWN";

export const SERVER_NOT_CONFIGURED_MESSAGE =
  "The server is not fully set up yet. Please try again later or contact the organisers.";

export const GENERIC_SERVER_ERROR_MESSAGE =
  "Something went wrong on the server. Please try again in a moment.";

const ENV_LEAK_PATTERN =
  /missing\s+supabase\s+environment\s+variable|environment\s+variable|lovable/i;

export function isMissingEnvErrorMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return ENV_LEAK_PATTERN.test(message);
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly userMessage: string;
  readonly httpStatus: number;

  constructor(code: AppErrorCode, userMessage: string, httpStatus = 500) {
    super(userMessage);
    this.name = "AppError";
    this.code = code;
    this.userMessage = userMessage;
    this.httpStatus = httpStatus;
  }
}

/** Extracts retry-after seconds from a `check_rate_limit` RPC error (`rate_limited:<secs>`). */
export function getRateLimitRetryAfter(rateRes: {
  data?: unknown;
  error?: { message?: string | null } | null;
}): number | null {
  const errMsg = rateRes.error?.message;
  if (!errMsg) return null;
  const match = /rate_limited:(\d+)/i.exec(errMsg);
  if (match?.[1]) {
    const secs = Number.parseInt(match[1], 10);
    if (Number.isFinite(secs) && secs > 0) return secs;
  }
  return null;
}

export interface SerializedAppError {
  ok: false;
  code: AppErrorCode;
  message: string;
}

export function isSerializedAppError(value: unknown): value is SerializedAppError {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { ok?: unknown }).ok === false &&
    typeof (value as { code?: unknown }).code === "string" &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

export function serializeServerError(
  err: unknown,
  fallbackMessage = GENERIC_SERVER_ERROR_MESSAGE,
): SerializedAppError {
  if (err instanceof AppError) {
    return {
      ok: false,
      code: err.code,
      message: isMissingEnvErrorMessage(err.userMessage)
        ? SERVER_NOT_CONFIGURED_MESSAGE
        : err.userMessage,
    };
  }

  const rawMessage = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (isMissingEnvErrorMessage(rawMessage)) {
    return {
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    };
  }

  return {
    ok: false,
    code: "UNKNOWN",
    message: fallbackMessage,
  };
}
