import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { enforceCacheControlSafety } from "./lib/cache-headers";
import { renderErrorPage } from "./lib/error-page";
import { applySecurityHeaders, generateCspNonce } from "./lib/security-headers";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const { hostname } = new URL(rawUrl);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

const securityHeadersMiddleware = createMiddleware().server(async ({ request, next }) => {
  const cspNonce = generateCspNonce();
  const result = await next({ context: { cspNonce } });
  const isProduction = process.env["NODE_ENV"] === "production" && !isLocalhostUrl(request.url);
  const supabaseUrl = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  const hardened = applySecurityHeaders(result.response, {
    isProduction,
    supabaseUrl,
    nonce: cspNonce,
  });
  const cacheSafe = enforceCacheControlSafety(request, hardened);

  if (cacheSafe !== result.response) {
    return { ...result, response: cacheSafe };
  }
  return result;
});

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [securityHeadersMiddleware, errorMiddleware, csrfMiddleware],
}));
