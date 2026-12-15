import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import { computeProfileCompletion } from "./dashboard-state";
import type { Participant } from "./types";

export function ProfileSummaryCard({
  me,
  compact = false,
}: {
  me: Participant;
  compact?: boolean;
}) {
  const courseText = me.course === "Other" ? me.course_other : me.course;
  const completion = computeProfileCompletion(me);
  const [expanded, setExpanded] = useState(!compact);

  useEffect(() => {
    setExpanded(!compact);
  }, [compact]);

  const showDetails = !compact || expanded;
  const compactSummary = [me.full_name, me.college, me.phone ? `+91 ${me.phone}` : "", me.email]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      id="profile-card"
      aria-label="Participant profile details"
      className="glass scroll-mt-24 rounded-3xl border border-primary/25 p-6 transition-all duration-300 motion-reduce:transition-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="section-eyebrow mb-1 text-[10px]">
            {compact ? "Profile details" : "Step 1 · Participant details"}
          </p>
          <h2 className="font-display mb-0 text-lg font-bold text-foreground sm:text-xl">
            My Profile
          </h2>
          <p className="mb-0 mt-1 text-xs text-muted-foreground">
            {me.profile_completed
              ? "Verified details ready for festival check-in and team events."
              : uiMessages.profile.completeFirstGate}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {compact && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={expanded}
              aria-controls="profile-summary-details"
              onClick={() => setExpanded((prev) => !prev)}
              className="min-h-11 rounded-xl px-3"
            >
              {expanded ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{expanded ? "Hide details" : "Show details"}</span>
            </Button>
          )}
          <Button
            asChild
            variant={me.profile_completed ? "outline" : "hero"}
            size="sm"
            className="min-h-11 rounded-xl px-4"
          >
            <Link to="/profile">
              <UserCog className="h-4 w-4" aria-hidden="true" />
              <span>
                {me.profile_completed ? "Edit profile" : uiMessages.profile.completeFirstButton}
              </span>
            </Link>
          </Button>
        </div>
      </div>

      {!me.profile_completed && completion.missingFields.length > 0 && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-amber/40 bg-amber/10 p-4 text-left"
        >
          <p className="mb-0 flex items-center gap-2 text-xs font-semibold text-amber sm:text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Missing required details ({completion.completedCount}/{completion.totalCount}{" "}
              completed)
            </span>
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {completion.missingFields.map((field) => (
              <span
                key={field}
                className="rounded-lg border border-amber/35 bg-background/60 px-2.5 py-1 text-xs font-medium text-foreground"
              >
                {field}
              </span>
            ))}
          </div>
        </div>
      )}

      {me.profile_completed && (
        <p className="mb-0 mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>All required profile fields verified ({completion.percent}%).</span>
        </p>
      )}

      {showDetails ? (
        <dl id="profile-summary-details" className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Full name
            </dt>
            <dd className="mt-1 break-words font-medium text-foreground">
              {me.full_name || "Not added yet"}
            </dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">Mobile</dt>
            <dd className="mt-1 font-medium text-foreground">
              {me.phone ? `+91 ${me.phone}` : "Not added yet"}
            </dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3 sm:col-span-2">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">College</dt>
            <dd className="mt-1 break-words font-medium text-foreground">
              {me.college || "Not added yet"}
            </dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Course &amp; Branch
            </dt>
            <dd className="mt-1 break-words font-medium text-foreground">
              {[courseText, me.branch].filter(Boolean).join(" · ") || "Not added yet"}
            </dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Year / Semester
            </dt>
            <dd className="mt-1 font-medium text-foreground">{me.year || "Not added yet"}</dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
              City &amp; State
            </dt>
            <dd className="mt-1 break-words font-medium text-foreground">
              {[me.city, me.state].filter(Boolean).join(", ") || "Not added yet"}
            </dd>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/40 p-3">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Verified Google email
            </dt>
            <dd className="mt-1 truncate font-medium text-foreground">{me.email}</dd>
          </div>
        </dl>
      ) : (
        <p
          id="profile-summary-details"
          className="mb-0 mt-3 truncate rounded-xl border border-border/60 bg-background/40 px-3.5 py-2.5 text-xs text-muted-foreground sm:text-sm"
        >
          {compactSummary}
        </p>
      )}
    </section>
  );
}
