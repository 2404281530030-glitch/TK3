import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { adminClient } from "@/lib/admin-client";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TURNSTILE_SITE_KEY = (
  import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined
)?.trim();

export function AdminLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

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
      if (role.error || !role.data) {
        await adminClient.auth.signOut();
        throw new Error("Incorrect email or password. Please try again.");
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

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5">
        <img
          src="/techkriti-logo.png"
          alt="Techkriti 3.0"
          className="mx-auto h-24 w-24 rounded-full object-contain"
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
          disabled={busy || cooldownSeconds > 0 || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)}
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
    </main>
  );
}
