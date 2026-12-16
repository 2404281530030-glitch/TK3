import { CalendarCheck2, CreditCard, UserCheck2, Users } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

export function QuickStatsGrid({
  profilePercent,
  paid,
  amountPaid,
  eventsJoined,
  maxEvents,
  eventsLoading,
  teamsCount,
  invitesCount,
}: {
  profilePercent: number;
  paid: boolean;
  amountPaid: number;
  eventsJoined: number;
  maxEvents: number;
  eventsLoading: boolean;
  teamsCount: number;
  invitesCount: number;
}) {
  const teamHeadline = !paid
    ? "Locked"
    : teamsCount > 0
      ? `${teamsCount} active`
      : invitesCount > 0
        ? `${invitesCount} invite${invitesCount === 1 ? "" : "s"}`
        : "Solo / None";

  const cards = [
    {
      label: "Profile completion",
      value: `${profilePercent}%`,
      hint: profilePercent === 100 ? "Ready for events" : "Finish required fields",
      icon: UserCheck2,
      accent: profilePercent === 100 ? "text-success" : "text-amber",
      loading: false,
      href: "#profile-card",
    },
    {
      label: "Payment status",
      value: paid ? "Paid" : "Pending",
      hint: paid ? `₹${amountPaid} confirmed` : "Pass fee required",
      icon: CreditCard,
      accent: paid ? "text-primary" : "text-amber",
      loading: false,
      href: "#payment-card",
    },
    {
      label: "Events joined",
      value: `${eventsJoined} / ${maxEvents}`,
      hint: paid ? "Max slots per pass" : "Unlocks after payment",
      icon: CalendarCheck2,
      accent: "text-primary",
      loading: eventsLoading,
      href: paid ? "#my-events" : "#payment-card",
    },
    {
      label: "Team status",
      value: teamHeadline,
      hint: invitesCount > 0 ? "Pending team invites" : "Collaborate with peers",
      icon: Users,
      accent: teamsCount > 0 ? "text-success" : "text-azure",
      loading: eventsLoading,
      href: invitesCount > 0 ? "#team-invites" : paid ? "#my-events" : "#payment-card",
    },
  ];

  return (
    <section aria-label="Quick summary stats" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((card) => (
        <a
          key={card.label}
          href={card.href}
          className="glass block rounded-2xl border border-border/80 p-4 no-underline transition-colors duration-200 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {card.label}
            </span>
            <card.icon className={`h-4 w-4 shrink-0 ${card.accent}`} aria-hidden="true" />
          </div>
          {card.loading ? (
            <Skeleton className="mt-2 h-7 w-16 rounded-md" />
          ) : (
            <p className="font-display mb-0 mt-2 text-2xl font-black text-foreground">
              {card.value}
            </p>
          )}
          <p className="mb-0 mt-1 text-xs text-muted-foreground">{card.hint}</p>
        </a>
      ))}
    </section>
  );
}
