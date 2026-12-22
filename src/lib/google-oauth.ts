import { supabase } from "@/integrations/supabase/client";
import { markBrowserSessionAlive } from "@/lib/browser-session";
import { detectInAppBrowser } from "@/lib/in-app-browser";
import { clearWelcomeMarker, getPostLoginDestination, setWelcomeMarker } from "@/lib/post-login";
import { saveReturnTo } from "@/lib/return-to";

export type StartGoogleOAuthResult =
  | { status: "redirecting" }
  | { status: "in_app_browser" }
  | { status: "error"; messageKey: "server_error" | "default" };

/**
 * Initiates the existing Supabase Google OAuth flow with identical session, welcome-envelope,
 * and return-path guarantees across /auth and the registration entry overlay.
 */
export async function startGoogleOAuthRedirect(options?: {
  returnTo?: string | undefined;
}): Promise<StartGoogleOAuthResult> {
  if (typeof window === "undefined") {
    return { status: "error", messageKey: "default" };
  }

  const detected = detectInAppBrowser(window.navigator.userAgent);
  if (detected.isInApp) {
    return { status: "in_app_browser" };
  }

  try {
    markBrowserSessionAlive();
    const target = getPostLoginDestination({ returnTo: options?.returnTo });
    saveReturnTo(target);
    setWelcomeMarker(target);

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth`,
      },
    });
    if (error) {
      clearWelcomeMarker();
      return { status: "error", messageKey: "server_error" };
    }
    return { status: "redirecting" };
  } catch {
    clearWelcomeMarker();
    return { status: "error", messageKey: "default" };
  }
}
