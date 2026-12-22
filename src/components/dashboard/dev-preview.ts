import type { User } from "@supabase/supabase-js";
import type { PublicEvent } from "@/lib/types/events";
import type { Invite, Participant, Reg, Roster, Team } from "./types";

export type DashboardDevPreviewPreset =
  "incomplete" | "unpaid" | "paid" | "invites" | "paused" | "full";

export const DEV_PREVIEW_PRESETS: ReadonlyArray<{
  id: DashboardDevPreviewPreset;
  label: string;
}> = [
  { id: "incomplete", label: "Incomplete Profile" },
  { id: "unpaid", label: "Unpaid Pass" },
  { id: "paid", label: "Paid + Teams" },
  { id: "invites", label: "Pending Invites" },
  { id: "paused", label: "Registrations Paused" },
  { id: "full", label: "All Slots Full" },
];

const VALID_PRESETS = new Set<string>(DEV_PREVIEW_PRESETS.map((p) => p.id));

/**
 * Returns true only in Vite development mode (`import.meta.env.DEV`) when `?devPreview` is present.
 * Always returns false in production builds so Vite eliminates preview data from client bundles.
 */
export function isDashboardDevPreview(searchStr?: string): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") {
    return false;
  }
  const params = new URLSearchParams(searchStr ?? window.location.search);
  if (!params.has("devPreview")) return false;
  const raw = (params.get("devPreview") ?? "").trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off";
}

export function getDevPreviewPreset(searchStr?: string): DashboardDevPreviewPreset {
  if (!import.meta.env.DEV || typeof window === "undefined") {
    return "paid";
  }
  const params = new URLSearchParams(searchStr ?? window.location.search);
  const raw = (params.get("devPreview") ?? "").trim().toLowerCase();
  return VALID_PRESETS.has(raw) ? (raw as DashboardDevPreviewPreset) : "paid";
}

export function getDevPreviewUser(): User {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    aud: "authenticated",
    role: "authenticated",
    email: "aarav.sharma@kit.ac.in",
    email_confirmed_at: "2026-12-10T09:00:00.000Z",
    phone: "",
    confirmed_at: "2026-12-10T09:00:00.000Z",
    last_sign_in_at: "2026-12-15T09:00:00.000Z",
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: { full_name: "Aarav Sharma" },
    identities: [],
    created_at: "2026-12-10T09:00:00.000Z",
    updated_at: "2026-12-15T09:00:00.000Z",
  } as User;
}

