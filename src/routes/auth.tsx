import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Copy, ExternalLink, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { uiMessages } from "@/config/messages";
import { WELCOME_ENVELOPE_ENABLED } from "@/config/welcome";
import { parseOAuthErrorMessage } from "@/lib/auth-errors";
import { DEFAULT_LOGO_PATH, DEFAULT_SITE_NAME, formatSiteDateRange } from "@/lib/date-utils";
import { detectInAppBrowser } from "@/lib/in-app-browser";
import { useMotionMode } from "@/lib/motion/MotionProvider";
import {
  checkGoogleProviderAvailability,
  clearWelcomeMarker,
  consumeWelcomeMarker,
  getPostLoginDestination,
  getStubUserRoles,
  isWelcomeForcedInDev,
  sanitizeWelcomeFirstName,
  type GoogleProviderStatus,
} from "@/lib/post-login";
import { getMyProfileGateState } from "@/lib/profile";
import { enforceStudentSessionLifecycle, markBrowserSessionAlive } from "@/lib/browser-session";
import { startGoogleOAuthRedirect } from "@/lib/google-oauth";
import { consumeReturnTo, sanitizeReturnPath } from "@/lib/return-to";
import { performSignOut } from "@/lib/auth-actions";
import { formatEditionLabel } from "@/lib/types/events";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import { AuthCampusShowcase } from "@/components/auth/AuthCampusShowcase";
import { ReviewerSignInPanel } from "@/components/auth/ReviewerSignInPanel";
import { EnvelopeErrorBoundary } from "@/components/welcome/EnvelopeErrorBoundary";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { Button } from "@/components/ui/button";

const LazyEnvelopeReveal = lazy(() => import("@/components/welcome/EnvelopeReveal"));

export const Route = createFileRoute("/auth")({
  headers: privateNoStoreHeaders,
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

function clearAuthUrlArtifacts(includeTokens = true) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let mutated = false;

  for (const key of ["error", "error_code", "error_description"]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      mutated = true;
    }
  }

  const hasErrorHash = url.hash.includes("error=") || url.hash.includes("error_description=");
  const hasTokenHash =
    url.hash.includes("access_token=") ||
    url.hash.includes("refresh_token=") ||
    url.hash.includes("provider_token=") ||
    url.hash.includes("expires_in=");

  if (hasErrorHash || (includeTokens && hasTokenHash)) {
    url.hash = "";
    mutated = true;
  }

  if (mutated) {
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
  }
}

function canPrefetchWelcomeChunk(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (nav.connection?.saveData) return false;
  const eff = nav.connection?.effectiveType;
  if (eff === "slow-2g" || eff === "2g" || eff === "3g") return false;
  return true;
}

function extractGoogleDisplayName(session: Session): string | null {
  const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
  if (typeof meta["full_name"] === "string") return meta["full_name"];
  if (typeof meta["name"] === "string") return meta["name"];
  return null;
}

interface WelcomeOverlayState {
  destination: string;
  firstName: string;
  participantCode: string | null;
}

function AuthPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const search = Route.useSearch();
  const { mode, hydrated } = useMotionMode();
  const { data: settings } = useSiteSettings();

  const [checkingSession, setCheckingSession] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<GoogleProviderStatus>("unknown");
  const [inAppName, setInAppName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [passPendingRetry, setPassPendingRetry] = useState(false);
  const [retryingGate, setRetryingGate] = useState(false);
  const [welcomeState, setWelcomeState] = useState<WelcomeOverlayState | null>(null);
  const loginHandledRef = useRef<string | null>(null);
  const activeSessionRef = useRef<Session | null>(null);

  const goToDestination = useCallback(
    async (destination: string) => {
      setWelcomeState(null);
      await navigate({ to: destination as never, replace: true });
    },
    [navigate],
  );

  // Idle-prefetch the lazy welcome overlay only on capable full-motion connections
  useEffect(() => {
    if (!WELCOME_ENVELOPE_ENABLED || !hydrated || mode !== "full" || !canPrefetchWelcomeChunk()) {
      return;
    }

    let idleId = 0;
    let timerId = 0;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const triggerPrefetch = () => {
      void import("@/components/welcome/EnvelopeReveal");
    };

    if (typeof win.requestIdleCallback === "function") {
      idleId = win.requestIdleCallback(triggerPrefetch, { timeout: 1500 });
    } else {
      timerId = window.setTimeout(triggerPrefetch, 400);
    }

    return () => {
      if (idleId && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleId);
      }
      if (timerId) window.clearTimeout(timerId);
    };
  }, [hydrated, mode]);

  // Reset button state when returning via browser back-forward cache (bfcache)
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      setBusy(false);
      if (event.persisted) {
        clearWelcomeMarker();
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Detect social WebViews, inspect OAuth error params cleanly, and check Google provider status
  useEffect(() => {
    let active = true;
    const detected = detectInAppBrowser(window.navigator.userAgent);
    setInAppName(detected.isInApp ? (detected.appName ?? "this app") : null);

    const mappedError = parseOAuthErrorMessage(window.location.search, window.location.hash);
    if (mappedError) {
      setErrorMsg(mappedError);
      clearWelcomeMarker();
      clearAuthUrlArtifacts(false);
    }

    void checkGoogleProviderAvailability().then((res) => {
      if (active) setProviderStatus(res.status);
    });

    return () => {
      active = false;
    };
  }, []);

  const finishLogin = useCallback(
    async (session: Session) => {
      markBrowserSessionAlive();
      const userId = session.user.id;
      if (loginHandledRef.current === userId) return;
      loginHandledRef.current = userId;
      activeSessionRef.current = session;

      let gate = await getMyProfileGateState(userId);
      if (!gate) {
        await new Promise((r) => setTimeout(r, 450));
        gate = await getMyProfileGateState(userId);
      }

      clearAuthUrlArtifacts(true);

      if (!gate) {
        loginHandledRef.current = null;
        setPassPendingRetry(true);
        setCheckingSession(false);
        return;
      }

      const marker = consumeWelcomeMarker();
      const storedReturn = consumeReturnTo("/dashboard");
      const rawRequested = search.returnTo ?? (marker.show ? marker.returnTo : storedReturn);
      const destination = getPostLoginDestination({
        returnTo: rawRequested,
        roles: getStubUserRoles(),
        profileCompleted: gate.profileCompleted,
      });

      const shouldShowWelcome = WELCOME_ENVELOPE_ENABLED && (marker.show || isWelcomeForcedInDev());

      if (shouldShowWelcome) {
        const firstName = sanitizeWelcomeFirstName(
          gate.fullName,
          extractGoogleDisplayName(session),
        );
        setWelcomeState({
          destination,
          firstName,
          participantCode: gate.participantCode,
        });
        setCheckingSession(false);
        return;
      }

      await goToDestination(destination);
    },
    [goToDestination, search.returnTo],
  );

  useEffect(() => {
    let active = true;
    enforceStudentSessionLifecycle();

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        if (data.session?.user) {
          void finishLogin(data.session);
          return;
        }
        clearAuthUrlArtifacts(true);
        setCheckingSession(false);
      })
      .catch(() => {
        if (active) setCheckingSession(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session?.user) {
        void finishLogin(session);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [finishLogin]);

  const signInWithGoogle = async () => {
    if (busy || providerStatus === "disabled") return;
    setErrorMsg(null);
    setBusy(true);

    const res = await startGoogleOAuthRedirect({ returnTo: search.returnTo });
    if (res.status === "in_app_browser") {
      setErrorMsg(uiMessages.auth.inAppBannerBody);
      setBusy(false);
      return;
    }
    if (res.status === "error") {
      setErrorMsg(
        res.messageKey === "server_error"
          ? uiMessages.auth.errors.server_error
          : uiMessages.auth.errors.default,
      );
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

  const retryProfileSetup = async () => {
    if (retryingGate) return;
    setRetryingGate(true);
    try {
      const session =
        activeSessionRef.current ?? (await supabase.auth.getSession()).data.session ?? null;
      if (!session?.user) {
        setPassPendingRetry(false);
        return;
      }
      loginHandledRef.current = null;
      await finishLogin(session);
    } finally {
      setRetryingGate(false);
    }
  };

  if (welcomeState) {
    const editionLabel = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
    const collegeLabel = settings?.collegeName?.trim() || "Kashi Institute of Technology, Varanasi";
    const asciiEventTitle = editionLabel.replace(/कृति/g, "KRITI").toUpperCase();
    const collegeShortUpper = (
      settings?.collegeName?.split(",")[0]?.trim() || "Kashi Institute of Technology"
    ).toUpperCase();
    const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
    const venueLabel = settings?.venue?.trim() || settings?.address?.trim() || "";
    const detailLines = ["Your festival pass is ready.", datesLabel ?? "", venueLabel].filter(
      (line) => line.length > 0,
    );

    return (
      <EnvelopeErrorBoundary onFallback={() => void goToDestination(welcomeState.destination)}>
        <Suspense fallback={null}>
          <LazyEnvelopeReveal
            variant="login"
            title={`Welcome, ${welcomeState.firstName}!`}
            subtitle={`to ${editionLabel} at ${collegeLabel}`}
            detailLines={detailLines}
            ctaLabel={
              welcomeState.destination.startsWith("/events/")
                ? "Continue to Event"
                : `ENTER ${asciiEventTitle}`
            }
            participantName={welcomeState.firstName}
            participantCode={welcomeState.participantCode}
            eventName={asciiEventTitle}
            collegeName={collegeShortUpper}
            logoUrl={settings?.logoUrl}
            motionMode={mode}
            onEnter={() => void goToDestination(welcomeState.destination)}
            onSkip={() => void goToDestination(welcomeState.destination)}
          />
        </Suspense>
      </EnvelopeErrorBoundary>
    );
  }

  if (checkingSession) {
    return (
      <div className="relative flex min-h-screen items-center justify-center px-4 pb-16 pt-28">
        <div
          role="status"
          aria-live="polite"
          className="glass glow-sky w-full max-w-md rounded-2xl border border-primary/25 p-8 text-center"
        >
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
          <p className="mt-4 text-sm text-muted-foreground">{uiMessages.auth.checkingSession}</p>
        </div>
      </div>
    );
  }

  if (passPendingRetry) {
    return (
      <div className="relative flex min-h-screen items-center justify-center px-4 pb-16 pt-28">
        <div
          role="status"
          className="glass glow-sky w-full max-w-md rounded-2xl border border-primary/25 p-7 text-center sm:p-8"
        >
          <p className="section-eyebrow">{uiMessages.auth.eyebrow}</p>
          <h1 className="font-display mt-2 text-2xl font-bold">
            {uiMessages.auth.profileSetupDelayTitle}
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {uiMessages.auth.profileSetupDelayBody}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button
              type="button"
              variant="hero"
              onClick={retryProfileSetup}
              disabled={retryingGate}
              className="min-h-11 rounded-xl"
            >
              <RefreshCw className={`h-4 w-4 ${retryingGate ? "animate-spin" : ""}`} />
              {retryingGate ? "Checking…" : "Retry"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                await performSignOut(qc, "local");
                setPassPendingRetry(false);
              }}
              className="min-h-11 rounded-xl"
            >
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const editionLabel = settings ? formatEditionLabel(settings) : DEFAULT_SITE_NAME;
  const collegeShort =
    settings?.collegeName?.split(",")[0]?.trim() || "Kashi Institute of Technology";
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;
  const isBackdropAnimated = !hydrated || mode !== "none";

  return (
    <section
      aria-label="Sign in to Techकृति 3.0"
      className="relative flex min-h-screen w-full items-center overflow-hidden bg-[#050B16] px-4 pb-12 pt-24 text-white sm:px-6 lg:px-10"
    >
      <AuthCampusShowcase animated={isBackdropAnimated} />

      <div className="relative z-10 mx-auto grid w-full max-w-7xl items-center gap-6 lg:grid-cols-12 lg:items-end lg:gap-8">
        {/* Compact animated Techकृति 3.0 crest lockup leaving the main campus building unobstructed */}
        <div className="flex justify-center lg:col-span-6 lg:justify-start lg:pb-2">
          <Reveal3D preset="slideLeft" className="w-full max-w-sm">
            <div className="inline-flex w-full items-center gap-4 rounded-2xl border border-white/18 bg-[#050f22]/30 px-4 py-3.5 shadow-[0_16px_42px_-12px_rgba(3,10,26,0.65),inset_0_1px_0_0_rgba(255,255,255,0.16)] backdrop-blur-[5px] sm:w-auto sm:px-5">
              <div className="auth-emblem-float relative flex h-16 w-16 shrink-0 items-center justify-center sm:h-20 sm:w-20">
                <span
                  aria-hidden="true"
                  className="auth-spin-slow absolute inset-0 rounded-full border border-dashed border-[#00C8FF]/70"
                />
                <span
                  aria-hidden="true"
                  className="auth-spin-reverse absolute inset-1 rounded-full border-r-2 border-t-2 border-[#EF477B]/75"
                />
                <picture className="relative z-10 h-12 w-12 sm:h-14 sm:w-14">
                  {!settings?.logoUrl && (
                    <source type="image/webp" srcSet="/img/techkriti-logo-256.webp" />
                  )}
                  <img
                    src={logoSrc}
                    alt={`${editionLabel} emblem`}
                    width={96}
                    height={96}
                    className="h-full w-full rounded-full object-contain drop-shadow-[0_0_14px_rgba(0,200,255,0.55)]"
                  />
                </picture>
              </div>

              <div className="min-w-0">
                <div className="font-display text-2xl font-black tracking-tight text-white drop-shadow-[0_2px_10px_rgba(3,9,22,0.85)] sm:text-3xl">
                  <span className="bg-[linear-gradient(100deg,#00C8FF_0%,#38BDF8_50%,#EF477B_100%)] bg-clip-text text-transparent">
                    <LetterGridText text={editionLabel} immediate showCellGrid={false} />
                  </span>
                </div>
                <div className="mt-1 h-0.5 w-14 rounded-full bg-gradient-to-r from-[#00C8FF] via-[#00A8FF] to-[#EF477B]" />
                <p className="mb-0 mt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-sky-200/90">
                  Innovate · Compete · Create · Connect
                </p>
                <p className="mb-0 mt-0.5 truncate text-[11px] font-medium text-slate-200/80">
                  {collegeShort}
                </p>
              </div>
            </div>
          </Reveal3D>
        </div>

        {/* Clear-view translucent glass sign-in card layered cleanly over the illuminated right facade */}
        <div className="flex justify-center lg:col-span-6 lg:justify-end">
          <Reveal3D preset="slideRight" delay={0.08} className="w-full max-w-[400px]">
            <div className="relative w-full overflow-hidden rounded-3xl border border-white/22 bg-[#061329]/28 p-6 shadow-[0_20px_50px_-14px_rgba(3,10,26,0.58),inset_0_1px_0_0_rgba(255,255,255,0.22)] backdrop-blur-[5px] sm:p-7 [&_.bg-background\/40]:bg-[#040c1c]/35 [&_.border-border\/60]:border-white/15 [&_.border-border\/70]:border-white/18 [&_.text-muted-foreground]:text-slate-100/90">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#00C8FF]/85 to-[#EF477B]/85"
              />

              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-sky-300 drop-shadow-[0_1px_6px_rgba(4,10,24,0.85)]">
                {uiMessages.auth.eyebrow}
              </p>
              <h1 className="font-display mt-2 text-2xl font-bold text-white drop-shadow-[0_2px_10px_rgba(4,10,24,0.9)] sm:text-3xl">
                {uiMessages.auth.heading}
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-100/95 drop-shadow-[0_1px_8px_rgba(4,10,24,0.88)]">
                {uiMessages.auth.subtitle}
              </p>

              {inAppName && (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-amber/40 bg-amber/15 p-3.5 text-left text-sm backdrop-blur-sm"
                >
                  <p className="flex items-center gap-2 font-semibold text-amber">
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {uiMessages.auth.inAppBannerTitle} ({inAppName})
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-100/90">
                    {uiMessages.auth.inAppBannerBody}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={copyPageLink}
                    className="mt-3 min-h-10 rounded-lg border-white/25 bg-[#051024]/55 text-white hover:bg-[#051024]/75"
                  >
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Copied" : uiMessages.auth.copyLink}
                  </Button>
                </div>
              )}

              {providerStatus === "disabled" && (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-amber/40 bg-amber/15 p-3.5 text-left text-sm backdrop-blur-sm"
                >
                  <p className="text-slate-100">{uiMessages.auth.providerDisabledNotice}</p>
                  <Link
                    to="/contact"
                    className="mt-2 inline-flex min-h-9 items-center text-xs font-semibold text-sky-300 underline underline-offset-2"
                  >
                    {uiMessages.auth.providerContactLink}
                  </Link>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 rounded-xl border border-destructive/50 bg-destructive/20 p-3.5 text-sm text-rose-100 backdrop-blur-sm"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-300"
                    aria-hidden="true"
                  />
                  <span>{errorMsg}</span>
                </div>
              )}

              <Button
                type="button"
                variant="hero"
                size="lg"
                disabled={busy || providerStatus === "disabled"}
                onClick={signInWithGoogle}
                className="mt-5 min-h-12 w-full rounded-xl text-base font-semibold shadow-[0_10px_30px_-8px_rgba(0,168,255,0.45)]"
              >
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81"
                  />
                </svg>
                {busy ? uiMessages.auth.redirectingButton : uiMessages.auth.googleButton}
              </Button>

              <div className="mt-4 flex items-start gap-2 rounded-xl border border-white/18 bg-[#040c1c]/35 p-3 text-xs text-slate-100/90 backdrop-blur-[4px]">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                <span>
                  Student sign-in uses Google only. If you previously registered with email and
                  password using a verified Google email address, continue with that same Google
                  account; contact the organisers if you used a non-Google address.
                </span>
              </div>

              <ReviewerSignInPanel disabled={busy} />

              <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-xs text-slate-100/90 drop-shadow-[0_1px_6px_rgba(4,10,24,0.85)]">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>
                  {uiMessages.auth.termsPrefix}{" "}
                  <Link to="/privacy" className="text-sky-300 underline underline-offset-2">
                    {uiMessages.auth.privacyLink}
                  </Link>{" "}
                  &amp;{" "}
                  <Link to="/terms" className="text-sky-300 underline underline-offset-2">
                    {uiMessages.auth.termsLink}
                  </Link>
                  .
                </span>
              </p>
            </div>
          </Reveal3D>
        </div>
      </div>
    </section>
  );
}
