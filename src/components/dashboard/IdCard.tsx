import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { Participant } from "./types";

export function IdCard({ me, paid }: { me: Participant; paid: boolean }) {
  const initials = (me.full_name || "TK")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] ?? "")
    .join("")
    .toUpperCase();

  return (
    <div className="glass glow relative overflow-hidden rounded-2xl p-6">
      <div className="bg-gradient-brand absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-30 blur-2xl" />
      <div className="flex items-center justify-between gap-3">
        <img
          src="/techkriti-logo.png"
          alt="Techkriti 3.0"
          className="h-10 w-10 rounded-full object-contain"
        />
        <Avatar className="h-12 w-12 border border-primary/40">
          {me.avatarUrl && <AvatarImage src={me.avatarUrl} alt={me.full_name || "Participant"} />}
          <AvatarFallback className="bg-primary/15 font-display text-xs font-bold text-primary">
            {initials}
          </AvatarFallback>
        </Avatar>
      </div>
      <p className="mt-6 text-xs uppercase tracking-widest text-muted-foreground">Participant ID</p>
      <p className="font-display text-gradient text-3xl font-black">{me.participant_code}</p>
      <p className="mt-4 font-semibold">{me.full_name || "—"}</p>
      <p className="text-sm text-muted-foreground">{me.college || "College not set"}</p>
      <p className="text-sm text-muted-foreground">
        {[me.course === "Other" ? me.course_other : me.course, me.branch, me.year]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <Badge className="mt-4" variant={paid ? "default" : "outline"}>
        {paid ? `Fee paid · ₹${me.amount_paid}` : "Fee pending"}
      </Badge>
      <p className="mt-3 text-xs text-muted-foreground">
        Share your ID with team leaders so they can add you to a team.
      </p>
    </div>
  );
}
