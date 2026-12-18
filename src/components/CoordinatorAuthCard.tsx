import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, KeyRound, ShieldCheck } from "lucide-react";
import { signInOrganiserWithPassword, verifyOrganiserMfaFactor } from "@/lib/admin-auth-client";
import { adminClient } from "@/lib/admin-client";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TURNSTILE_SITE_KEY = (
  import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined
)?.trim();

/**
 * Coordinator & team-member email/password login card shown cleanly on `/auth`.
 * Uses the isolated `adminClient` session and DB role checks so student sessions
 * remain Google-only and can never elevate into organiser/coordinator tools.
 */
export function CoordinatorAuthCard() {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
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

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || cooldownSeconds > 0) return;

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
      await navigate({ to: "/admin", replace: true });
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

  const handleMfaSubmit = async (event: React.FormEvent) => {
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
      await navigate({ to: "/admin", replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "2FA verification failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-5 border-t border-border/70 pt-4">
      <button
        type="button"
        onClick={() => {
          setExpanded((v) => !v);
          setError("");
        }}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/40 px-3.5 py-2.5 text-left text-xs font-medium text-foreground/90 transition-colors hover:border-primary/40 hover:bg-secondary/50"
      >
        <span className="flex items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Coordinator or Organiser Team? Sign in with Email &amp; Password</span>
        </span>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="mt-3 rounded-xl border border-primary/25 bg-background/55 p-4">
          {mfaChallenge ? (
            <form onSubmit={handleMfaSubmit} className="space-y-3">
              <p className="mb-0 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Enter 6-digit 2FA code
              </p>
              <Input
                aria-label="Authenticator code"
                inputMode="numeric"
                maxLength={6}
                required
                placeholder="123456"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="font-mono text-center tracking-widest"
              />
              {error && (
                <p role="alert" className="mb-0 text-xs text-destructive">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={busy || mfaCode.trim().length < 6}
                  className="min-h-10 flex-1 rounded-lg"
                >
                  {busy ? "Verifying…" : "Verify & open console"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void adminClient.auth.signOut();
                    setMfaChallenge(null);
                    setMfaCode("");
                    setError("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <p className="mb-0 text-xs text-muted-foreground">
                For authorised coordinators and organising team members granted console access.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="coord-email" className="text-xs">
                  Team / Coordinator Email
                </Label>
                <Input
                  id="coord-email"
                  type="email"
                  autoComplete="username"
                  required
                  placeholder="coordinator@kashiit.ac.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coord-password" className="text-xs">
                  Password
                </Label>
                <Input
                  id="coord-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="Enter team password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <TurnstileWidget
                siteKey={TURNSTILE_SITE_KEY}
                theme="dark"
                onTokenChange={handleTokenChange}
                resetSignal={turnstileResetSignal}
              />

              {error && (
                <p role="alert" className="mb-0 text-xs text-destructive">
                  {error}
                </p>
              )}
              {cooldownSeconds > 0 && (
                <p role="status" className="mb-0 text-xs text-amber">
                  Wait {cooldownSeconds}s before trying again.
                </p>
              )}

              <Button
                type="submit"
                variant="outline"
                disabled={
                  busy || cooldownSeconds > 0 || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)
                }
                className="min-h-10 w-full rounded-xl font-semibold"
              >
                {busy
                  ? "Verifying team access…"
                  : cooldownSeconds > 0
                    ? `Try again in ${cooldownSeconds}s`
                    : "Sign in to Control Room"}
              </Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
