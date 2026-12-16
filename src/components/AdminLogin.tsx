import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Moon, ShieldCheck, Sun } from "lucide-react";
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
      const signInPayload: {
        email: string;
        password: string;
        options?: { captchaToken: string };
      } = {
        email: email.trim(),
        password,
      };
      if (turnstileToken) {
        signInPayload.options = { captchaToken: turnstileToken };
      }

      const result = await adminClient.auth.signInWithPassword(signInPayload);
      if (result.error) throw new Error("Incorrect email or password. Please try again.");

      const { data: verified } = await adminClient.auth.getUser();
      if (!verified.user) throw new Error("Incorrect email or password. Please try again.");

      const role = await adminClient.rpc("has_role", {
        _user_id: verified.user.id,
        _role: "admin",
      });
      const staff = role.data
        ? { data: true, error: null }
        : await (
            adminClient as unknown as {
              rpc: (fn: string) => Promise<{ data: boolean | null; error: unknown }>;
            }
          ).rpc("is_staff");

      if (!role.data && !staff.data) {
        await adminClient.auth.signOut();
        throw new Error("Incorrect email or password. Please try again.");
      }

      const aal = await adminClient.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") {
        const factorsRes = await adminClient.auth.mfa.listFactors();
        const verifiedTotp = factorsRes.data?.totp?.find((f) => f.status === "verified");
        if (verifiedTotp) {
          setPassword("");
          setMfaChallenge({ factorId: verifiedTotp.id });
          return;
        }
      }

      setPassword("");
      setFailedAttempts(0);
      onSignedIn();
    } catch (err) {
      const nextFailures = failedAttempts + 1;
      setFailedAttempts(nextFailures);
      if (nextFailures >= 2) {
        setCooldownSeconds(Math.min(30, 2 ** (nextFailures - 1)));
      }
      setTurnstileResetSignal((n) => n + 1);
      setError(
        err instanceof Error ? err.message : "Incorrect email or password. Please try again.",
      );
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
      const challenge = await adminClient.auth.mfa.challenge({
        factorId: mfaChallenge.factorId,
      });
      if (challenge.error || !challenge.data) {
        throw new Error(challenge.error?.message ?? "Could not start 2FA challenge.");
      }
      const verifyRes = await adminClient.auth.mfa.verify({
        factorId: mfaChallenge.factorId,
        challengeId: challenge.data.id,
        code: mfaCode.trim(),
      });
      if (verifyRes.error) {
        throw new Error("Invalid 6-digit authenticator code.");
      }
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
              Open your authenticator app and enter the verification code for this organiser
              account.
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
