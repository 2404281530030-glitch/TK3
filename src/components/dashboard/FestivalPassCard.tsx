import { Lock, QrCode, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DEFAULT_LOGO_PATH, DEFAULT_SITE_NAME } from "@/lib/date-utils";
import type { Participant } from "./types";

export function FestivalPassCard({
  me,
  paid,
  festivalTitle = DEFAULT_SITE_NAME,
  logoUrl,
}: {
  me: Participant;
  paid: boolean;
  festivalTitle?: string;
  logoUrl?: string | null;
}) {
  const academicText = [me.course === "Other" ? me.course_other : me.course, me.branch, me.year]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      aria-label="Festival Pass"
      className="glass glow-sky relative overflow-hidden rounded-3xl border border-primary/35 p-6 transition-all duration-300 motion-reduce:transition-none"
    >
      <div
        aria-hidden="true"
        className="bg-gradient-brand pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full opacity-25 blur-2xl"
      />

      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <img
            src={logoUrl || DEFAULT_LOGO_PATH}
            alt={festivalTitle}
            width={36}
            height={36}
            className="h-9 w-9 rounded-full object-contain ring-1 ring-primary/40"
          />
          <div>
            <p className="section-eyebrow mb-0 text-[10px]">Festival Pass</p>
            <p className="font-display mb-0 text-sm font-bold text-foreground">{festivalTitle}</p>
          </div>
        </div>
        <Badge
          variant={paid ? "default" : "outline"}
          className={
            paid
              ? "border-success/40 bg-success/15 text-success"
              : "border-amber/40 bg-amber/10 text-amber"
          }
        >
          {paid ? "Active" : "Locked"}
        </Badge>
      </div>

      <div className="relative mt-6">
        <p className="mb-0 text-[11px] uppercase tracking-widest text-muted-foreground">
          Participant Code
        </p>
        <p className="font-display text-gradient mb-0 mt-1 text-3xl font-black tracking-wide">
          {me.participant_code}
        </p>
      </div>

      <div className="relative mt-5 space-y-1 border-t border-border/70 pt-4 text-sm">
        <p className="mb-0 font-semibold text-foreground">{me.full_name || "Name not set"}</p>
        <p className="mb-0 text-xs text-muted-foreground">{me.college || "College not added"}</p>
        {academicText && <p className="mb-0 text-xs text-muted-foreground">{academicText}</p>}
      </div>

      {/* Reserved authentic QR slot: never shows a fake QR code */}
      <div className="relative mt-5 rounded-2xl border border-dashed border-primary/35 bg-background/60 p-4 text-center">
        {paid ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-success/40 bg-success/10 text-success">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="mb-0 text-xs font-semibold text-foreground">
              Pass Verified · QR Slot Ready
            </p>
            <p className="mb-0 text-[11px] text-muted-foreground">
              Your scannable gate QR e-pass will appear here ahead of check-in.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-secondary/40 text-muted-foreground">
              <QrCode className="h-5 w-5 opacity-45" aria-hidden="true" />
              <Lock className="-ml-2 mt-3 h-3.5 w-3.5 text-amber" aria-hidden="true" />
            </div>
            <p className="mb-0 text-xs font-semibold text-foreground">
              Your pass unlocks after payment
            </p>
            <p className="mb-0 text-[11px] text-muted-foreground">
              Complete your profile and festival pass fee to activate check-in.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