const PREVIEW_EVENTS: PublicEvent[] = [
  {
    id: "preview-ev-1",
    slug: "robo-wars",
    title: "Robo Wars",
    department: "Robotics & Mechatronics",
    typeLabel: "Team · 2–4",
    brief: "Head-to-head combat robotics arena.",
    description: "Build and battle custom combat bots in the main arena.",
    rules: ["Max weight 15 kg", "Wireless control required"],
    isTeam: true,
    minTeam: 2,
    maxTeam: 4,
    startsAt: "2027-02-27T04:30:00.000Z",
    endsAt: "2027-02-27T08:30:00.000Z",
    venue: "Central Arena Ground",
    imageUrl: null,
    mediaKey: null,
    flagship: true,
    prize: "₹25,000",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: 40,
    seatsLeft: 14,
    registrationDeadline: "2027-02-25T18:29:00.000Z",
    coordinatorName: "Rohan Singh",
    coordinatorPhone: "9876543210",
    coordinatorEmail: "robotics@kashiit.ac.in",
    sortOrder: 1,
  },
  {
    id: "preview-ev-2",
    slug: "code-sprint",
    title: "Code Sprint",
    department: "Computer Science",
    typeLabel: "Solo",
    brief: "Timed algorithmic problem solving.",
    description: "Competitive programming contest across data structures and algorithms.",
    rules: ["Individual entry", "90-minute contest"],
    isTeam: false,
    minTeam: 1,
    maxTeam: 1,
    startsAt: "2027-02-27T09:00:00.000Z",
    endsAt: "2027-02-27T11:00:00.000Z",
    venue: "CS Lab 201",
    imageUrl: null,
    mediaKey: null,
    flagship: false,
    prize: "₹10,000",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: 80,
    seatsLeft: 32,
    registrationDeadline: "2027-02-25T18:29:00.000Z",
    coordinatorName: "Ananya Tiwari",
    coordinatorPhone: null,
    coordinatorEmail: "cse@kashiit.ac.in",
    sortOrder: 2,
  },
  {
    id: "preview-ev-3",
    slug: "circuit-hunt",
    title: "Circuit Hunt",
    department: "Electronics & ECE",
    typeLabel: "Team · 2–3",
    brief: "Hardware debugging and breadboard sprint.",
    description: "Diagnose faulty circuits and assemble working prototypes under time pressure.",
    rules: ["Components provided on-site", "No external kits"],
    isTeam: true,
    minTeam: 2,
    maxTeam: 3,
    startsAt: "2027-02-28T05:00:00.000Z",
    endsAt: "2027-02-28T07:30:00.000Z",
    venue: "ECE Lab Block B",
    imageUrl: null,
    mediaKey: null,
    flagship: false,
    prize: "₹8,000",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: 30,
    seatsLeft: 9,
    registrationDeadline: "2027-02-25T18:29:00.000Z",
    coordinatorName: "Vivek Patel",
    coordinatorPhone: "9812345678",
    coordinatorEmail: null,
    sortOrder: 3,
  },
  {
    id: "preview-ev-4",
    slug: "cad-clash",
    title: "CAD Clash",
    department: "Mechanical Engineering",
    typeLabel: "Solo",
    brief: "3D part modeling speed challenge.",
    description: "Design accurate mechanical assemblies from engineering blueprints.",
    rules: ["SolidWorks or AutoCAD", "2-hour round"],
    isTeam: false,
    minTeam: 1,
    maxTeam: 1,
    startsAt: "2027-02-28T08:30:00.000Z",
    endsAt: "2027-02-28T10:30:00.000Z",
    venue: "CAD Center",
    imageUrl: null,
    mediaKey: null,
    flagship: false,
    prize: "₹7,500",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: 50,
    seatsLeft: 21,
    registrationDeadline: "2027-02-25T18:29:00.000Z",
    coordinatorName: null,
    coordinatorPhone: null,
    coordinatorEmail: null,
    sortOrder: 4,
  },
  {
    id: "preview-ev-5",
    slug: "tech-quiz",
    title: "Tech Quiz",
    department: "Interdisciplinary",
    typeLabel: "Team · 2",
    brief: "Fast-paced science and technology quiz.",
    description: "Written prelims followed by buzzer finals on stage.",
    rules: ["Teams of 2", "No electronic devices"],
    isTeam: true,
    minTeam: 2,
    maxTeam: 2,
    startsAt: "2027-02-28T11:00:00.000Z",
    endsAt: "2027-02-28T12:30:00.000Z",
    venue: "Main Auditorium",
    imageUrl: null,
    mediaKey: null,
    flagship: false,
    prize: "₹6,000",
    feeAmount: 0,
    feeMode: "per_person",
    includedInBasePass: true,
    seatsTotal: 60,
    seatsLeft: 28,
    registrationDeadline: "2027-02-25T18:29:00.000Z",
    coordinatorName: "Priya Mishra",
    coordinatorPhone: null,
    coordinatorEmail: null,
    sortOrder: 5,
  },
];

export interface DevPreviewDashboardData {
  me: Participant;
  regs: Reg[];
  teams: Record<string, Team>;
  rosters: Record<string, Roster[]>;
  invites: Invite[];
  events: PublicEvent[];
  feeAmount: number;
  maxEvents: number;
  registrationsOpen: boolean;
  demoPassToken: string | null;
}

export const DEV_PREVIEW_DEMO_PASS_TOKEN = "TKPREVIEW-DEMO-NOT-VALID-FOR-GATE";

