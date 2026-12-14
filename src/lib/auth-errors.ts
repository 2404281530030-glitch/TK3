import { uiMessages } from "@/config/messages";

const ERROR_KEYS = uiMessages.auth.errors;

/**
 * Maps Supabase/Google OAuth error codes from URL query or hash fragments into
 * fixed user-friendly messages without ever reflecting untrusted text.
 */
export function parseOAuthErrorMessage(search: string, hash: string): string | null {
  const queryParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);

  const errorCode =
    queryParams.get("error") ??
    hashParams.get("error") ??
    queryParams.get("error_code") ??
    hashParams.get("error_code");

  const hasErrorDesc = queryParams.has("error_description") || hashParams.has("error_description");

  if (!errorCode && !hasErrorDesc) return null;

  const normalized = (errorCode ?? "").trim().toLowerCase();
  if (normalized === "access_denied") return ERROR_KEYS.access_denied;
  if (normalized === "server_error" || normalized === "unexpected_failure") {
    return ERROR_KEYS.server_error;
  }
  if (normalized === "temporarily_unavailable") return ERROR_KEYS.temporarily_unavailable;
  if (normalized === "invalid_request" || normalized === "bad_oauth_state") {
    return ERROR_KEYS.invalid_request;
  }
  return ERROR_KEYS.default;
}
