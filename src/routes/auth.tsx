import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertCircle, Check, Copy, ExternalLink, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { uiMessages } from "@/config/messages";
import { parseOAuthErrorMessage } from "@/lib/auth-errors";
import { detectInAppBrowser } from "@/lib/in-app-browser";
import { getMyProfileGateState } from "@/lib/profile";
import { consumeReturnTo, sanitizeReturnPath, saveReturnTo } from "@/lib/return-to";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): { returnTo?: string } =>
    typeof search["returnTo"] === "string"
      ? { returnTo: sanitizeReturnPath(search["returnTo"], "/dashboard") }
      : {},
  head: () => ({
    meta: [
      { title: "Sign in | Techकृति 3.0" },
      {
        name: "description",
        content: "Sign in with Google to access your Techकृति 3.0 participant portal.",
      },
      { property: "og:title", content: "Sign in | Techकृति 3.0" },
      { property: "og:description", content: "Access your Techकृति 3.0 participant dashboard." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthPage,
});

function clearAuthUrlArtifacts() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let mutated = false;

  for (const key of ["error", "error_code", "error_description"]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      mutated = true;
    }
  }

  if (
    url.hash.includes("access_token=") ||
    url.hash.includes("error=") ||
    url.hash.includes("error_description=")
  ) {
    url.hash = "";
    mutated = true;
  }

  if (mutated) {
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
  }
}

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inAppName, setInAppName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Reset button state when user returns via browser back-forward cache (bfcache)
  useEffect(() => {
    const onPageShow = () => setBusy(false);
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Detect embedded social WebViews client-side and extract safe OAuth URL errors
  useEffect(() => {
    const detected = detectInAppBrowser(window.navigator.userAgent);
    setInAppName(detected.isInApp ? (detected.appName ?? "this app") : null);

    const mappedError = parseOAuthErrorMessage(window.location.search, window.location.hash);
    if (mappedError) {
      setErrorMsg(mappedError);
    }
    clearAuthUrlArtifacts();
  }, []);

  // Redirect signed-in users cleanly through safe returnTo or onboarding
  useEffect(() => {
    let active = true;

    const finishLogin = async (userId: string) => {
      if (!active) return;
      const requested = search.returnTo ?? consumeReturnTo("/dashboard");
      const safeTarget = sanitizeReturnPath(requested, "/dashboard");

      const gate = await getMyProfileGateState(userId);
      if (!active) return;

      clearAuthUrlArtifacts();

      if (gate && !gate.profileCompleted) {
        const postProfileTarget = safeTarget === "/profile" ? undefined : safeTarget;
        await navigate({
          to: "/profile",
          search: postProfileTarget ? { returnTo: postProfileTarget } : {},
          replace: true,
        });
        return;
      }

      window.location.assign(safeTarget);
    };

    supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) {
        void finishLogin(data.session.user.id);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        void finishLogin(session.user.id);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [navigate, search.returnTo]);

  const signInWithGoogle = async () => {
    if (busy) return;
    setErrorMsg(null);
    setBusy(true);

    try {
      const target = sanitizeReturnPath(search.returnTo, "/dashboard");
      saveReturnTo(target);

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth`,
        },
      });
      if (error) {
        setErrorMsg(uiMessages.auth.errors.server_error);
        setBusy(false);
      }
    } catch {
      setErrorMsg(uiMessages.auth.errors.default);
      setBusy(false);
    }
  };

  const copyPageLink = async () => {
    try {
      await window.navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      toast.success(uiMessages.auth.linkCopied);
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      toast.error(uiMessages.auth.copyFailed);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 pb-16 pt-28">
      <div className="glass glow-sky w-full max-w-md rounded-2xl border border-primary/25 p-7 sm:p-8">
        <p className="section-eyebrow">{uiMessages.auth.eyebrow}</p>
        <h1 className="font-display mt-2 text-3xl font-bold">{uiMessages.auth.heading}</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {uiMessages.auth.subtitle}
        </p>

        {inAppName && (
          <div
            role="status"
            className="mt-5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-left text-sm"
          >
            <p className="flex items-center gap-2 font-semibold text-amber">
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
              {uiMessages.auth.inAppBannerTitle} ({inAppName})
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-foreground/85">
              {uiMessages.auth.inAppBannerBody}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={copyPageLink}
              className="mt-3 min-h-11 rounded-lg"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : uiMessages.auth.copyLink}
            </Button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive-foreground"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <Button
          type="button"
          variant="hero"
          size="lg"
          disabled={busy}
          onClick={signInWithGoogle}
          className="mt-6 min-h-12 w-full rounded-xl text-base font-semibold"
        >
          <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81"
            />
          </svg>
          {busy ? uiMessages.auth.redirectingButton : uiMessages.auth.googleButton}
        </Button>

        <div className="mt-5 flex items-start gap-2 rounded-xl border border-border/70 bg-secondary/40 p-3 text-xs text-muted-foreground">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            No separate student password is required. Existing password users can sign in with the
            same verified Gmail address.
          </span>
        </div>

        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>
            {uiMessages.auth.termsPrefix}{" "}
            <Link to="/privacy" className="text-primary underline underline-offset-2">
              {uiMessages.auth.privacyLink}
            </Link>{" "}
            &amp;{" "}
            <Link to="/terms" className="text-primary underline underline-offset-2">
              {uiMessages.auth.termsLink}
            </Link>
            .
          </span>
        </p>
      </div>
    </div>
  );
}
