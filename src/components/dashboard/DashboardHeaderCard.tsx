import { useState } from "react";
import { Check, CheckCircle2, Clock, Copy, Mail } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getDisplayInitials } from "./dashboard-state";
import type { Participant } from "./types";

export function DashboardHeaderCard({
  me,
  signedInEmail,
}: {
  me: Participant;
  signedInEmail?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const displayEmail = signedInEmail || me.email;
  const initials = getDisplayInitials(me.full_name, displayEmail);
  const paid = me.payment_status === "paid";

  const copyId = async () => {
    try {
      await window.navigator.clipboard.writeText(me.participant_code);
      setCopied(true);
      toast.success("Participant ID copied");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Could not copy automatically");
    }
  };

  return (
    <section
      aria-label="Participant overview"
      className="glass glow-sky relative overflow-hidden rounded-3xl border border-primary/30 p-6 transition-all duration-300 motion-reduce:transition-none sm:p-7"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-primary/15 blur-3xl"
      />

      <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar className="h-16 w-16 shrink-0 border-2 border-primary/50 shadow-md">
            {me.avatarUrl && <AvatarImage src={me.avatarUrl} alt={me.full_name || "Participant"} />}
            <AvatarFallback className="bg-primary/15 font-display text-base font-bold text-primary">
              {initials}
            </AvatarFallback>
          </Avatar>

          <div className="min-w-0">
            <p className="section-eyebrow mb-1">Participant Hub</p>
            <h1 className="font-display mb-0 truncate text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
              {me.full_name || "Welcome, Participant"}
            </h1>
            <p className="mb-0 mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground sm:text-sm">
              <Mail className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">Signed in as {displayEmail}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-col items-start gap-2.5 sm:items-end">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/35 bg-background/70 px-3.5 py-2">
            <div className="text-left">
              <span className="block text-[10px] uppercase tracking-widest text-muted-foreground">
                Participant ID
              </span>
              <span className="font-display text-gradient text-base font-black tracking-wide sm:text-lg">
                {me.participant_code}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={copyId}
              aria-label="Copy participant ID"
              className="min-h-10 rounded-xl border-primary/30 px-3 text-xs"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </Button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Badge
              variant={me.profile_completed ? "default" : "outline"}
              className={
                me.profile_completed
                  ? "border-success/40 bg-success/15 text-success hover:bg-success/20"
                  : "border-amber/50 bg-amber/10 text-amber"
              }
            >
              {me.profile_completed ? (
                <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />
              ) : (
                <Clock className="mr-1 h-3 w-3" aria-hidden="true" />
              )}
              {me.profile_completed ? "Profile complete" : "Profile incomplete"}
            </Badge>

            <Badge
              variant={paid ? "default" : "outline"}
              className={
                paid
                  ? "border-primary/40 bg-primary/15 text-primary hover:bg-primary/20"
                  : "border-border text-muted-foreground"
              }
            >
              {paid ? `Pass active · ₹${me.amount_paid}` : "Fee pending"}
            </Badge>
          </div>
        </div>
      </div>
    </section>
  );
}
