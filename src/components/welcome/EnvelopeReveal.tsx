import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion, type Transition } from "framer-motion";
import { X } from "lucide-react";
import ParticleCanvas, { type InvitationPhase } from "./ParticleCanvas";
import { playEnterDashboardAudio, playOpeningSequenceAudio } from "./soundEffects";
import "./invitation-experience.css";

export type WelcomeMotionTier = "full" | "lite" | "none";

export const INVITATION_CAMPUS_BG_SRC = "/img/invitation-campus-night.webp";

export interface EnvelopeRevealProps {
  variant: "login" | "payment";
  title: string;
  subtitle: string;
  detailLines?: readonly string[];
  ctaLabel: string;
  onEnter: () => void;
  onSkip: () => void;
  logoUrl?: string | null | undefined;
  motionMode?: WelcomeMotionTier;
  participantName?: string | null | undefined;
  participantCode?: string | null | undefined;
  eventName?: string | null | undefined;
  collegeName?: string | null | undefined;
  campusBgUrl?: string | null | undefined;
}

function WaxSealSvg({ isIgnited, uid }: { isIgnited: boolean; uid: string }) {
  const goldGradId = `${uid}-waxGoldGrad`;
  const innerGradId = `${uid}-waxInnerGrad`;
  const rimGradId = `${uid}-sealRimLight`;

  return (
    <svg
      viewBox="0 0 120 120"
      className="h-full w-full overflow-visible drop-shadow-[0_6px_14px_rgba(0,0,0,0.6)]"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={goldGradId} cx="35%" cy="30%" r="72%">
          <stop offset="0%" stopColor={isIgnited ? "#E6FFFF" : "#FFF2C2"} />
          <stop offset="32%" stopColor={isIgnited ? "#74F3FF" : "#DFBA6B"} />
          <stop offset="68%" stopColor={isIgnited ? "#19BEDD" : "#B08A3C"} />
          <stop offset="100%" stopColor={isIgnited ? "#0F6D8F" : "#73541C"} />
        </radialGradient>
        <radialGradient id={innerGradId} cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor={isIgnited ? "#CFFBFF" : "#E8C97E"} />
          <stop offset="55%" stopColor={isIgnited ? "#22D3EE" : "#A8843B"} />
          <stop offset="100%" stopColor={isIgnited ? "#0B4D6B" : "#654918"} />
        </radialGradient>
        <linearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF8DC" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#D7B25E" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#FFF2BF" stopOpacity="0.85" />
        </linearGradient>
      </defs>

      <path
        d="M60 7 C71 6, 80 12, 88 15 C96 18, 106 25, 109 34 C112 43, 115 51, 113 61 C111 71, 112 81, 105 90 C98 99, 90 105, 81 109 C72 113, 62 114, 52 112 C42 110, 32 108, 24 100 C16 92, 10 83, 8 73 C6 63, 7 52, 10 42 C13 32, 19 22, 28 16 C37 10, 49 8, 60 7 Z"
        fill={`url(#${goldGradId})`}
        stroke={`url(#${rimGradId})`}
        strokeWidth="1.4"
      />

      <circle
        cx="60"
        cy="60"
        r="39"
        fill={`url(#${innerGradId})`}
        stroke="rgba(55, 36, 8, 0.55)"
        strokeWidth="2"
      />
      <circle
        cx="60"
        cy="60"
        r="36"
        fill="none"
        stroke="rgba(255, 244, 200, 0.55)"
        strokeWidth="1.2"
      />

      <text
        x="60"
        y="61"
        textAnchor="middle"
        fill={isIgnited ? "#FFFFFF" : "#FDEBB2"}
        stroke={isIgnited ? "#74F3FF" : "#6D4F18"}
        strokeWidth="0.8"
        style={{
          fontFamily: "Georgia, 'Times New Roman', serif",
          fontWeight: 700,
          fontSize: "27px",
          letterSpacing: "1px",
        }}
      >
        TK
      </text>
      <text
        x="60"
        y="78"
        textAnchor="middle"
        fill={isIgnited ? "#E6FFFF" : "#FBE4A2"}
        stroke={isIgnited ? "#19BEDD" : "#5B4112"}
        strokeWidth="0.55"
        style={{
          fontFamily: "Inter, system-ui, sans-serif",
          fontWeight: 700,
          fontSize: "14px",
          letterSpacing: "1.6px",
        }}
      >
        3.0
      </text>
    </svg>
  );
}

