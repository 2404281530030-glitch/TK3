import { useState, type FormEvent } from "react";
import { ChevronDown, KeyRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { markBrowserSessionAlive } from "@/lib/browser-session";
import { clearWelcomeMarker } from "@/lib/post-login";
import { signInReviewerWithPassword } from "@/lib/staff-login.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const REVIEWER_LOGIN_ENABLED = import.meta.env["VITE_REVIEWER_LOGIN_ENABLED"] !== "false";

/**
 * Collapsible email+password sign-in panel for pre-provisioned verification / reviewer accounts.
 * Disabled cleanly via `VITE_REVIEWER_LOGIN_ENABLED=false`; never exposes self-signup.
 */
export function ReviewerSignInPanel({
  disabled = false,
  onSignedIn,
}: {
  disabled?: boolean;
  onSignedIn?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!REVIEWER_LOGIN_ENABLED) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || disabled) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@") || password.length < 8) {
      setError("Enter a valid verification email and password.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      markBrowserSessionAlive();
      clearWelcomeMarker();
      const loginRes = await signInReviewerWithPassword({
        data: { email: cleanEmail, password },
      });
      if (!loginRes.ok) {
        setError(loginRes.message);
        return;
      }
      const { error: authErr } = await supabase.auth.setSession({
        access_token: loginRes.accessToken,
        refresh_token: loginRes.refreshToken,
      });
      if (authErr) {
        setError("Invalid email or password.");
        return;
      }
      setPassword("");
      onSignedIn?.();
    } catch {
      setError("Unable to sign in right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-border/70 bg-background/40">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setError(null);
        }}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="flex items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Payment Verification / Demo Account Sign-In</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <form onSubmit={handleSubmit} className="space-y-3 border-t border-border/60 p-3.5">
          {error && (
            <p role="alert" className="mb-0 text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          <div>
            <label
              htmlFor="reviewer-email"
              className="mb-1 block text-[11px] font-medium text-muted-foreground"
            >
              Test account email
            </label>
            <Input
              id="reviewer-email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              disabled={submitting || disabled}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="verify@example.com"
              required
              className="h-9 text-xs"
            />
          </div>
          <div>
            <label
              htmlFor="reviewer-password"
              className="mb-1 block text-[11px] font-medium text-muted-foreground"
            >
              Password
            </label>
            <Input
              id="reviewer-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={submitting || disabled}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              required
              className="h-9 text-xs"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={submitting || disabled}
            className="min-h-9 w-full rounded-lg text-xs font-semibold"
          >
            {submitting ? "Signing in…" : "Sign in with Email & Password"}
          </Button>
        </form>
      )}
    </div>
  );
}