export function buildDevPreviewDashboardData(
  preset: DashboardDevPreviewPreset,
): DevPreviewDashboardData {
  const userId = "00000000-0000-4000-8000-000000000001";

  const baseCompleteProfile: Participant = {
    user_id: userId,
    participant_code: "TK3-8M4P9K2",
    full_name: "Aarav Sharma",
    email: "aarav.sharma@kit.ac.in",
    phone: "9876543210",
    college: "Kashi Institute of Technology, Varanasi",
    course: "B.Tech",
    course_other: "",
    branch: "Computer Science & Engineering",
    year: "3rd Year",
    gender: "male",
    city: "Varanasi",
    state: "Uttar Pradesh",
    avatar_path: null,
    profile_completed: true,
    profile_version: 2,
    profile_updated_at: "2026-12-12T10:30:00.000Z",
    payment_status: "paid",
    amount_paid: 99,
    paid_at: "2026-12-12T10:35:00.000Z",
    razorpay_order_id: "order_DEMO_TK3_0001",
    razorpay_payment_id: "pay_DEMO_TK3_0001",
    avatarUrl: null,
  };

  if (preset === "incomplete") {
    return {
      me: {
        ...baseCompleteProfile,
        phone: "",
        college: "",
        year: "",
        city: "",
        state: null,
        profile_completed: false,
        profile_version: 0,
        profile_updated_at: null,
        payment_status: "pending",
        amount_paid: 0,
        paid_at: null,
        razorpay_order_id: null,
        razorpay_payment_id: null,
      },
      regs: [],
      teams: {},
      rosters: {},
      invites: [],
      events: PREVIEW_EVENTS,
      feeAmount: 99,
      maxEvents: 4,
      registrationsOpen: true,
      demoPassToken: null,
    };
  }

  if (preset === "unpaid") {
    return {
      me: {
        ...baseCompleteProfile,
        payment_status: "pending",
        amount_paid: 0,
        paid_at: null,
        razorpay_order_id: null,
        razorpay_payment_id: null,
      },
      regs: [],
      teams: {},
      rosters: {},
      invites: [],
      events: PREVIEW_EVENTS,
      feeAmount: 99,
      maxEvents: 4,
      registrationsOpen: true,
      demoPassToken: null,
    };
  }

  const team1Id = "11111111-1111-4111-8111-111111111111";
  const team1: Team = {
    id: team1Id,
    name: "Kashi Mechs",
    event_slug: "robo-wars",
    leader_id: userId,
  };
  const team1Roster: Roster[] = [
    { participant_code: "TK3-8M4P9K2", full_name: "Aarav Sharma", status: "member" },
    { participant_code: "TK3-4N7Q2R5", full_name: "Diya Verma", status: "member" },
    { participant_code: "TK3-9W3X6Z8", full_name: "Kabir Singh", status: "pending" },
  ];

  if (preset === "invites") {
    return {
      me: baseCompleteProfile,
      regs: [{ id: "reg-1", event_slug: "code-sprint", team_id: null }],
      teams: {},
      rosters: {},
      invites: [
        {
          invite_id: "inv-1",
          team_name: "Spark Breakers",
          event_slug: "circuit-hunt",
          leader_name: "Neha Gupta",
          leader_code: "TK3-2B5C7D9",
        },
        {
          invite_id: "inv-2",
          team_name: "Byte Wizards",
          event_slug: "tech-quiz",
          leader_name: "Siddharth Rao",
          leader_code: "TK3-6H8J1K4",
        },
      ],
      events: PREVIEW_EVENTS,
      feeAmount: 99,
      maxEvents: 4,
      registrationsOpen: true,
      demoPassToken: DEV_PREVIEW_DEMO_PASS_TOKEN,
    };
  }

  if (preset === "full") {
    return {
      me: baseCompleteProfile,
      regs: [
        { id: "reg-1", event_slug: "robo-wars", team_id: team1Id },
        { id: "reg-2", event_slug: "code-sprint", team_id: null },
        { id: "reg-3", event_slug: "circuit-hunt", team_id: null },
        { id: "reg-4", event_slug: "cad-clash", team_id: null },
      ],
      teams: { [team1Id]: team1 },
      rosters: { [team1Id]: team1Roster },
      invites: [],
      events: PREVIEW_EVENTS,
      feeAmount: 99,
      maxEvents: 4,
      registrationsOpen: true,
      demoPassToken: DEV_PREVIEW_DEMO_PASS_TOKEN,
    };
  }

  if (preset === "paused") {
    return {
      me: baseCompleteProfile,
      regs: [
        { id: "reg-1", event_slug: "robo-wars", team_id: team1Id },
        { id: "reg-2", event_slug: "code-sprint", team_id: null },
      ],
      teams: { [team1Id]: team1 },
      rosters: { [team1Id]: team1Roster },
      invites: [],
      events: PREVIEW_EVENTS,
      feeAmount: 99,
      maxEvents: 4,
      registrationsOpen: false,
      demoPassToken: DEV_PREVIEW_DEMO_PASS_TOKEN,
    };
  }

  // Default "paid" preset
  return {
    me: baseCompleteProfile,
    regs: [
      { id: "reg-1", event_slug: "robo-wars", team_id: team1Id },
      { id: "reg-2", event_slug: "code-sprint", team_id: null },
    ],
    teams: { [team1Id]: team1 },
    rosters: { [team1Id]: team1Roster },
    invites: [],
    events: PREVIEW_EVENTS,
    feeAmount: 99,
    maxEvents: 4,
    registrationsOpen: true,
    demoPassToken: DEV_PREVIEW_DEMO_PASS_TOKEN,
  };
}
