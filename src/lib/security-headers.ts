export type SecurityHeaderOptions = {
  isProduction?: boolean | undefined;
  supabaseUrl?: string | undefined;
  nonce?: string | undefined;
};

const SUPABASE_FALLBACK_HTTPS = ["https://*.supabase.co", "https://*.lovable.cloud"];
const SUPABASE_FALLBACK_WSS = ["wss://*.supabase.co", "wss://*.lovable.cloud"];

function toOrigins(supabaseUrl?: string): { https: string; wss: string } | null {
  if (!supabaseUrl) return null;
  try {
    const parsed = new URL(supabaseUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return {
      https: parsed.origin,
      wss: `${wsProtocol}//${parsed.host}`,
    };
  } catch {
    return null;
  }
}

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function buildCspReportOnly(
  options: Pick<SecurityHeaderOptions, "supabaseUrl" | "nonce"> = {},
): string {
  const customSupabase = toOrigins(options.supabaseUrl);
  const scriptSrc = ["'self'"];
  if (options.nonce) {
    scriptSrc.push(`'nonce-${options.nonce}'`);
  }
  scriptSrc.push(
    "https://checkout.razorpay.com",
    "https://cdn.razorpay.com",
    "https://challenges.cloudflare.com",
  );

  const isCoveredByWildcard =
    customSupabase !== null &&
    (customSupabase.https.endsWith(".supabase.co") ||
      customSupabase.https.endsWith(".lovable.cloud"));

  const imgSrc = [
    "'self'",
    "data:",
    "blob:",
    ...SUPABASE_FALLBACK_HTTPS,
    ...(customSupabase && !isCoveredByWildcard ? [customSupabase.https] : []),
    "https://cdn.razorpay.com",
    "https://checkout.razorpay.com",
    "https://api.razorpay.com",
  ];

  const connectSrc = [
    "'self'",
    ...SUPABASE_FALLBACK_HTTPS,
    ...SUPABASE_FALLBACK_WSS,
    ...(customSupabase && !isCoveredByWildcard ? [customSupabase.https, customSupabase.wss] : []),
    "https://api.razorpay.com",
    "https://checkout.razorpay.com",
    "https://cdn.razorpay.com",
    "https://lumberjack.razorpay.com",
    "https://accounts.google.com",
    "https://oauth.lovable.app",
    "https://lovable.dev",
    "https://challenges.cloudflare.com",
  ];

  const frameSrc = [
    "'self'",
    "https://api.razorpay.com",
    "https://checkout.razorpay.com",
    "https://accounts.google.com",
    "https://oauth.lovable.app",
    "https://lovable.dev",
    "https://challenges.cloudflare.com",
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `img-src ${imgSrc.join(" ")}`,
    "media-src 'self'",
    `frame-src ${frameSrc.join(" ")}`,
    `connect-src ${connectSrc.join(" ")}`,
  ];

  return directives.join("; ");
}

export function buildSecurityHeaders(options: SecurityHeaderOptions = {}): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy":
      "camera=(self), microphone=(), geolocation=(self), usb=(), magnetometer=(), gyroscope=(), accelerometer=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    // Enforce core structural directives strictly without breaking dynamic payment/Turnstile scripts.
    "Content-Security-Policy":
      "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    "Content-Security-Policy-Report-Only": buildCspReportOnly({
      supabaseUrl: options.supabaseUrl,
      nonce: options.nonce,
    }),
  };

  if (options.isProduction) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }

  return headers;
}

export function applySecurityHeaders(
  response: Response,
  options: SecurityHeaderOptions = {},
): Response {
  const securityHeaders = buildSecurityHeaders(options);

  try {
    for (const [name, value] of Object.entries(securityHeaders)) {
      response.headers.set(name, value);
    }
    response.headers.delete("X-Powered-By");
    return response;
  } catch {
    const clonedHeaders = new Headers(response.headers);
    for (const [name, value] of Object.entries(securityHeaders)) {
      clonedHeaders.set(name, value);
    }
    clonedHeaders.delete("X-Powered-By");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: clonedHeaders,
    });
  }
}
