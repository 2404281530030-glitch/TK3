import { Link } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { formatEditionLabel, type PublicEvent, type PublicSiteSettings } from "@/lib/types/events";
import { cn } from "@/lib/utils";

export interface RegisterHeroSectionProps {
  settings: PublicSiteSettings | null;
  events: readonly PublicEvent[];
  user: { id: string } | null;
  profileCompleted: boolean;
  onContinueWithGoogle?: (() => void | Promise<void>) | undefined;
  googleBusy?: boolean;
  onSignInLinkClick?: (() => void) | undefined;
  darkSurface?: boolean;
}

const PASS_BENEFITS = [
  "Unique random participant ID",
  "Personal schedule & venues",
  "Team creation & invites",
  "Certificate of participation",
] as const;

export function RegisterHeroSection({
  settings,
  user,
  profileCompleted,
  onContinueWithGoogle,
  googleBusy = false,
  onSignInLinkClick,
  darkSurface = false,
}: RegisterHeroSectionProps) {
  const editionTitle = formatEditionLabel(settings);
  const maxEvents = settings?.maxEvents ?? 4;
  const baseFee = settings?.feeAmount ?? 199;
  const open = settings?.registrationsOpen ?? true;

  const googleCtaLabel = googleBusy
    ? uiMessages.auth.redirectingButton
    : user
      ? profileCompleted
        ? "Go to my dashboard"
        : uiMessages.profile.completeFirstGate
      : "Continue with Google";

  return (
    <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-10">
      <div>
        <p className="section-eyebrow text-[#00C8FF]">Registration</p>
        <h1
          className={cn(
            "font-display mt-2 text-3xl font-black leading-[1.08] sm:text-4xl md:text-5xl",
            darkSurface ? "text-white" : "text-foreground",
          )}
        >
          Get your <span className="text-gradient">{editionTitle}</span> pass
        </h1>
        <p
          className={cn(
            "mt-4 max-w-xl text-base leading-relaxed sm:text-lg",
            darkSurface ? "text-slate-300" : "text-muted-foreground",
          )}
        >
          One base registration unlocks participation in up to {maxEvents} published events across
          departments.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-4">
          {open ? (
            user && !profileCompleted ? (
              <Button asChild variant="hero" size="lg" className="min-h-12 px-7">
                <Link to="/profile" onClick={onSignInLinkClick}>
                  {uiMessages.profile.completeFirstGate}
                </Link>
              </Button>
            ) : user ? (
              <Button asChild variant="hero" size="lg" className="min-h-12 px-7">
                <Link to="/dashboard" onClick={onSignInLinkClick}>
                  Go to my dashboard
                </Link>
              </Button>
            ) : onContinueWithGoogle ? (
              <Button
                type="button"
                variant="hero"
                size="lg"
                disabled={googleBusy}
                onClick={() => void onContinueWithGoogle()}
                className="min-h-12 px-7 shadow-[0_0_28px_-6px_rgba(0,168,255,0.65)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_0_34px_-4px_rgba(239,71,123,0.55)]"
              >
                {googleCtaLabel}
              </Button>
            ) : (
              <Button asChild variant="hero" size="lg" className="min-h-12 px-7">
                <Link to="/auth" search={{ returnTo: "/profile" }}>
                  Continue with Google
                </Link>
              </Button>
            )
          ) : (
            <p className="rounded-full border border-warning/50 px-4 py-2 text-sm text-warning">
              Registrations are currently closed
            </p>
          )}

          {!user && (
            <Link
              to="/auth"
              onClick={onSignInLinkClick}
              className={cn(
                "text-sm font-medium transition-colors",
                darkSurface
                  ? "text-slate-300 hover:text-[#00C8FF]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Already registered? Sign in
            </Link>
          )}
        </div>
      </div>

      <div
        className={cn(
          "relative overflow-hidden rounded-3xl border p-6 text-center sm:p-8",
          darkSurface
            ? "border-[#00C8FF]/30 bg-[#0B1424]/88 text-white shadow-[0_0_40px_-10px_rgba(0,168,255,0.45)] backdrop-blur-xl"
            : "glass glow border-[#00C8FF]/25",
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-14 -top-14 h-40 w-40 rounded-full bg-[#00A8FF]/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -left-14 h-40 w-40 rounded-full bg-[#EF477B]/12 blur-3xl"
        />

        <div className="relative">
          <p
            className={cn(
              "text-xs font-semibold uppercase tracking-[0.2em] sm:text-sm",
              darkSurface ? "text-slate-300" : "text-muted-foreground",
            )}
          >
            Base Festival Pass
          </p>
          <p className="font-display text-gradient mt-2 text-5xl font-black tabular-nums sm:text-6xl">
            ₹{baseFee}
          </p>
          <p
            className={cn(
              "mx-auto mt-2 max-w-md text-xs leading-relaxed sm:text-sm",
              darkSurface ? "text-slate-300" : "text-muted-foreground",
            )}
          >
            per person · covers up to {maxEvents} Base Pass events (Hackathon and standalone events
            have their own direct pass)
          </p>
          <ul
            className={cn(
              "mt-6 space-y-2.5 text-left text-sm",
              darkSurface ? "text-slate-100" : "text-foreground",
            )}
          >
            {PASS_BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span>{benefit}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
