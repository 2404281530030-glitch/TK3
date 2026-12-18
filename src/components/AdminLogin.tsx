import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Moon, ShieldCheck, Sun } from "lucide-react";
import { signInOrganiserWithPassword, verifyOrganiserMfaFactor } from "@/lib/admin-auth-client";
import { adminClient } from "@/lib/admin-client";
import type { AdminTheme } from "@/lib/admin-theme";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TURNSTILE_SITE_KEY = (
  import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined
)?.trim();

export function AdminLogin({
  onSignedIn,
  theme = "light",
  onToggleTheme,
}: {
  onSignedIn: () => void;
  theme?: AdminTheme;
  onToggleTheme?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [mfaChallenge, setMfaChallenge] = useState<{ factorId: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  const handleTokenChange = useCallback((token: string | null) => {
    setTurnstileToken(token);
  }, []);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const id = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownSeconds]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (cooldownSeconds > 0 || busy) return;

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
      onSignedIn();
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
    if (!mfaChallenge || busy) return;
    setBusy(true);
    setError("");
    try {
      await verifyOrganiserMfaFactor({
        factorId: mfaChallenge.factorId,
        code: mfaCode,
      });
      setMfaChallenge(null);
      setMfaCode("");
      setFailedAttempts(0);
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "2FA verification failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground transition-colors duration-200">
      {onToggleTheme && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          className="absolute right-5 top-5 h-9 gap-1.5 rounded-xl px-3 text-xs"
        >
          {theme === "dark" ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber" />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-primary" />
              <span>Dark</span>
            </>
          )}
        </Button>
      )}
      {mfaChallenge ? (
        <form
          onSubmit={submitMfa}
          className="w-full max-w-sm space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8"
        >
          <div className="text-center">
            <p className="section-eyebrow">Two-Factor Check</p>
            <h1 className="font-display mt-2 text-2xl">Enter 6-digit code</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Two-factor authentication (2FA) required: open your authenticator app and enter the
              6-digit verification code for this organiser account.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-mfa-code">Authenticator code</Label>
            <Input
              id="admin-mfa-code"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="123456"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              className="font-mono text-center text-lg tracking-widest"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="min-h-11 w-full"
            disabled={busy || mfaCode.trim().length < 6}
          >
            {busy ? "Verifying code…" : "Verify & enter console"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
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
          className="w-full max-w-sm space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8"
        >
          <img
            src="/img/techkriti-logo-256.webp"
            alt="Techkriti 3.0"
            width={88}
            height={88}
            className="mx-auto h-20 w-20 rounded-full object-contain ring-1 ring-primary/30"
          />
          <div className="text-center">
            <p className="section-eyebrow">Techkriti 3.0</p>
            <h1 className="font-display mt-3 text-2xl">Organiser sign in</h1>
            <ShieldCheck className="mx-auto mt-3 h-5 w-5 text-primary" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-email">Admin email</Label>
            <Input
              id="admin-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-password">Password</Label>
            <Input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <TurnstileWidget
            siteKey={TURNSTILE_SITE_KEY}
            theme={theme}
            onTokenChange={handleTokenChange}
            resetSignal={turnstileResetSignal}
          />

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {cooldownSeconds > 0 && (
            <p role="status" className="text-xs text-amber">
              Too many failed attempts. Wait {cooldownSeconds}s before trying again.
            </p>
          )}
          <Button
            type="submit"
            className="min-h-11 w-full"
            disabled={
              busy || cooldownSeconds > 0 || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)
            }
          >
            {busy
              ? "Verifying access…"
              : cooldownSeconds > 0
                ? `Try again in ${cooldownSeconds}s`
                : "Sign in to console"}
          </Button>
          <Link to="/" className="block text-center text-sm text-muted-foreground">
            ← Back to website
          </Link>
        </form>
      )}
    </main>
  );
}
