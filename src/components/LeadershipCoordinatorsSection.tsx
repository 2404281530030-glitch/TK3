import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
} from "framer-motion";
import {
  ChevronDown,
  Crown,
  Globe,
  Instagram,
  Linkedin,
  Mail,
  Phone,
  RotateCw,
  Sparkles,
  UserRound,
} from "lucide-react";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { type PublicTeamMember, type TeamMemberCategory } from "@/lib/types/events";
import { cn } from "@/lib/utils";

interface LeadershipCoordinatorsSectionProps {
  members: PublicTeamMember[];
  loading?: boolean;
}

const OFFICIAL_COMMITTEE_ORDER = [
  "Hospitality",
  "PR and Marketing",
  "Registration",
  "Logistics and Ambience",
  "Creative and Cultural",
  "Tech and Support Team",
];

function getInitials(name: string): string {
  const cleaned = name.replace(/^(prof\.|dr\.)\s*/gi, "").replace(/\([^)]*\)/g, " ");
  const parts = cleaned.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!first) return "TK";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${last?.[0] ?? ""}`.toUpperCase();
}

/**
 * Pure circular 3D Flip-Coin Medallion — zero rectangular/square card boxes.
 * Hover: magnetic 3D tilt + dual counter-rotating energy rings + glow aura.
 * Click / Enter: true 3D coin flip (rotateY 180deg) revealing phone, email & social circles.
 */
function CoinFlipMedallion({
  member,
  roleLabel,
  size = "md",
  accent = "cyan",
  index = 0,
  floatOffset = false,
}: {
  member: PublicTeamMember;
  roleLabel?: string;
  size?: "xl" | "lg" | "md" | "sm";
  accent?: "gold" | "cyan" | "violet";
  index?: number;
  floatOffset?: boolean;
}) {
  const [flipped, setFlipped] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const tiltRef = useRef<HTMLDivElement>(null);

  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const tiltX = useSpring(useMotionValue(0), { stiffness: 260, damping: 20 });
  const tiltY = useSpring(useMotionValue(0), { stiffness: 260, damping: 20 });

  const displayRole = roleLabel ?? (member.designation || "Member");
  const isTeamLead = /lead/i.test(displayRole);
  const resolvedAccent: "gold" | "cyan" | "violet" =
    accent === "gold" || isTeamLead ? "gold" : accent;

  const isPlaceholder =
    !member.photoUrl && /^(director|dean|faculty head)(\s+name)?$/i.test(member.name.trim());

  const hasContact = Boolean(
    member.phone || member.email || member.instagramUrl || member.linkedinUrl || member.websiteUrl,
  );

  const circleDim =
    size === "xl"
      ? "h-48 w-48 sm:h-56 sm:w-56"
      : size === "lg"
        ? "h-38 w-38 sm:h-44 sm:w-44"
        : size === "sm"
          ? "h-32 w-32 sm:h-36 sm:w-36"
          : "h-36 w-36 sm:h-40 sm:w-40";

  const initialsClass =
    size === "xl"
      ? "text-4xl sm:text-5xl"
      : size === "lg"
        ? "text-3xl"
        : size === "sm"
          ? "text-xl sm:text-2xl"
          : "text-2xl";

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    if (flipped || !tiltRef.current) return;
    const rect = tiltRef.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    tiltX.set(-py * 18);
    tiltY.set(px * 18);
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  };

  const resetTilt = () => {
    tiltX.set(0);
    tiltY.set(0);
  };

  const toggleFlip = () => {
    setFlipped((prev) => !prev);
    setBurstKey((k) => k + 1);
    resetTilt();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleFlip();
    }
  };

  const stopProp = (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
  };

  const glowBg = useMotionTemplate`radial-gradient(120px circle at ${mouseX}px ${mouseY}px, rgba(255,255,255,0.22), transparent 70%)`;

  const ringGradientOuter =
    resolvedAccent === "gold"
      ? "bg-[conic-gradient(from_0deg,hsl(43_96%_60%),hsl(var(--primary)),transparent_40%,hsl(43_96%_60%),transparent_80%)]"
      : resolvedAccent === "violet"
        ? "bg-[conic-gradient(from_0deg,hsl(268_90%_70%),hsl(199_95%_65%),transparent_42%,hsl(268_90%_70%),transparent_82%)]"
        : "bg-[conic-gradient(from_0deg,hsl(var(--primary)),hsl(199_95%_68%),transparent_42%,hsl(var(--primary)),transparent_84%)]";

  const auraClass =
    resolvedAccent === "gold"
      ? "bg-amber-400/25 group-hover:bg-amber-400/40"
      : resolvedAccent === "violet"
        ? "bg-violet-500/25 group-hover:bg-violet-400/40"
        : "bg-primary/25 group-hover:bg-primary/45";

  const pillBadgeClass =
    resolvedAccent === "gold"
      ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
      : resolvedAccent === "violet"
        ? "border-violet-400/45 bg-violet-500/15 text-violet-200"
        : "border-primary/45 bg-primary/15 text-primary";

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.78, y: 26 }}
      whileInView={{ opacity: 1, scale: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{
        type: "spring",
        stiffness: 170,
        damping: 18,
        delay: Math.min(index * 0.06, 0.36),
      }}
      className={cn(
        "flex flex-col items-center text-center",
        floatOffset && index % 2 === 1 && "md:mt-8",
      )}
    >
      {/* Pure Circular Floating 3D Coin */}
      <motion.div
        ref={tiltRef}
        onMouseMove={handleMove}
        onMouseLeave={resetTilt}
        animate={{ y: floatOffset ? [0, index % 2 === 0 ? -7 : 7, 0] : [0, -4, 0] }}
        transition={{
          repeat: Infinity,
          duration: 4.6 + (index % 3) * 0.8,
          ease: "easeInOut",
        }}
        style={{ perspective: 1200, rotateX: flipped ? 0 : tiltX, rotateY: flipped ? 0 : tiltY }}
        className="group relative"
      >
        {/* Soft pulsing glow aura behind circle */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -inset-3 rounded-full blur-2xl transition-all duration-500",
            auraClass,
          )}
        />

        {/* Flip shockwave burst ring */}
        <AnimatePresence>
          {burstKey > 0 && (
            <motion.span
              key={burstKey}
              aria-hidden="true"
              initial={{ scale: 0.85, opacity: 0.8 }}
              animate={{ scale: 1.55, opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.55, ease: "easeOut" }}
              className={cn(
                "pointer-events-none absolute inset-0 rounded-full border-2",
                resolvedAccent === "gold" ? "border-amber-300" : "border-primary",
              )}
            />
          )}
        </AnimatePresence>

        {/* Outer rotating orbit ring */}
        <motion.div
          aria-hidden="true"
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: size === "xl" ? 7 : 10, ease: "linear" }}
          className={cn(
            "pointer-events-none absolute -inset-[5px] rounded-full opacity-85 transition-opacity duration-300 group-hover:opacity-100",
            ringGradientOuter,
          )}
        />

        {/* Counter-rotating dashed cyber orbit ring */}
        <motion.div
          aria-hidden="true"
          animate={{ rotate: -360 }}
          transition={{ repeat: Infinity, duration: 16, ease: "linear" }}
          className={cn(
            "pointer-events-none absolute -inset-[11px] rounded-full border border-dashed opacity-35 transition-opacity duration-300 group-hover:opacity-80",
            resolvedAccent === "gold"
              ? "border-amber-300"
              : resolvedAccent === "violet"
                ? "border-violet-300"
                : "border-primary",
          )}
        />

        {/* True 3D Coin Flipper */}
        <motion.div
          role="button"
          tabIndex={0}
          aria-pressed={flipped}
          aria-label={`${member.name} — ${flipped ? "showing contacts, click to flip back" : "click to flip for contact and socials"}`}
          onClick={toggleFlip}
          onKeyDown={onKeyDown}
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ type: "spring", stiffness: 200, damping: 20, mass: 0.85 }}
          style={{ transformStyle: "preserve-3d" }}
          className={cn(
            circleDim,
            "relative cursor-pointer select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 focus-visible:ring-offset-background",
          )}
        >
          {/* FRONT: Pure Circular Photo */}
          <div
            style={{ backfaceVisibility: "hidden", WebkitBackfaceVisibility: "hidden" }}
            className="absolute inset-0 overflow-hidden rounded-full border-2 border-white/25 bg-secondary shadow-[0_14px_35px_rgba(2,132,199,0.28)] ring-4 ring-background/80"
          >
            {member.photoUrl ? (
              <img
                src={member.photoUrl}
                alt={member.name}
                loading="lazy"
                className="h-full w-full object-cover object-top transition-transform duration-700 group-hover:scale-110"
              />
            ) : (
              <div
                className={cn(
                  "flex h-full w-full items-center justify-center font-display font-extrabold",
                  resolvedAccent === "gold"
                    ? "bg-gradient-to-br from-amber-500/30 via-slate-900 to-sky-900/50 text-amber-200"
                    : resolvedAccent === "violet"
                      ? "bg-gradient-to-br from-violet-500/30 via-slate-900 to-sky-900/50 text-violet-200"
                      : "bg-gradient-to-br from-primary/35 via-slate-900 to-sky-950 text-primary",
                )}
              >
                {isPlaceholder ? (
                  <UserRound
                    className={cn(size === "xl" ? "h-16 w-16" : "h-12 w-12", "opacity-80")}
                    aria-hidden="true"
                  />
                ) : (
                  <span className={initialsClass}>{getInitials(member.name)}</span>
                )}
              </div>
            )}

            {/* Cursor-tracking specular glass shine */}
            <motion.div
              aria-hidden="true"
              style={{ background: glowBg }}
              className="pointer-events-none absolute inset-0 rounded-full opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            />
          </div>

          {/* BACK: Circular Frosted Contact Disc */}
          <div
            style={{
              backfaceVisibility: "hidden",
              WebkitBackfaceVisibility: "hidden",
              transform: "rotateY(180deg)",
            }}
            className={cn(
              "absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-full border-2 p-2.5 text-center backdrop-blur-xl",
              resolvedAccent === "gold"
                ? "border-amber-300/80 bg-gradient-to-br from-slate-950/95 via-amber-950/70 to-slate-950/95 shadow-[0_0_32px_rgba(251,191,36,0.3)]"
                : resolvedAccent === "violet"
                  ? "border-violet-300/80 bg-gradient-to-br from-slate-950/95 via-violet-950/70 to-slate-950/95 shadow-[0_0_32px_rgba(167,139,250,0.3)]"
                  : "border-primary/80 bg-gradient-to-br from-slate-950/95 via-sky-950/80 to-slate-950/95 shadow-[0_0_32px_rgba(56,189,248,0.35)]",
            )}
          >
            {hasContact ? (
              <>
                {/* Circular Action Icons */}
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {member.phone && (
                    <a
                      href={`tel:${member.phone.replace(/\s+/g, "")}`}
                      onClick={stopProp}
                      title={member.phone}
                      aria-label={`Call ${member.name}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-emerald-400/50 bg-emerald-500/20 text-emerald-200 transition-transform hover:scale-115 hover:bg-emerald-500/35"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {member.email && (
                    <a
                      href={`mailto:${member.email}`}
                      onClick={stopProp}
                      title={member.email}
                      aria-label={`Email ${member.name}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-sky-400/50 bg-sky-500/20 text-sky-200 transition-transform hover:scale-115 hover:bg-sky-500/35"
                    >
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {member.instagramUrl && (
                    <a
                      href={member.instagramUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={stopProp}
                      aria-label={`${member.name} Instagram`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-pink-400/50 bg-pink-500/20 text-pink-200 transition-transform hover:scale-115 hover:bg-pink-500/35"
                    >
                      <Instagram className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {member.linkedinUrl && (
                    <a
                      href={member.linkedinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={stopProp}
                      aria-label={`${member.name} LinkedIn`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-blue-400/50 bg-blue-500/20 text-blue-200 transition-transform hover:scale-115 hover:bg-blue-500/35"
                    >
                      <Linkedin className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {member.websiteUrl && (
                    <a
                      href={member.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={stopProp}
                      aria-label={`${member.name} Website`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-violet-400/50 bg-violet-500/20 text-violet-200 transition-transform hover:scale-115 hover:bg-violet-500/35"
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
                {member.phone && (
                  <p className="max-w-[90%] truncate font-mono text-[9px] text-white/80">
                    {member.phone}
                  </p>
                )}
              </>
            ) : (
              <p className="px-2 text-[10px] font-medium leading-tight text-white/75">
                Contact coming soon
              </p>
            )}
            <span className="mt-0.5 inline-flex items-center gap-0.5 text-[9px] text-sky-200/80">
              <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
              Flip
            </span>
          </div>
        </motion.div>

        {/* Crown badge for Team Leads */}
        {isTeamLead && (
          <span
            title="Team Lead"
            className="pointer-events-none absolute -top-2 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-amber-200/70 bg-gradient-to-r from-amber-400 to-yellow-500 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-950 shadow-lg shadow-amber-500/40"
          >
            <Crown className="h-2.5 w-2.5" aria-hidden="true" />
            Lead
          </span>
        )}
      </motion.div>

      {/* Clean Floating Name & Role Pill Below Circle (NO box!) */}
      <div className="mt-5 max-w-[190px]">
        <h4
          className={cn(
            "font-display font-bold leading-snug text-foreground transition-colors duration-300",
            size === "xl"
              ? "text-lg sm:text-xl"
              : size === "lg"
                ? "text-base sm:text-lg"
                : "text-sm sm:text-[15px]",
          )}
        >
          {member.name}
        </h4>
        <span
          className={cn(
            "mt-1.5 inline-flex items-center rounded-full border px-3 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] backdrop-blur-md",
            pillBadgeClass,
          )}
        >
          {displayRole}
        </span>
      </div>
    </motion.div>
  );
}

function EnergyBeam({ height = "h-12" }: { height?: string }) {
  return (
    <div className="flex flex-col items-center py-2" aria-hidden="true">
      <div className={cn("relative w-[2px] overflow-hidden rounded-full bg-primary/20", height)}>
        <motion.div
          animate={{ y: ["-100%", "220%"] }}
          transition={{ repeat: Infinity, duration: 1.9, ease: "easeInOut" }}
          className="h-1/2 w-full bg-gradient-to-b from-transparent via-primary to-transparent shadow-[0_0_12px_hsl(var(--primary))]"
        />
      </div>
      <motion.span
        animate={{ scale: [1, 1.35, 1], opacity: [0.6, 1, 0.6] }}
        transition={{ repeat: Infinity, duration: 1.9, ease: "easeInOut" }}
        className="h-2 w-2 rounded-full bg-primary shadow-[0_0_14px_hsl(var(--primary))]"
      />
    </div>
  );
}

function FloatingTierLabel({
  title,
  showBeam = false,
  accent = "cyan",
}: {
  title: string;
  showBeam?: boolean;
  accent?: "gold" | "cyan" | "violet";
}) {
  return (
    <div className="flex flex-col items-center">
      {showBeam && <EnergyBeam />}
      <div className="flex w-full items-center justify-center gap-4">
        <motion.div
          initial={{ scaleX: 0, opacity: 0 }}
          whileInView={{ scaleX: 1, opacity: 1 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className={cn(
            "hidden h-px flex-1 origin-right bg-gradient-to-r from-transparent sm:block",
            accent === "gold"
              ? "to-amber-400/50"
              : accent === "violet"
                ? "to-violet-400/50"
                : "to-primary/50",
          )}
        />
        <motion.div
          initial={{ scale: 0.85, opacity: 0, y: 12 }}
          whileInView={{ scale: 1, opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ type: "spring", stiffness: 200, damping: 18 }}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-6 py-2 font-display text-xs font-bold uppercase tracking-[0.22em] backdrop-blur-xl sm:text-sm",
            accent === "gold"
              ? "border-amber-400/50 bg-amber-500/12 text-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.2)]"
              : accent === "violet"
                ? "border-violet-400/50 bg-violet-500/12 text-violet-200 shadow-[0_0_24px_rgba(167,139,250,0.2)]"
                : "border-primary/50 bg-primary/12 text-primary shadow-[0_0_24px_rgba(56,189,248,0.22)]",
          )}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {title}
        </motion.div>
        <motion.div
          initial={{ scaleX: 0, opacity: 0 }}
          whileInView={{ scaleX: 1, opacity: 1 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className={cn(
            "hidden h-px flex-1 origin-left bg-gradient-to-l from-transparent sm:block",
            accent === "gold"
              ? "to-amber-400/50"
              : accent === "violet"
                ? "to-violet-400/50"
                : "to-primary/50",
          )}
        />
      </div>
    </div>
  );
}

export function LeadershipCoordinatorsSection({
  members,
  loading = false,
}: LeadershipCoordinatorsSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const spotX = useMotionValue(50);
  const spotY = useMotionValue(50);
  const spotlightBg = useMotionTemplate`radial-gradient(520px circle at ${spotX}% ${spotY}%, rgba(56,189,248,0.11), transparent 65%)`;

  const onSectionMouseMove = (e: MouseEvent<HTMLElement>) => {
    if (!sectionRef.current) return;
    const rect = sectionRef.current.getBoundingClientRect();
    spotX.set(((e.clientX - rect.left) / rect.width) * 100);
    spotY.set(((e.clientY - rect.top) / rect.height) * 100);
  };

  const grouped = useMemo(() => {
    const byCat: Record<TeamMemberCategory, PublicTeamMember[]> = {
      director: [],
      dean: [],
      faculty_head: [],
      event_head: [],
      organising_member: [],
      coordinator: [],
    };
    for (const m of members) {
      byCat[m.category].push(m);
    }
    return byCat;
  }, [members]);

  // Podium order: Deputy Director (left) — Director (CENTER elevated) — Dean (right)
  const podium = useMemo(() => {
    const all = [...grouped.director, ...grouped.dean];
    const director = all.find((m) => /^director$/i.test(m.designation.trim())) ?? all[0] ?? null;
    const deputy = all.find((m) => /deputy/i.test(m.designation)) ?? null;
    const dean = all.find((m) => /\bdean\b/i.test(m.designation)) ?? null;
    const used = new Set([director?.id, deputy?.id, dean?.id].filter(Boolean));
    const extras = all.filter((m) => !used.has(m.id));
    return { director, deputy, dean, extras };
  }, [grouped.director, grouped.dean]);

  const committees = useMemo(() => {
    const deptSet = new Set<string>(OFFICIAL_COMMITTEE_ORDER);
    const map = new Map<string, PublicTeamMember[]>();

    for (const c of grouped.coordinator) {
      const dept = c.department.trim() || "Other Committee";
      deptSet.add(dept);
      const list = map.get(dept) ?? [];
      list.push(c);
      map.set(dept, list);
    }

    const ordered = Array.from(deptSet).sort((a, b) => {
      const ia = OFFICIAL_COMMITTEE_ORDER.indexOf(a);
      const ib = OFFICIAL_COMMITTEE_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });

    return ordered.map((name) => ({
      name,
      items: (map.get(name) ?? []).sort((a, b) => {
        const aLead = /lead/i.test(a.designation) ? 0 : 1;
        const bLead = /lead/i.test(b.designation) ? 0 : 1;
        if (aLead !== bLead) return aLead - bLead;
        return a.sortOrder - b.sortOrder;
      }),
    }));
  }, [grouped.coordinator]);

  const [selectedDept, setSelectedDept] = useState<string>(
    OFFICIAL_COMMITTEE_ORDER[0] ?? "Hospitality",
  );

  const activeCommittee = useMemo(() => {
    return committees.find((d) => d.name === selectedDept) ?? committees[0] ?? null;
  }, [committees, selectedDept]);

  const facultyHead: PublicTeamMember = grouped.faculty_head[0] ?? {
    id: "placeholder-faculty-head",
    name: "Faculty Head",
    designation: "Faculty Head",
    department: "Faculty Leadership",
    bio: "",
    photoUrl: null,
    category: "faculty_head",
    email: null,
    phone: null,
    linkedinUrl: null,
    instagramUrl: null,
    websiteUrl: null,
    sortOrder: 1,
  };

  return (
    <section
      ref={sectionRef}
      onMouseMove={onSectionMouseMove}
      id="organisers"
      aria-labelledby="leadership-heading"
      className="relative z-10 mx-auto max-w-6xl overflow-hidden px-5 py-24"
    >
      {/* Interactive cursor-tracking spotlight aura */}
      <motion.div
        aria-hidden="true"
        style={{ background: spotlightBg }}
        className="pointer-events-none absolute inset-0 -z-10"
      />

      {/* Ambient floating nebula glow orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <motion.div
          animate={{ x: [0, 45, 0], y: [0, -30, 0], scale: [1, 1.12, 1] }}
          transition={{ repeat: Infinity, duration: 13, ease: "easeInOut" }}
          className="absolute -left-20 top-10 h-80 w-80 rounded-full bg-primary/15 blur-3xl"
        />
        <motion.div
          animate={{ x: [0, -40, 0], y: [0, 35, 0], scale: [1, 1.18, 1] }}
          transition={{ repeat: Infinity, duration: 16, ease: "easeInOut" }}
          className="absolute -right-24 top-1/3 h-96 w-96 rounded-full bg-violet-500/12 blur-3xl"
        />
        <motion.div
          animate={{ x: [0, 30, 0], y: [0, -25, 0] }}
          transition={{ repeat: Infinity, duration: 18, ease: "easeInOut" }}
          className="absolute bottom-10 left-1/3 h-72 w-72 rounded-full bg-amber-400/10 blur-3xl"
        />
      </div>

      {/* Section Title */}
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.65 }}
        className="text-center"
      >
        <p className="section-eyebrow">The minds behind Techकृति 3.0</p>
        <h2 id="leadership-heading" className="font-display mt-2 text-3xl font-bold md:text-5xl">
          <LetterGridText text="Leadership & Organising Committee" className="text-gradient" />
        </h2>
        <motion.p
          animate={{ opacity: [0.75, 1, 0.75] }}
          transition={{ repeat: Infinity, duration: 2.8, ease: "easeInOut" }}
          className="mt-4 inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary backdrop-blur-md"
        >
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          Hover to tilt · Click any coin to flip for contacts &amp; socials
        </motion.p>
      </motion.div>

      {loading && members.length === 0 ? (
        <div className="mt-16 flex flex-wrap justify-center gap-12">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 w-44 animate-pulse rounded-full bg-primary/10" />
          ))}
        </div>
      ) : (
        <div className="mt-14 space-y-6">
          {/* 01. Institutional Leadership — Elevated Podium Arc */}
          <div>
            <FloatingTierLabel title="Institutional Leadership" accent="gold" />
            <div className="mx-auto mt-12 flex max-w-4xl flex-col items-center justify-center gap-12 md:flex-row md:items-end md:gap-16">
              {podium.deputy && (
                <div className="order-2 md:order-1 md:pb-2">
                  <CoinFlipMedallion
                    member={podium.deputy}
                    roleLabel={podium.deputy.designation}
                    size="lg"
                    accent="cyan"
                    index={0}
                  />
                </div>
              )}
              {podium.director && (
                <div className="order-1 md:order-2 md:-translate-y-6">
                  <CoinFlipMedallion
                    member={podium.director}
                    roleLabel={podium.director.designation}
                    size="xl"
                    accent="gold"
                    index={1}
                  />
                </div>
              )}
              {podium.dean && (
                <div className="order-3 md:pb-2">
                  <CoinFlipMedallion
                    member={podium.dean}
                    roleLabel={podium.dean.designation}
                    size="lg"
                    accent="cyan"
                    index={2}
                  />
                </div>
              )}
            </div>
            {podium.extras.length > 0 && (
              <div className="mt-10 flex flex-wrap justify-center gap-10">
                {podium.extras.map((extra, idx) => (
                  <CoinFlipMedallion
                    key={extra.id}
                    member={extra}
                    roleLabel={extra.designation}
                    size="md"
                    accent="cyan"
                    index={idx}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 02. Faculty Leadership — Single Pulsing Spotlight Orb */}
          <div>
            <FloatingTierLabel title="Faculty Leadership" showBeam accent="cyan" />
            <div className="relative mt-12 flex justify-center">
              {/* Subtle radar rings around Faculty Head */}
              <motion.div
                aria-hidden="true"
                animate={{ scale: [1, 1.85], opacity: [0.35, 0] }}
                transition={{ repeat: Infinity, duration: 3.4, ease: "easeOut" }}
                className="pointer-events-none absolute top-4 h-36 w-36 rounded-full border border-primary/40"
              />
              <CoinFlipMedallion
                member={facultyHead}
                roleLabel="Faculty Head"
                size="lg"
                accent="cyan"
                index={0}
              />
            </div>
          </div>

          {/* 03. Event Leadership — Twin Linked Medallions */}
          <div>
            <FloatingTierLabel title="Event Leadership" showBeam accent="violet" />
            <div className="relative mx-auto mt-12 flex max-w-2xl flex-wrap items-center justify-center gap-12 sm:gap-24">
              {grouped.event_head.length === 2 && (
                <motion.div
                  aria-hidden="true"
                  initial={{ scaleX: 0 }}
                  whileInView={{ scaleX: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.9, delay: 0.2 }}
                  className="pointer-events-none absolute left-1/2 top-20 hidden h-[2px] w-40 -translate-x-1/2 bg-gradient-to-r from-violet-400/20 via-primary to-violet-400/20 sm:block"
                />
              )}
              {grouped.event_head.map((member, idx) => (
                <CoinFlipMedallion
                  key={member.id}
                  member={member}
                  roleLabel={member.designation || "Event Head"}
                  size="lg"
                  accent="violet"
                  index={idx}
                />
              ))}
            </div>
          </div>

          {/* 04. Organizing Members — Floating Wave Constellation */}
          <div>
            <FloatingTierLabel title="Organizing Members" showBeam accent="cyan" />
            <div className="mt-12 grid grid-cols-2 justify-items-center gap-x-6 gap-y-10 sm:grid-cols-3 md:grid-cols-4 md:gap-x-8">
              {grouped.organising_member.map((member, idx) => (
                <CoinFlipMedallion
                  key={member.id}
                  member={member}
                  roleLabel={member.designation || "Member"}
                  size="md"
                  accent="cyan"
                  index={idx}
                  floatOffset
                />
              ))}
            </div>
          </div>

          {/* 05. Committee & Department Coordinators — Magnetic Pill Dock + Single View */}
          <div>
            <FloatingTierLabel title="Committee Coordinators" showBeam accent="gold" />

            {/* Mobile Dropdown */}
            <div className="mx-auto mt-8 max-w-xs sm:hidden">
              <div className="relative">
                <select
                  id="committee-select-mobile"
                  aria-label="Select Committee"
                  value={activeCommittee?.name ?? ""}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  className="h-12 w-full appearance-none rounded-full border border-primary/45 bg-background/80 pl-5 pr-11 font-display text-sm font-bold text-foreground shadow-lg shadow-primary/15 backdrop-blur-xl focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/35"
                >
                  {committees.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.items.length})
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary"
                  aria-hidden="true"
                />
              </div>
            </div>

            {/* Desktop Floating Liquid Pill Dock */}
            <div
              role="tablist"
              aria-label="Select committee or department"
              className="mx-auto mt-9 hidden w-fit max-w-full flex-wrap justify-center gap-2 rounded-full border border-primary/25 bg-card/35 p-2 shadow-lg backdrop-blur-xl sm:flex"
            >
              {committees.map((dept) => {
                const isActive = activeCommittee?.name === dept.name;
                return (
                  <button
                    key={dept.name}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setSelectedDept(dept.name)}
                    className={cn(
                      "relative cursor-pointer rounded-full px-5 py-2.5 font-display text-xs font-bold tracking-wide transition-colors md:text-sm",
                      isActive
                        ? "text-primary-foreground"
                        : "text-foreground/80 hover:text-primary",
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="tk-committee-liquid-pill"
                        transition={{ type: "spring", stiffness: 320, damping: 26 }}
                        className="absolute inset-0 -z-10 rounded-full bg-gradient-to-r from-primary via-sky-400 to-violet-500 shadow-[0_0_24px_rgba(56,189,248,0.45)]"
                      />
                    )}
                    {dept.name}
                    <span
                      className={cn(
                        "ml-1.5 rounded-full px-2 py-0.5 font-mono text-[10px]",
                        isActive ? "bg-white/25 text-white" : "bg-primary/15 text-primary",
                      )}
                    >
                      {dept.items.length}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Selected Committee Pure Circular Constellation (NO container box!) */}
            <AnimatePresence mode="wait">
              {activeCommittee && (
                <motion.div
                  key={activeCommittee.name}
                  initial={{ opacity: 0, y: 24, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -18, scale: 0.96 }}
                  transition={{ duration: 0.32, ease: "easeOut" }}
                  className="mt-12"
                >
                  {activeCommittee.items.length === 0 ? (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      Members for{" "}
                      <strong className="text-foreground">{activeCommittee.name}</strong> will be
                      updated shortly from the Super Admin portal.
                    </p>
                  ) : (
                    <div className="flex flex-wrap justify-center gap-x-8 gap-y-12 sm:gap-x-12">
                      {activeCommittee.items.map((member, idx) => (
                        <CoinFlipMedallion
                          key={member.id}
                          member={member}
                          roleLabel={member.designation || "Member"}
                          size={/lead/i.test(member.designation) ? "lg" : "sm"}
                          accent={/lead/i.test(member.designation) ? "gold" : "cyan"}
                          index={idx}
                          floatOffset
                        />
                      ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </section>
  );
}
