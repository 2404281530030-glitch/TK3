import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { Eye, EyeOff, Moon, ShieldCheck, Sun, Volume2, VolumeX } from "lucide-react";
import { signInOrganiserWithPassword, verifyOrganiserMfaFactor } from "@/lib/admin-auth-client";
import { adminClient } from "@/lib/admin-client";
import {
  PORTAL_AUDIO_STORAGE_KEY,
  writePortalAudioPreference,
  type AdminTheme,
} from "@/lib/admin-theme";
import type { PortalOrigin } from "@/components/admin/AdminPostLoginPortal";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TURNSTILE_SITE_KEY = (
  import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined
)?.trim();

const SHOCKWAVE_SPARKS = Array.from({ length: 12 }, (_, idx) => {
  const rad = ((idx * 30 - 15) * Math.PI) / 180;
  const dist = 120 + (idx % 3) * 48;
  return {
    id: idx,
    dx: `${Math.round(Math.cos(rad) * dist)}px`,
    dy: `${Math.round(Math.sin(rad) * dist)}px`,
    delay: `${(idx % 4) * 28}ms`,
  };
});

export function AdminLogin({
  onSignedIn,
  theme = "light",
  onToggleTheme,
}: {
  onSignedIn: (origin?: PortalOrigin) => void;
  theme?: AdminTheme;
  onToggleTheme?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [mfaChallenge, setMfaChallenge] = useState<{ factorId: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [launchBurst, setLaunchBurst] = useState<PortalOrigin | null>(null);
  const [portalAudioOn, setPortalAudioOn] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.sessionStorage.getItem(PORTAL_AUDIO_STORAGE_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const mfaBtnRef = useRef<HTMLButtonElement | null>(null);
  const launchTimerRef = useRef<number | null>(null);

  const handleTokenChange = useCallback((token: string | null) => {
    setTurnstileToken(token);
  }, []);

  useEffect(() => {
    return () => {
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const id = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownSeconds]);

  const triggerPortalLaunch = useCallback(
    (btnEl: HTMLButtonElement | null) => {
      const rect = btnEl?.getBoundingClientRect();
      const origin: PortalOrigin = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : {
            x: typeof window !== "undefined" ? window.innerWidth / 2 : 640,
            y: typeof window !== "undefined" ? window.innerHeight * 0.64 : 420,
          };

      if (
        typeof window === "undefined" ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
      ) {
        onSignedIn(origin);
        return;
      }

      setLaunchBurst(origin);
      launchTimerRef.current = window.setTimeout(() => {
        onSignedIn(origin);
      }, 520);
    },
    [onSignedIn],
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (cooldownSeconds > 0 || busy || launchBurst) return;

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError("Complete the security verification check before signing in.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const outcome = await signInOrganiserWithPassword({
        email,
        password,
        turnstileToken,
      });
      if (outcome.status === "mfa_required") {
        setPassword("");
        setError("");
        setMfaChallenge({ factorId: outcome.factorId });
        return;
      }

      setPassword("");
      setFailedAttempts(0);
      triggerPortalLaunch(submitBtnRef.current);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Incorrect email or password. Please try again.";
      const retryMatch = msg.match(/(?:Try|try|Wait|wait)\s+(?:again\s+in\s+)?(\d+)s/);
      if (retryMatch) {
        const secs = Math.min(300, Math.max(1, Number(retryMatch[1])));
        setCooldownSeconds(secs);
      } else if (!msg.toLowerCase().includes("security verification")) {
        const nextFailures = failedAttempts + 1;
        setFailedAttempts(nextFailures);
        if (nextFailures >= 4) {
          setCooldownSeconds(Math.min(20, 2 ** (nextFailures - 3)));
        }
      }
      setTurnstileResetSignal((n) => n + 1);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const submitMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!mfaChallenge || busy || launchBurst) return;
    setBusy(true);
    setError("");
    try {
      await verifyOrganiserMfaFactor({
        factorId: mfaChallenge.factorId,
        code: mfaCode,
      });
      setMfaCode("");
      setFailedAttempts(0);
      triggerPortalLaunch(mfaBtnRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "2FA verification failed.");
    } finally {
      setBusy(false);
    }
  };

  const isDark = theme === "dark";
  const glassCardClass = isDark
    ? "relative z-10 w-full max-w-[390px] sm:max-w-[410px] space-y-5 rounded-3xl border border-sky-300/25 bg-[#081226]/74 p-6 text-slate-100 shadow-[0_28px_80px_-16px_rgba(2,6,23,0.75)] backdrop-blur-xl sm:p-8"
    : "relative z-10 w-full max-w-[390px] sm:max-w-[410px] space-y-5 rounded-3xl border border-white/60 bg-white/52 p-6 text-slate-900 shadow-[0_24px_70px_-14px_rgba(15,23,42,0.35)] backdrop-blur-xl sm:p-8";
  const glassInputClass = isDark
    ? "h-11 rounded-xl border-sky-400/25 bg-slate-950/75 text-white placeholder:text-slate-400 shadow-sm focus-visible:border-sky-400 focus-visible:ring-sky-400/25"
    : "h-11 rounded-xl border-white/75 bg-white/95 text-slate-900 placeholder:text-slate-400 shadow-sm focus-visible:border-sky-500 focus-visible:ring-sky-500/25";
  const glassLabelClass = isDark
    ? "text-xs font-medium tracking-wide text-slate-200"
    : "text-xs font-medium tracking-wide text-slate-800";
  const eyebrowClass = isDark
    ? "text-[11px] font-semibold uppercase tracking-[0.26em] text-sky-300"
    : "text-[11px] font-semibold uppercase tracking-[0.26em] text-[#2872BA]";
  const headingClass = isDark
    ? "font-display mt-2.5 text-2xl font-semibold tracking-tight text-white"
    : "font-display mt-2.5 text-2xl font-semibold tracking-tight text-slate-900";
  const primarySubmitClass =
    "min-h-11 w-full rounded-xl bg-gradient-to-r from-[#58AEE8] via-[#4A9EE2] to-[#3B8BD6] font-semibold text-white shadow-[0_10px_28px_-6px_rgba(59,139,214,0.55)] transition-all hover:brightness-105 active:scale-[0.99] disabled:opacity-60";

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#071426] px-5 py-12 text-foreground transition-colors duration-200">
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <img
          src="/img/admin-campus-aerial.webp"
          alt=""
          width={1920}
          height={1080}
          decoding="async"
          fetchPriority="high"
          className="h-full w-full object-cover object-center"
        />
        <div
          className={
            isDark
              ? "absolute inset-0 bg-gradient-to-b from-[#040915]/76 via-[#071426]/58 to-[#040915]/82 transition-colors duration-300"
              : "absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-slate-950/15 transition-colors duration-300"
          }
        />
        {isDark && <div className="campus-aurora opacity-75" />}
        <span
          className="auth-mote-float left-[18%] top-[28%] h-1.5 w-1.5 bg-amber-300/75"
          style={{ animationDelay: "0s" }}
        />
        <span
          className="auth-mote-float left-[34%] top-[64%] h-2 w-2 bg-sky-300/70"
          style={{ animationDelay: "1.6s" }}
        />
        <span
          className="auth-mote-float left-[74%] top-[26%] h-1.5 w-1.5 bg-cyan-200/70"
          style={{ animationDelay: "2.8s" }}
        />
        <span
          className="auth-mote-float left-[68%] top-[72%] h-2 w-2 bg-amber-200/65"
          style={{ animationDelay: "0.9s" }}
        />
      </div>

      {onToggleTheme && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          className={
            isDark
              ? "absolute right-5 top-5 z-20 h-9 gap-1.5 rounded-xl border-sky-300/25 bg-slate-950/70 px-3 text-xs font-medium text-slate-100 shadow-sm backdrop-blur-md hover:bg-slate-900/90"
              : "absolute right-5 top-5 z-20 h-9 gap-1.5 rounded-xl border-white/60 bg-white/75 px-3 text-xs font-medium text-slate-900 shadow-sm backdrop-blur-md hover:bg-white/95"
          }
        >
          {theme === "dark" ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber" />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-sky-600" />
              <span>Dark</span>
            </>
          )}
        </Button>
      )}
      {mfaChallenge ? (
        <form
          onSubmit={submitMfa}
          className={`${glassCardClass}${launchBurst ? " admin-login-card-dissolve pointer-events-none" : ""}`}
        >
          <div className="text-center">
            <p className={eyebrowClass}>Two-Factor Check</p>
            <h1 className={headingClass}>Enter 6-digit code</h1>
            <p
              className={isDark ? "mt-1.5 text-xs text-slate-300" : "mt-1.5 text-xs text-slate-700"}
            >
              Two-factor authentication (2FA) required: open your authenticator app and enter the
              6-digit verification code for this organiser account.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-mfa-code" className={glassLabelClass}>
              Authenticator code
            </Label>
            <Input
              id="admin-mfa-code"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="123456"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              className={`${glassInputClass} font-mono text-center text-lg tracking-widest`}
            />
          </div>
          {error && (
            <p
              role="alert"
              className={
                isDark
                  ? "rounded-lg bg-destructive/15 px-3 py-2 text-xs font-medium text-red-300"
                  : "rounded-lg bg-destructive/12 px-3 py-2 text-xs font-medium text-red-700"
              }
            >
              {error}
            </p>
          )}
          <Button
            ref={mfaBtnRef}
            type="submit"
            className={primarySubmitClass}
            disabled={busy || Boolean(launchBurst) || mfaCode.trim().length < 6}
          >
            {busy
              ? "Verifying code…"
              : launchBurst
                ? "Entering console…"
                : "Verify & enter console"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className={
              isDark
                ? "w-full text-slate-300 hover:bg-white/10 hover:text-white"
                : "w-full text-slate-700 hover:bg-white/40 hover:text-slate-950"
            }
            onClick={() => {
              void adminClient.auth.signOut();
              setMfaChallenge(null);
              setMfaCode("");
              setError("");
            }}
          >
            Cancel &amp; start over
          </Button>
        </form>
      ) : (
        <form
          onSubmit={submit}
          className={`${glassCardClass}${launchBurst ? " admin-login-card-dissolve pointer-events-none" : ""}`}
        >
          <img
            src="/img/techkriti-logo-256.webp"
            alt="Techkriti 3.0"
            width={88}
            height={88}
            className={
              isDark
                ? "mx-auto h-20 w-20 rounded-full bg-slate-950/90 object-contain shadow-md ring-2 ring-sky-300/35"
                : "mx-auto h-20 w-20 rounded-full bg-slate-950/90 object-contain shadow-md ring-2 ring-white/80"
            }
          />
          <div className="text-center">
            <p className={eyebrowClass}>Techkriti 3.0</p>
            <h1 className={headingClass}>Organiser sign in</h1>
            <ShieldCheck
              className={
                isDark
                  ? "mx-auto mt-2.5 h-5 w-5 text-sky-300"
                  : "mx-auto mt-2.5 h-5 w-5 text-[#2872BA]"
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-email" className={glassLabelClass}>
              Admin email
            </Label>
            <Input
              id="admin-email"
              type="email"
              autoComplete="username"
              placeholder="admin@techkriti.org"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={glassInputClass}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-password" className={glassLabelClass}>
              Password
            </Label>
            <div className="relative">
              <Input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••••••"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`${glassInputClass} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className={
                  isDark
                    ? "absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                    : "absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                }
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex justify-center overflow-hidden rounded-xl">
            <TurnstileWidget
              siteKey={TURNSTILE_SITE_KEY}
              theme={theme}
              onTokenChange={handleTokenChange}
              resetSignal={turnstileResetSignal}
            />
          </div>

          {error && (
            <p
              role="alert"
              className={
                isDark
                  ? "rounded-lg bg-destructive/15 px-3 py-2 text-xs font-medium text-red-300"
                  : "rounded-lg bg-destructive/12 px-3 py-2 text-xs font-medium text-red-700"
              }
            >
              {error}
            </p>
          )}
          {cooldownSeconds > 0 && (
            <p
              role="status"
              className={
                isDark
                  ? "rounded-lg bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-200"
                  : "rounded-lg bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-900"
              }
            >
              Too many failed attempts. Wait {cooldownSeconds}s before trying again.
            </p>
          )}
          <Button
            ref={submitBtnRef}
            type="submit"
            className={primarySubmitClass}
            disabled={
              busy ||
              Boolean(launchBurst) ||
              cooldownSeconds > 0 ||
              (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)
            }
          >
            {busy
              ? "Verifying access…"
              : launchBurst
                ? "Entering console…"
                : cooldownSeconds > 0
                  ? `Try again in ${cooldownSeconds}s`
                  : "Sign in to console"}
          </Button>
          <Link
            to="/"
            className={
              isDark
                ? "block text-center text-sm font-medium text-slate-300 transition-colors hover:text-white"
                : "block text-center text-sm font-medium text-slate-800 transition-colors hover:text-slate-950"
            }
          >
            ← Back to website
          </Link>
        </form>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          const next = !portalAudioOn;
          setPortalAudioOn(next);
          writePortalAudioPreference(next);
        }}
        aria-label={
          portalAudioOn ? "Mute console transition sound" : "Enable console transition sound"
        }
        className={
          isDark
            ? "absolute bottom-5 right-5 z-20 h-9 gap-1.5 rounded-full border-sky-300/25 bg-slate-950/70 px-3 text-xs font-medium text-slate-100 shadow-sm backdrop-blur-md hover:bg-slate-900/90"
            : "absolute bottom-5 right-5 z-20 h-9 gap-1.5 rounded-full border-white/60 bg-white/75 px-3 text-xs font-medium text-slate-900 shadow-sm backdrop-blur-md hover:bg-white/95"
        }
      >
        {portalAudioOn ? (
          <>
            <Volume2
              className={isDark ? "h-3.5 w-3.5 text-cyan-300" : "h-3.5 w-3.5 text-sky-600"}
            />
            <span>Audio On</span>
          </>
        ) : (
          <>
            <VolumeX className="h-3.5 w-3.5 text-slate-400" />
            <span>Audio Off</span>
          </>
        )}
      </Button>

      {launchBurst && (
        <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" aria-hidden="true">
          <div className="admin-cosmos-sweep absolute inset-0 bg-[#040A16] opacity-0" />
          <div
            className="admin-shockwave-flare absolute h-64 w-64 rounded-full"
            style={{
              left: `${launchBurst.x}px`,
              top: `${launchBurst.y}px`,
              background:
                "conic-gradient(from 0deg, rgba(165,243,252,0.85), rgba(56,189,248,0.12) 22deg, rgba(103,232,249,0.9) 45deg, rgba(56,189,248,0.08) 70deg, rgba(165,243,252,0.85) 90deg, rgba(56,189,248,0.12) 118deg, rgba(103,232,249,0.9) 145deg, rgba(56,189,248,0.08) 180deg, rgba(165,243,252,0.85) 210deg, rgba(56,189,248,0.12) 245deg, rgba(103,232,249,0.9) 280deg, rgba(56,189,248,0.1) 320deg, rgba(165,243,252,0.85))",
              maskImage: "radial-gradient(circle, rgba(0,0,0,1) 14%, rgba(0,0,0,0) 70%)",
              WebkitMaskImage: "radial-gradient(circle, rgba(0,0,0,1) 14%, rgba(0,0,0,0) 70%)",
              filter: "drop-shadow(0 0 24px rgba(56, 189, 248, 0.9))",
            }}
          />
          <div
            className="admin-shockwave-ring absolute h-48 w-48 rounded-full border-2 border-cyan-300/90 shadow-[0_0_50px_14px_rgba(34,211,238,0.6),inset_0_0_28px_rgba(165,243,252,0.55)]"
            style={{
              left: `${launchBurst.x}px`,
              top: `${launchBurst.y}px`,
            }}
          />
          {SHOCKWAVE_SPARKS.map((spark) => (
            <span
              key={spark.id}
              className="admin-spark-dot absolute h-2.5 w-2.5 rounded-full bg-cyan-200 shadow-[0_0_14px_4px_rgba(34,211,238,0.95)]"
              style={
                {
                  left: `${launchBurst.x}px`,
                  top: `${launchBurst.y}px`,
                  animationDelay: spark.delay,
                  "--spark-x": spark.dx,
                  "--spark-y": spark.dy,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
    </main>
  );
}
