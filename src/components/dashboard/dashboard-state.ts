import { isValidCollegeName } from "@/lib/validation/profile";
import type { Participant } from "./types";

export interface ProfileCompletionSummary {
  completedCount: number;
  totalCount: number;
  percent: number;
  missingFields: string[];
}

export function computeProfileCompletion(me: Participant): ProfileCompletionSummary {
  const checks: Array<{ label: string; filled: boolean }> = [
    { label: "Full name", filled: Boolean(me.full_name?.trim()) },
    { label: "Mobile number", filled: Boolean(me.phone?.trim()) },
    { label: "College", filled: isValidCollegeName(me.college ?? "") },
    {
      label: me.course === "Other" ? "Course details" : "Course",
      filled:
        Boolean(me.course?.trim()) && (me.course !== "Other" || Boolean(me.course_other?.trim())),
    },
    { label: "Year / Semester", filled: Boolean(me.year?.trim()) },
    { label: "City", filled: Boolean(me.city?.trim()) },
    { label: "State", filled: Boolean(me.state?.trim()) },
  ];

  const missingFields = checks.filter((c) => !c.filled).map((c) => c.label);
  const completedCount = checks.length - missingFields.length;
  const totalCount = checks.length;
  const percent = Math.round((completedCount / totalCount) * 100);

  return { completedCount, totalCount, percent, missingFields };
}

export type DashboardStepKey =
  | "complete_profile"
  | "registrations_closed"
  | "pay_fee"
  | "review_invites"
  | "pick_events"
  | "form_team"
  | "pick_more_events"
  | "all_set";

export interface DashboardNextStepInput {
  profileCompleted: boolean;
  hasValidCollege?: boolean;
  paid: boolean;
  hasBasePass?: boolean;
  registrationsOpen: boolean;
  feeAmount: number;
  eventsCount: number;
  maxEvents: number;
  pendingInvitesCount: number;
  hasTeamEventWithoutTeam: boolean;
}

export interface DashboardNextStep {
  key: DashboardStepKey;
  badge: string;
  title: string;
  description: string;
  ctaLabel: string;
  ctaType: "link" | "anchor" | "none";
  ctaTarget?: string;
  tone: "amber" | "sky" | "success" | "muted";
}

/**
 * Pure deterministic selector for the student dashboard "Your next step" banner.
 * Follows the exact DB gating sequence: profile -> payment -> events/teams -> all set.
 */
export function getDashboardNextStep(input: DashboardNextStepInput): DashboardNextStep {
  if (!input.profileCompleted || input.hasValidCollege === false) {
    return {
      key: "complete_profile",
      badge: "Step 1 · Action needed",
      title: "Complete your participant profile",
      description:
        "Add your college, course, phone, and city details to unlock registration fee payment and event sign-ups.",
      ctaLabel: "Complete profile",
      ctaType: "link",
      ctaTarget: "/profile",
      tone: "amber",
    };
  }

  if (!input.paid && !input.registrationsOpen) {
    return {
      key: "registrations_closed",
      badge: "Registrations paused",
      title: "Registrations are currently closed",
      description:
        "Your profile is saved cleanly. Registration fee checkout will open when the organising committee re-opens entries.",
      ctaLabel: "Explore events",
      ctaType: "link",
      ctaTarget: "/events",
      tone: "muted",
    };
  }

  if (!input.paid) {
    return {
      key: "pay_fee",
      badge: "Step 2 · Unlock your pass",
      title: `Pay the ₹${input.feeAmount} festival pass fee`,
      description: `Choose the ₹${input.feeAmount} Base Pass (up to ${input.maxEvents} fest events) or register separately for Hackathon below.`,
      ctaLabel: `View payment options`,
      ctaType: "anchor",
      ctaTarget: "#payment-card",
      tone: "sky",
    };
  }

  const hasBasePass = input.hasBasePass ?? input.paid;
  if (!hasBasePass && !input.hasTeamEventWithoutTeam) {
    return {
      key: "all_set",
      badge: "Standalone Pass Active",
      title: "Hackathon pass confirmed",
      description:
        "Your standalone event registration is active. Want to join other fest competitions too? Unlock the Base Pass anytime.",
      ctaLabel: "Unlock Base Pass",
      ctaType: "anchor",
      ctaTarget: "#payment-card",
      tone: "sky",
    };
  }

  if (input.pendingInvitesCount > 0 && input.eventsCount < input.maxEvents) {
    return {
      key: "review_invites",
      badge: "Team invite waiting",
      title:
        input.pendingInvitesCount === 1
          ? "You have 1 pending team request"
          : `You have ${input.pendingInvitesCount} pending team requests`,
      description: "Accept or decline team invitations below so your event roster is confirmed.",
      ctaLabel: "Review invites",
      ctaType: "anchor",
      ctaTarget: "#team-invites",
      tone: "sky",
    };
  }

  if (input.eventsCount === 0) {
    return {
      key: "pick_events",
      badge: "Step 3 · Choose events",
      title: `Pick up to ${input.maxEvents} events`,
      description:
        "Your festival pass is active. Join solo challenges or create a team for group competitions below.",
      ctaLabel: "Browse events",
      ctaType: "anchor",
      ctaTarget: "#browse-events",
      tone: "sky",
    };
  }

  if (input.hasTeamEventWithoutTeam) {
    return {
      key: "form_team",
      badge: "Team setup",
      title: "Create or join a team for your team event",
      description:
        "Share your Participant ID with your team leader or create your own team card under My Events.",
      ctaLabel: "Go to My Events",
      ctaType: "anchor",
      ctaTarget: "#my-events",
      tone: "amber",
    };
  }

  if (input.eventsCount < input.maxEvents) {
    const remaining = input.maxEvents - input.eventsCount;
    return {
      key: "pick_more_events",
      badge: "All set · Slots open",
      title: `You're registered! ${remaining} event ${remaining === 1 ? "slot" : "slots"} left`,
      description: `You have joined ${input.eventsCount} of ${input.maxEvents} allowed events. Add another challenge anytime before deadlines close.`,
      ctaLabel: "Add more events",
      ctaType: "anchor",
      ctaTarget: "#browse-events",
      tone: "success",
    };
  }

  return {
    key: "all_set",
    badge: "All set",
    title: "You're all set for Techकृति 3.0!",
    description: `All ${input.eventsCount} event slots are filled and your festival pass is active. Keep your Participant ID handy on fest day.`,
    ctaLabel: "View My Events",
    ctaType: "anchor",
    ctaTarget: "#my-events",
    tone: "success",
  };
}

export function getDisplayInitials(name?: string | null, email?: string | null): string {
  const cleanName = (name ?? "").trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).slice(0, 2);
    const chars = parts.map((part) => Array.from(part)[0] ?? "").join("");
    if (chars) return chars.toUpperCase();
  }
  const emailChar = Array.from((email ?? "").trim())[0];
  return emailChar ? emailChar.toUpperCase() : "TK";
}