function CrestEmblemSvg({ uid }: { uid: string }) {
  const crestBgId = `${uid}-crestBg`;

  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      <defs>
        <radialGradient id={crestBgId} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#1D3E6E" />
          <stop offset="100%" stopColor="#091529" />
        </radialGradient>
      </defs>
      <circle
        cx="20"
        cy="20"
        r="18.5"
        fill="none"
        stroke="rgba(245, 214, 128, 0.5)"
        strokeWidth="0.9"
      />
      <circle
        cx="20"
        cy="20"
        r="16.5"
        fill={`url(#${crestBgId})`}
        stroke="#E2E8F0"
        strokeWidth="1.6"
      />
      <circle
        cx="20"
        cy="20"
        r="13.5"
        fill="none"
        stroke="rgba(160, 215, 255, 0.45)"
        strokeWidth="0.7"
      />
      <path
        d="M20 9.5 L25 14.8 L22.4 14.8 L22.4 25 L26 27.8 L20 26 L14 27.8 L17.6 25 L17.6 14.8 L15 14.8 Z"
        fill="#EDF7FF"
      />
      <circle cx="20" cy="18.2" r="2" fill="#00D4FF" />
    </svg>
  );
}

function CardFiligreeFrameSvg({ uid }: { uid: string }) {
  const goldBorderId = `${uid}-goldBorderGrad`;

  return (
    <svg
      viewBox="0 0 340 440"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-[10px] h-[calc(100%-20px)] w-[calc(100%-20px)]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={goldBorderId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FCE79C" stopOpacity="0.88" />
          <stop offset="35%" stopColor="#D9B45A" stopOpacity="0.72" />
          <stop offset="70%" stopColor="#F8DC88" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#C9A249" stopOpacity="0.75" />
        </linearGradient>
      </defs>

      <path
        d="M 22,2 Q 170,12 318,2 Q 323,19 338,22 L 338,418 Q 323,421 318,438 Q 170,428 22,438 Q 17,421 2,418 L 2,22 Q 17,19 22,2 Z"
        fill="none"
        stroke={`url(#${goldBorderId})`}
        strokeWidth="1.25"
      />

      <rect
        x="8"
        y="8"
        width="324"
        height="424"
        rx="8"
        fill="none"
        stroke="rgba(245, 212, 122, 0.22)"
        strokeWidth="0.7"
      />
    </svg>
  );
}

function ViewportCornerFrame({ uid }: { uid: string }) {
  const tlId = `${uid}-cornerAccentTL`;
  const brId = `${uid}-cornerAccentBR`;

  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" aria-hidden="true">
      <div
        className="absolute -left-24 -top-24 h-80 w-80 rounded-full opacity-20 blur-3xl"
        style={{
          background: "radial-gradient(circle, rgba(0, 212, 255, 0.45), transparent 70%)",
        }}
      />
      <div
        className="absolute -bottom-24 -right-24 h-80 w-80 rounded-full opacity-20 blur-3xl"
        style={{
          background: "radial-gradient(circle, rgba(245, 196, 81, 0.35), transparent 70%)",
        }}
      />

      <svg viewBox="0 0 1600 900" preserveAspectRatio="none" className="h-full w-full opacity-75">
        <defs>
          <linearGradient id={tlId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#F5C451" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={brId} x1="100%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#F5C451" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#67E8F9" stopOpacity="0" />
          </linearGradient>
        </defs>

        <rect
          x="18"
          y="18"
          width="1564"
          height="864"
          rx="18"
          fill="none"
          stroke="rgba(186, 230, 253, 0.1)"
          strokeWidth="1"
        />

        <path
          d="M 18 82 L 18 34 Q 18 18 34 18 L 96 18"
          fill="none"
          stroke={`url(#${tlId})`}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="28" cy="28" r="2.2" fill="rgba(125, 238, 255, 0.65)" />

        <path
          d="M 1504 18 L 1566 18 Q 1582 18 1582 34 L 1582 82"
          fill="none"
          stroke={`url(#${tlId})`}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="1572" cy="28" r="2.2" fill="rgba(125, 238, 255, 0.65)" />

        <path
          d="M 18 818 L 18 866 Q 18 882 34 882 L 96 882"
          fill="none"
          stroke={`url(#${brId})`}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="28" cy="872" r="2.2" fill="rgba(245, 196, 81, 0.6)" />

        <path
          d="M 1504 882 L 1566 882 Q 1582 882 1582 866 L 1582 818"
          fill="none"
          stroke={`url(#${brId})`}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="1572" cy="872" r="2.2" fill="rgba(245, 196, 81, 0.6)" />
      </svg>
    </div>
  );
}

/**
 * Interactive 3D digital invitation overlay displayed once cleanly after participant sign-in.
 */
export default function EnvelopeReveal({
  variant,
  title,
  ctaLabel,
  onEnter,
  onSkip,
  motionMode = "full",
  participantName,
  participantCode,
  eventName = "TECHKRITI 3.0",
  collegeName = "KASHI INSTITUTE OF TECHNOLOGY",
  campusBgUrl = INVITATION_CAMPUS_BG_SRC,
}: EnvelopeRevealProps) {
  const rawUid = useId();
  const uid = rawUid.replace(/:/g, "");
  const cutoutId = `${uid}-campusCutout`;
  const topFlapGradId = `${uid}-topFlapGrad`;
  const headingId = `${uid}-heading`;
  const descId = `${uid}-desc`;

  const framerReduced = useReducedMotion();
  const prefersReducedMotion = motionMode === "none" || Boolean(framerReduced);
  const disableHeavyParticles = prefersReducedMotion || motionMode === "lite";

  const [phase, setPhase] = useState<InvitationPhase>(prefersReducedMotion ? "opened" : "closed");
  const [isOpeningLocked, setIsOpeningLocked] = useState(prefersReducedMotion);
  const [mounted, setMounted] = useState(false);

  const portalHostRef = useRef<HTMLDivElement>(null);
  const sealRef = useRef<HTMLButtonElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const enterBtnRef = useRef<HTMLButtonElement>(null);
  const skipBtnRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const actedRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (prefersReducedMotion) {
      setPhase("opened");
      setIsOpeningLocked(true);
    }
  }, [prefersReducedMotion]);

  // Lock body scroll and mark sibling DOM trees inert while the invitation modal is open
  useEffect(() => {
    if (!mounted || typeof document === "undefined") return;

    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";

    const hostEl = portalHostRef.current;
    const modifiedSiblings: Array<{
      el: HTMLElement;
      prevInert: boolean;
      prevAriaHidden: string | null;
    }> = [];

    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (hostEl && (child === hostEl || child.contains(hostEl))) continue;
      modifiedSiblings.push({
        el: child,
        prevInert: child.inert,
        prevAriaHidden: child.getAttribute("aria-hidden"),
      });
      child.inert = true;
      child.setAttribute("aria-hidden", "true");
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      for (const rec of modifiedSiblings) {
        rec.el.inert = rec.prevInert;
        if (rec.prevAriaHidden === null) {
          rec.el.removeAttribute("aria-hidden");
        } else {
          rec.el.setAttribute("aria-hidden", rec.prevAriaHidden);
        }
      }
      if (previousFocus && typeof previousFocus.focus === "function" && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [mounted]);

  const stars = useMemo(
    () =>
      Array.from({ length: 42 }).map((_, i) => ({
        id: i,
        left: `${3 + ((i * 37) % 94)}%`,
        top: `${2 + ((i * 19) % 30)}%`,
        size: 1.4 + (i % 3) * 0.8,
        delay: `${(i % 7) * 0.45}s`,
      })),
    [],
  );

  const bgFireflies = useMemo(
    () =>
      Array.from({ length: 16 }).map((_, i) => ({
        id: i,
        left: `${6 + ((i * 47) % 88)}%`,
        top: `${52 + ((i * 29) % 40)}%`,
        size: 2 + (i % 3) * 1.1,
        delay: `${(i % 8) * 0.85}s`,
        duration: `${6.5 + (i % 4) * 1.4}s`,
        color: i % 3 === 0 ? "#F5C451" : "#38E8FF",
      })),
    [],
  );

  const handleOpen = useCallback(() => {
    if (isOpeningLocked || phase !== "closed") return;
    setIsOpeningLocked(true);

    playOpeningSequenceAudio();

    if (prefersReducedMotion) {
      setPhase("opened");
      return;
    }

    setPhase("burst");
    timersRef.current.push(
      window.setTimeout(() => setPhase("rising"), 900),
      window.setTimeout(() => setPhase("spinning"), 2050),
      window.setTimeout(() => setPhase("opened"), 2850),
    );
  }, [isOpeningLocked, phase, prefersReducedMotion]);

  const handleEnter = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    playEnterDashboardAudio();
    onEnter();
  }, [onEnter]);

  const handleSkip = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    onSkip();
  }, [onSkip]);

  useEffect(() => {
    if (phase === "opened" && enterBtnRef.current) {
      enterBtnRef.current.focus();
    }
  }, [phase]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleSkip();
        return;
      }

      if (
        event.key === "Enter" &&
        phase === "opened" &&
        document.activeElement !== skipBtnRef.current
      ) {
        event.preventDefault();
        handleEnter();
        return;
      }

      if (event.key === "Tab") {
        const candidates =
          phase === "closed"
            ? [sealRef.current, openBtnRef.current, skipBtnRef.current]
            : phase === "opened"
              ? [enterBtnRef.current, skipBtnRef.current]
              : [skipBtnRef.current];
        const focusables = candidates.filter((el): el is HTMLButtonElement =>
          Boolean(el && !el.disabled),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;

        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !focusables.includes(document.activeElement as HTMLButtonElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !focusables.includes(document.activeElement as HTMLButtonElement)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, handleEnter, handleSkip]);

  const safeName = useMemo(() => {
    const direct = participantName?.trim();
    if (direct) return direct;
    const stripped = title
      .replace(/^Welcome,\s*/i, "")
      .replace(/!+$/, "")
      .trim();
    return stripped || "Participant";
  }, [participantName, title]);

  const safeId = participantCode?.trim() || "VERIFIED-PASS";
  const resolvedEventName = eventName?.trim() || "TECHKRITI 3.0";
  const resolvedCollegeName = collegeName?.trim() || "KASHI INSTITUTE OF TECHNOLOGY";
  const resolvedBgUrl = campusBgUrl?.trim() || INVITATION_CAMPUS_BG_SRC;
  const resolvedCta = ctaLabel?.trim() || `ENTER ${resolvedEventName}`;
  const invitationBadge = variant === "payment" ? "FESTIVAL PASS UNLOCKED" : "YOU ARE INVITED";

  const isClosed = phase === "closed";
  const isBursting = phase === "burst";
  const isCardInFront = phase === "spinning" || phase === "opened";
  const isEnvelopeShifted = phase === "rising" || phase === "spinning" || phase === "opened";

  const cardAnimate = (() => {
    if (phase === "closed" || phase === "burst") {
      return {
        y: 80,
        scale: 0.84,
        opacity: 0,
        rotateY: 0,
      };
    }
    if (phase === "rising") {
      return {
        y: -270,
        scale: 0.96,
        opacity: 1,
        rotateY: 0,
      };
    }
    if (phase === "spinning") {
      return {
        y: -255,
        scale: 1,
        opacity: 1,
        rotateY: 360,
      };
    }
    return {
      y: -214,
      scale: 1,
      opacity: 1,
      rotateY: 360,
    };
  })();

  const cardTransition: Transition = (() => {
    if (prefersReducedMotion) return { duration: 0.2 };
    if (phase === "rising") {
      return {
        duration: 1.05,
        ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
        opacity: { duration: 0.25, ease: "easeOut" },
      };
    }
    if (phase === "spinning") {
      return {
        rotateY: {
          duration: 0.72,
          ease: [0.45, 0.05, 0.55, 0.95] as [number, number, number, number],
        },
        y: { duration: 0.55, ease: "easeOut" },
        scale: { duration: 0.55, ease: "easeOut" },
      };
    }
    return { duration: 0.55, ease: "easeOut" };
  })();

  const overlayNode = (
    <div
      ref={portalHostRef}
      className="fixed inset-0 z-[100] flex select-none items-center justify-center overflow-hidden bg-[#040914] px-4 text-white"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      aria-describedby={descId}
    >
      {/* Hidden SVG clipPath matching exact KIT campus night roofline */}
      <svg className="absolute h-0 w-0" aria-hidden="true">
        <defs>
          <clipPath id={cutoutId} clipPathUnits="objectBoundingBox">
            <path d="M 0,0.48 L 0.04,0.46 L 0.06,0.28 L 0.10,0.16 L 0.125,0.12 L 0.15,0.145 L 0.22,0.135 L 0.29,0.165 L 0.315,0.185 L 0.335,0.092 L 0.36,0.14 L 0.375,0.065 L 0.40,0.085 L 0.425,0.155 L 0.46,0.14 L 0.50,0.12 L 0.55,0.15 L 0.62,0.175 L 0.69,0.165 L 0.74,0.165 L 0.81,0.16 L 0.88,0.175 L 0.94,0.185 L 0.96,0.22 L 0.985,0.34 L 1,0.45 L 1,1 L 0,1 Z" />
          </clipPath>
        </defs>
      </svg>

      {/* Skip control (44px accessible touch target) */}
      <button
        ref={skipBtnRef}
        type="button"
        onClick={handleSkip}
        className="fixed right-4 top-4 z-50 inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full border border-white/25 bg-[#071426]/80 px-4 text-xs font-medium text-white/90 backdrop-blur-md transition-colors hover:border-[#00C8FF]/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C8FF]"
      >
        <span>Skip</span>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {/* Screen-reader live state announcement */}
      <div className="sr-only" aria-live="polite">
        {phase === "opened" ? `${title}. ${resolvedCta} is ready.` : ""}
      </div>

      {/* Base starry midnight sky backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: "radial-gradient(ellipse at 50% 35%, #0b1b36 0%, #050d1d 55%, #030710 100%)",
        }}
      />

      {/* Twinkling upper sky stars */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden"
      >
        {stars.map((star) => (
          <span
            key={star.id}
            className="star-twinkle absolute rounded-full bg-white"
            style={{
              left: star.left,
              top: star.top,
              width: `${star.size}px`,
              height: `${star.size}px`,
              animationDelay: star.delay,
              boxShadow: "0 0 6px rgba(255,255,255,0.85)",
            }}
          />
        ))}
      </div>

      {/* Soft blurred full-bleed ambient campus continuation */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] scale-105 bg-cover bg-bottom opacity-35 blur-2xl"
        style={{
          backgroundImage: `url('${resolvedBgUrl}')`,
          filter: "brightness(0.55) saturate(1.15) blur(26px)",
          maskImage:
            "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 28%, black 60%, black 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 28%, black 60%, black 100%)",
        }}
      />

      {/* Drifting aurora sky mist */}
      <div
        aria-hidden="true"
        className="sky-mist-drift pointer-events-none absolute -inset-x-16 -top-12 z-[2] h-[40vh] mix-blend-screen blur-3xl"
        style={{
          background:
            "radial-gradient(ellipse at 28% 45%, rgba(0, 212, 255, 0.14), transparent 52%), radial-gradient(ellipse at 72% 40%, rgba(168, 85, 247, 0.11), transparent 52%)",
        }}
      />

      {/* Scaled crisp 3D campus silhouette stage + wing volumetric DJ beams */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[3] flex items-end justify-center overflow-hidden"
      >
        <div className="campus-bg-drift relative aspect-video w-[124vw] min-w-[680px] sm:w-[min(88vw,144vh)]">
          {/* Layer A: Feathered full campus backdrop */}
          <div
            className="absolute inset-0"
            style={{
              maskImage:
                "linear-gradient(to right, transparent 0%, black 9%, black 91%, transparent 100%)",
              WebkitMaskImage:
                "linear-gradient(to right, transparent 0%, black 9%, black 91%, transparent 100%)",
            }}
          >
            <img
              src={resolvedBgUrl}
              alt=""
              className="h-full w-full object-cover"
              style={{
                filter: "brightness(0.84) contrast(1.06) saturate(1.08)",
                maskImage:
                  "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 12%, black 24%, black 100%)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 12%, black 24%, black 100%)",
              }}
            />
          </div>

          {/* Layer B: Side DJ spotlights emerging behind building wings */}
          <div className="pointer-events-none absolute -top-[48%] inset-x-[-10%] bottom-[24%] overflow-visible mix-blend-screen">
            <div
              className="side-reflect-glow absolute bottom-[22%] left-[6%] h-[34%] w-[24%] blur-3xl"
              style={{
                background:
                  "radial-gradient(ellipse at 50% 75%, rgba(0, 224, 255, 0.34) 0%, rgba(251, 191, 36, 0.18) 48%, transparent 78%)",
              }}
            />
            <div
              className="side-reflect-glow absolute bottom-[22%] right-[6%] h-[34%] w-[24%] blur-3xl"
              style={{
                animationDelay: "2.4s",
                background:
                  "radial-gradient(ellipse at 50% 75%, rgba(0, 224, 255, 0.38) 0%, rgba(217, 130, 195, 0.2) 48%, transparent 78%)",
              }}
            />

            <div
              className="dj-soft-beam dj-beam-left-outer absolute bottom-[22%] left-[12%] h-[92%] w-[16%] blur-[12px]"
              style={{
                background:
                  "linear-gradient(to top, rgba(242, 192, 118, 0.56) 0%, rgba(235, 165, 130, 0.24) 52%, transparent 92%)",
              }}
            />
            <div
              className="dj-soft-beam dj-beam-left-inner absolute bottom-[22%] left-[18%] h-[96%] w-[15%] blur-[11px]"
              style={{
                background:
                  "linear-gradient(to top, rgba(32, 218, 248, 0.64) 0%, rgba(14, 165, 233, 0.26) 54%, transparent 94%)",
              }}
            />
            <div
              className="dj-soft-beam dj-beam-right-inner absolute bottom-[22%] right-[18%] h-[96%] w-[15%] blur-[11px]"
              style={{
                background:
                  "linear-gradient(to top, rgba(32, 222, 250, 0.68) 0%, rgba(14, 165, 233, 0.28) 54%, transparent 94%)",
              }}
            />
            <div
              className="dj-soft-beam dj-beam-right-outer absolute bottom-[22%] right-[12%] h-[92%] w-[16%] blur-[12px]"
              style={{
                background:
                  "linear-gradient(to top, rgba(215, 145, 195, 0.54) 0%, rgba(190, 120, 210, 0.22) 52%, transparent 92%)",
              }}
            />
          </div>

          {/* Layer C: Foreground KIT building cutout sitting cleanly in front of DJ beams */}
          <div
            className="absolute inset-0"
            style={{
              maskImage:
                "linear-gradient(to right, transparent 0%, black 9%, black 91%, transparent 100%)",
              WebkitMaskImage:
                "linear-gradient(to right, transparent 0%, black 9%, black 91%, transparent 100%)",
            }}
          >
            <img
              src={resolvedBgUrl}
              alt=""
              className="h-full w-full object-cover"
              style={{
                clipPath: `url(#${cutoutId})`,
                WebkitClipPath: `url(#${cutoutId})`,
                filter: "brightness(0.86) contrast(1.06) saturate(1.08)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Night perimeter depth vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[5]"
        style={{
          background:
            "radial-gradient(ellipse at 50% 52%, rgba(7,18,36,0.04) 28%, rgba(4,10,22,0.52) 74%, rgba(3,7,15,0.88) 100%)",
        }}
      />

      {/* Floating ambient twilight fireflies */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[12] overflow-hidden">
        {bgFireflies.map((mote) => (
          <span
            key={mote.id}
            className="bg-firefly absolute rounded-full"
            style={{
              left: mote.left,
              top: mote.top,
              width: `${mote.size}px`,
              height: `${mote.size}px`,
              backgroundColor: mote.color,
              boxShadow: `0 0 8px ${mote.color}`,
              animationDelay: mote.delay,
              animationDuration: mote.duration,
            }}
          />
        ))}
      </div>

      <ViewportCornerFrame uid={uid} />

      <ParticleCanvas
        phase={phase}
        sealRef={sealRef}
        cardRef={cardRef}
        prefersReducedMotion={disableHeavyParticles}
      />

      {/* Centered Responsive 3D Envelope & Crystal Invitation Stage */}
      <div className="relative z-20 flex scale-[0.78] items-center justify-center min-[420px]:scale-[0.88] sm:scale-100">
        <motion.div
          animate={{
            y: isEnvelopeShifted ? 132 : 0,
          }}
          transition={{
            duration: prefersReducedMotion ? 0.25 : 0.9,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="perspective-1600 relative w-[410px]"
        >
          <AnimatePresence>
            {(isClosed || isBursting) && (
              <motion.h2
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -18 }}
                transition={{ duration: 0.45 }}
                className="pointer-events-none absolute bottom-full left-1/2 mb-6 -translate-x-1/2 whitespace-nowrap text-center text-[25px] font-normal tracking-[0.02em] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]"
              >
                You have received a special invitation
              </motion.h2>
            )}
          </AnimatePresence>

          <div
            className={`preserve-3d envelope-body-shadow relative h-[278px] w-full ${
              isClosed && !prefersReducedMotion ? "animate-envelope-float" : ""
            } ${isClosed ? "cursor-pointer" : ""}`}
            onClick={isClosed ? handleOpen : undefined}
          >
            {/* Envelope Back Wall */}
            <div
              className="absolute inset-0 rounded-[8px] border border-white/10"
              style={{
                background: "linear-gradient(160deg, #132138 0%, #0d192c 55%, #091322 100%)",
                zIndex: 10,
              }}
            >
              <motion.div
                initial={false}
                animate={{ opacity: isEnvelopeShifted ? 1 : 0 }}
                transition={{ duration: 0.6 }}
                className="pointer-events-none absolute inset-x-4 top-2 h-32 rounded-t-lg blur-xl"
                style={{
                  background:
                    "radial-gradient(ellipse at 50% 85%, rgba(0, 232, 255, 0.88) 0%, rgba(14, 165, 233, 0.42) 48%, transparent 80%)",
                }}
              />
            </div>

            {/* Rising Crystal Card Mask Well */}
            <div
              className="preserve-3d pointer-events-none absolute -bottom-0 -left-[120px] -right-[120px] -top-[520px] overflow-hidden"
              style={{
                zIndex: isCardInFront ? 32 : 16,
              }}
            >
              <div className="preserve-3d absolute left-1/2 top-[520px] w-[364px] -translate-x-1/2">
                <motion.div
                  ref={cardRef}
                  initial={false}
                  animate={cardAnimate}
                  transition={cardTransition}
                  className="preserve-3d w-full"
                  style={{
                    pointerEvents: phase === "opened" ? "auto" : "none",
                  }}
                >
                  <div className="crystal-card-glass relative overflow-hidden rounded-[10px] border border-white/35 px-7 pb-8 pt-9 text-center">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          "linear-gradient(128deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 34%, transparent 52%)",
                      }}
                    />

                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-[22px] left-[10px] h-[110px] w-[2px] rounded-full opacity-85 blur-[2px]"
                      style={{
                        background:
                          "linear-gradient(to top, transparent, #FCE79C 45%, #F5C451 80%, transparent)",
                      }}
                    />

                    <CardFiligreeFrameSvg uid={uid} />

                    <p className="relative text-[14px] font-normal uppercase tracking-[0.16em] text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]">
                      {invitationBadge}
                    </p>

                    <p className="font-invitation-script golden-script-glow relative mt-3.5 text-[46px] leading-[1.02] text-[#EDD078]">
                      Welcome,
                    </p>

                    <h2
                      id={headingId}
                      className="font-invitation-serif relative mt-1 break-words text-[22px] font-semibold tracking-[0.02em] text-[#F4D986] drop-shadow-[0_0_10px_rgba(245,196,81,0.42)]"
                    >
                      Welcome, {safeName}!
                    </h2>

                    <p className="relative my-4 text-[15px] font-normal text-white/95">To</p>

                    <h1 className="font-display techkriti-title-neon relative whitespace-nowrap text-[29px] font-extrabold uppercase tracking-[0.05em]">
                      {resolvedEventName}
                    </h1>

                    <p
                      id={descId}
                      className="relative mt-2 text-[12px] font-medium uppercase tracking-[0.14em] text-white/95 drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)]"
                    >
                      {resolvedCollegeName}
                    </p>

                    <div className="relative mt-8 inline-flex max-w-full items-center gap-3 rounded-full border border-white/40 bg-[#0e192c]/55 py-1.5 pl-5 pr-1.5 shadow-[0_0_14px_rgba(245,212,122,0.18)]">
                      <span className="truncate whitespace-nowrap text-[13px] font-normal tracking-wide text-white/95">
                        Participant ID: {safeId}
                      </span>
                      <span className="h-9 w-9 shrink-0 rounded-full">
                        <CrestEmblemSvg uid={uid} />
                      </span>
                    </div>
                  </div>
                </motion.div>
              </div>
            </div>

            {/* Envelope Front Pocket Folds */}
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden rounded-[8px]"
              style={{ zIndex: 20 }}
            >
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(135deg, #1e314e 0%, #15243c 65%, #111e33 100%)",
                  clipPath: "polygon(0 0, 51% 52%, 0 100%)",
                }}
              />
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(225deg, #1d2f4b 0%, #15243c 65%, #111e33 100%)",
                  clipPath: "polygon(100% 0, 49% 52%, 100% 100%)",
                }}
              />
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(180deg, #1c2e4a 0%, #15243c 55%, #0f1b2e 100%)",
                  clipPath: "polygon(0 100%, 50% 45%, 100% 100%)",
                  boxShadow: "inset 0 2px 6px rgba(255,255,255,0.06)",
                }}
              />
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full opacity-35"
              >
                <polyline
                  points="0,100 50,45 100,100"
                  fill="none"
                  stroke="rgba(165, 200, 245, 0.45)"
                  strokeWidth="0.45"
                />
              </svg>
              <div className="absolute inset-0 rounded-[8px] border border-white/15" />
            </div>

            {/* Envelope Top Flap */}
            <motion.div
              initial={false}
              animate={{
                rotateX: isClosed || isBursting ? 0 : 180,
              }}
              transition={{
                duration: prefersReducedMotion ? 0.2 : 0.72,
                ease: [0.4, 0, 0.2, 1],
              }}
              style={{
                transformOrigin: "top center",
                zIndex: isClosed || isBursting ? 25 : 5,
              }}
              className="preserve-3d envelope-flap-shadow pointer-events-none absolute left-0 right-0 top-0 h-[58%]"
            >
              <svg
                viewBox="0 0 400 160"
                preserveAspectRatio="none"
                className="backface-hidden h-full w-full"
              >
                <defs>
                  <linearGradient id={topFlapGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#223654" />
                    <stop offset="70%" stopColor="#192a45" />
                    <stop offset="100%" stopColor="#15233b" />
                  </linearGradient>
                </defs>
                <path
                  d="M0,0 L400,0 L214,148 Q200,159 186,148 Z"
                  fill={`url(#${topFlapGradId})`}
                  stroke="rgba(255,255,255,0.14)"
                  strokeWidth="1.2"
                />
              </svg>
            </motion.div>

            {/* Sculpted Gold TK 3.0 Wax Seal */}
            <AnimatePresence>
              {(isClosed || isBursting) && (
                <motion.button
                  ref={sealRef}
                  type="button"
                  onClick={handleOpen}
                  aria-label="Open Invitation Seal"
                  initial={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
                  animate={
                    isBursting
                      ? {
                          opacity: [1, 1, 0],
                          scale: [1, 1.15, 0.85],
                          x: "-50%",
                          y: "-50%",
                        }
                      : { opacity: 1, scale: 1, x: "-50%", y: "-50%" }
                  }
                  exit={{ opacity: 0, scale: 1.25, x: "-50%", y: "-50%" }}
                  transition={{
                    duration: isBursting ? 0.9 : 0.3,
                    ...(isBursting ? { times: [0, 0.55, 1] } : {}),
                  }}
                  {...(!isBursting
                    ? { whileHover: { scale: 1.07 }, whileTap: { scale: 0.95 } }
                    : {})}
                  className="absolute left-1/2 top-[53%] h-[90px] w-[90px] cursor-pointer overflow-hidden rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00C8FF]"
                  style={{ zIndex: 30 }}
                >
                  <WaxSealSvg isIgnited={isBursting} uid={uid} />
                  {!isBursting && !prefersReducedMotion && (
                    <span className="seal-gleam pointer-events-none absolute inset-y-0 w-7 bg-gradient-to-r from-transparent via-white/45 to-transparent blur-[2px]" />
                  )}
                </motion.button>
              )}
            </AnimatePresence>

            {/* ENTER TECHKRITI 3.0 CTA positioned cleanly on open envelope */}
            <div className="pointer-events-none absolute bottom-5 left-1/2 z-40 -translate-x-1/2">
              <AnimatePresence>
                {phase === "opened" && (
                  <motion.button
                    ref={enterBtnRef}
                    key="enter-btn"
                    type="button"
                    onClick={handleEnter}
                    initial={{ opacity: 0, scaleX: 0.35, scaleY: 0.85 }}
                    animate={{ opacity: 1, scaleX: 1, scaleY: 1 }}
                    transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.96 }}
                    className="enter-neon-pill pointer-events-auto cursor-pointer whitespace-nowrap rounded-full border border-white/75 px-9 py-3 text-sm font-semibold uppercase tracking-[0.13em] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {resolvedCta}
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* OPEN YOUR INVITATION CTA anchored cleanly below closed envelope */}
          <div className="pointer-events-none absolute left-1/2 top-full z-40 mt-8 -translate-x-1/2">
            <AnimatePresence>
              {(isClosed || isBursting) && (
                <motion.button
                  ref={openBtnRef}
                  key="open-btn"
                  type="button"
                  onClick={handleOpen}
                  disabled={isOpeningLocked}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.92 }}
                  transition={{ duration: 0.35 }}
                  {...(!isBursting
                    ? { whileHover: { scale: 1.03 }, whileTap: { scale: 0.97 } }
                    : {})}
                  className={`open-cta-pill pointer-events-auto ${
                    isBursting ? "open-cta-pill-active" : ""
                  } cursor-pointer whitespace-nowrap rounded-full px-9 py-3 text-sm font-medium uppercase tracking-[0.14em] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C8FF]`}
                >
                  OPEN YOUR INVITATION
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </div>
  );

  if (!mounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(overlayNode, document.body);
}
