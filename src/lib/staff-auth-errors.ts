/** Maps Supabase Auth / transport errors into safe, actionable messages without leaking email existence. */
export function mapStaffAuthErrorMessage(err: {
  message?: string | undefined;
  code?: string | undefined;
  status?: number | undefined;
}): string {
  const msg = (err.message ?? "").toLowerCase();
  const code = (err.code ?? "").toLowerCase();

  if (code.includes("captcha") || msg.includes("captcha")) {
    return "Security verification (CAPTCHA) check failed or expired. Complete the verification widget and try again.";
  }
  if (
    err.status === 429 ||
    code.includes("rate_limit") ||
    code.includes("over_request_rate_limit") ||
    msg.includes("too many requests") ||
    msg.includes("rate limit")
  ) {
    return "Too many sign-in attempts. Please wait a moment before trying again.";
  }
  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("fetch failed") ||
    (typeof err.status === "number" && err.status >= 500)
  ) {
    return "Could not reach the authentication service. Check your connection and try again.";
  }
  return "Incorrect email or password. Please try again.";
}
