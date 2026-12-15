import { Link } from "@tanstack/react-router";
import { UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";
import type { Participant } from "./types";

export function ProfileSummaryCard({ me, compact }: { me: Participant; compact?: boolean }) {
  const courseText = me.course === "Other" ? me.course_other : me.course;
  return (
    <div className="glass rounded-2xl border border-primary/20 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">
            {compact ? "My profile" : "1. Your participant profile"}
          </h2>
          <p className="text-xs text-muted-foreground">
            {me.profile_completed
              ? "Verified profile ready for fee payment & team events."
              : uiMessages.profile.completeFirstGate}
          </p>
        </div>
        <Button
          asChild
          variant={me.profile_completed ? "outline" : "hero"}
          size="sm"
          className="min-h-11 rounded-xl"
        >
          <Link to="/profile">
            <UserCog className="h-4 w-4" aria-hidden="true" />
            {me.profile_completed ? "Edit profile" : uiMessages.profile.completeFirstButton}
          </Link>
        </Button>
      </div>

      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Full name</dt>
          <dd className="font-medium">{me.full_name || "Not added yet"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Mobile</dt>
          <dd className="font-medium">{me.phone ? `+91 ${me.phone}` : "Not added yet"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">College</dt>
          <dd className="font-medium">{me.college || "Not added yet"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Academic</dt>
          <dd className="font-medium">
            {[courseText, me.branch, me.year].filter(Boolean).join(" · ") || "Not added yet"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Location</dt>
          <dd className="font-medium">
            {[me.city, me.state].filter(Boolean).join(", ") || "Not added yet"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Verified email</dt>
          <dd className="truncate font-medium">{me.email}</dd>
        </div>
      </dl>
    </div>
  );
}
