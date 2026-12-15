import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Sparkles, X } from "lucide-react";
import { WELCOME_TIMINGS } from "@/config/welcome";
import { DEFAULT_LOGO_PATH } from "@/lib/date-utils";
import { Button } from "@/components/ui/button";

export type WelcomeMotionTier = "full" | "lite" | "none";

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
}

// Stage progression:
// 0 = backdrop fade-in, 1 = envelope rises, 2 = flap opens,
// 3 = invitation card slides out, 4 = text lines reveal, 5 = Enter CTA visible & focused
type SequenceStage = 0 | 1 | 2 | 3 | 4 | 5;

const SPARKLE_POSITIONS = Array.from({ length: WELCOME_TIMINGS.maxSparkles }, (_, idx) => {
  const angle = (idx / WELCOME_TIMINGS.maxSparkles) * Math.PI * 2;
  const radiusX = 36 + ((idx * 17) % 24);
  const radiusY = 26 + ((idx * 13) % 26);
  return {
    id: idx,
    leftPct: 50 + Math.cos(angle) * radiusX,
    topPct: 48 + Math.sin(angle) * radiusY,
    delayMs: (idx % 6) * 110,
    sizePx: idx % 3 === 0 ? 7 : 5,
    colorClass:
      idx % 4 === 0
        ? "bg-primary"
        : idx % 4 === 1
          ? "bg-amber"
          : idx % 4 === 2
            ? "bg-crimson"
            : "bg-azure",
  };
});

export default function EnvelopeReveal({
  variant,
  title,
  subtitle,
  detailLines = [],
  ctaLabel,
  onEnter,
  onSkip,
  logoUrl,
  motionMode = "full",
}: EnvelopeRevealProps) {
  const headingId = useId();
  const descId = useId();
  const portalHostRef = useRef<HTMLDivElement>(null);
  const skipBtnRef = useRef<HTMLButtonElement>(null);
  const enterBtnRef = useRef<HTMLButtonElement>(null);
  const actedRef = useRef(false);

  const [tier, setTier] = useState<WelcomeMotionTier>(motionMode);
  const [stage, setStage] = useState<SequenceStage>(motionMode === "none" ? 5 : 0);
  const [skipReady, setSkipReady] = useState(motionMode === "none");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTier(motionMode);
    if (motionMode === "none") {
      setStage(5);
      setSkipReady(true);
    }
  }, [motionMode]);

  const handleEnter = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    onEnter();
  }, [onEnter]);

  const handleSkip = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    onSkip();
  }, [onSkip]);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Lock body scroll and mark sibling body elements inert while the modal dialog is active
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

  // Sequence timeline + hard safety timeout + FPS auto-downgrade guard
  useEffect(() => {
    if (tier === "none") {
      setStage(5);
      setSkipReady(true);
      return;
    }

    const timers: number[] = [];
    const scheduleStage = (delayMs: number, nextStage: SequenceStage) => {
      const id = window.setTimeout(() => {
        setStage((prev) => (prev < nextStage ? nextStage : prev));
      }, delayMs);
      timers.push(id);
    };

    timers.push(
      window.setTimeout(() => {
        setSkipReady(true);
      }, WELCOME_TIMINGS.skipVisibleAtMs),
    );

    if (tier === "full") {
      scheduleStage(WELCOME_TIMINGS.envelopeRiseAtMs, 1);
      scheduleStage(WELCOME_TIMINGS.flapOpenAtMs, 2);
      scheduleStage(WELCOME_TIMINGS.cardRiseAtMs, 3);
      scheduleStage(WELCOME_TIMINGS.textLinesAtMs, 4);
      scheduleStage(WELCOME_TIMINGS.ctaAtMs, 5);
    } else {
      scheduleStage(120, 1);
      scheduleStage(WELCOME_TIMINGS.liteCardAtMs, 3);
      scheduleStage(WELCOME_TIMINGS.liteTextAtMs, 4);
      scheduleStage(WELCOME_TIMINGS.liteCtaAtMs, 5);
    }

    // Hard safety timeout: Enter button must ALWAYS appear even if timers lag
    timers.push(
      window.setTimeout(() => {
        setSkipReady(true);
        setStage(5);
      }, WELCOME_TIMINGS.safetyTimeoutMs),
    );

    // 1.5s FPS guard in full mode: downgrade to lite automatically on weak devices
    let rafId = 0;
    let cancelled = false;
    if (tier === "full") {
      let startTs = 0;
      let frames = 0;
      const sampleFps = (now: number) => {
        if (cancelled) return;
        if (!startTs) startTs = now;
        frames += 1;
        const elapsed = now - startTs;
        if (elapsed >= WELCOME_TIMINGS.fpsWindowMs) {
          const avgFps = (frames * 1000) / elapsed;
          if (avgFps < WELCOME_TIMINGS.minFpsThreshold) {
            setTier("lite");
          }
          return;
        }
        rafId = window.requestAnimationFrame(sampleFps);
      };
      rafId = window.requestAnimationFrame(sampleFps);
    }

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const id of timers) window.clearTimeout(id);
    };
  }, [tier]);

  // Move keyboard focus onto Enter CTA as soon as it settles
  useEffect(() => {
    if (stage >= 5 && enterBtnRef.current) {
      enterBtnRef.current.focus();
    }
  }, [stage]);

  // Keyboard trap & Esc/Enter handling inside modal
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleSkip();
        return;
      }

      if (event.key === "Enter" && stage >= 5 && document.activeElement !== skipBtnRef.current) {
        event.preventDefault();
        handleEnter();
        return;
      }

      if (event.key === "Tab") {
        const focusables = [skipBtnRef.current, enterBtnRef.current].filter(
          (el): el is HTMLButtonElement => Boolean(el && !el.disabled),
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
  }, [stage, handleEnter, handleSkip]);

  const sanitizedDetails = useMemo(
    () => detailLines.filter((line) => typeof line === "string" && line.trim().length > 0),
    [detailLines],
  );

  const isFull = tier === "full";
  const isNone = tier === "none";
  const resolvedLogo = logoUrl || DEFAULT_LOGO_PATH;
  const variantBadge = variant === "payment" ? "Festival pass unlocked" : "Official festival pass";
  const animating = !isNone && stage > 0 && stage < 5;

  const overlayNode = (
    <div
      ref={portalHostRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      aria-describedby={descId}
      className="fixed inset-0 z-[100] flex min-h-[100dvh] w-full overflow-y-auto px-4 py-14"
      style={{
        background:
          "radial-gradient(circle at 50% 35%, rgba(0, 163, 255, 0.16), transparent 55%), radial-gradient(circle at 80% 20%, rgba(225, 29, 72, 0.11), transparent 45%), #050914",
      }}
    >
      {/* Subtle decorative backdrop glow */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/15 blur-3xl transition-opacity duration-1000"
          style={{ opacity: stage >= 2 ? 0.9 : 0.35 }}
        />
      </div>

      {/* Skip control (visible from 0.3s, 44px touch target) */}
      <button
        ref={skipBtnRef}
        type="button"
        onClick={handleSkip}
        className="fixed right-4 top-4 z-30 inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full border border-border/80 bg-card/75 px-4 text-xs font-medium text-foreground/90 backdrop-blur-md transition-opacity duration-300 hover:border-primary/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        style={{ opacity: skipReady ? 1 : 0, pointerEvents: skipReady ? "auto" : "none" }}
      >
        <span>Skip</span>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {/* Polite screen-reader milestone announcement */}
      <div className="sr-only" aria-live="polite">
        {stage >= 5 ? `${title}. Press ${ctaLabel} to continue.` : ""}
      </div>

      {/* Stage centerpiece */}
      <div
        className="relative z-10 m-auto flex w-full max-w-[440px] flex-col items-center justify-center"
        style={isFull ? { perspective: "1000px" } : undefined}
      >
        {/* 3D / Fade Envelope Container (skipped in reduced-motion "none" mode) */}
        {!isNone && (
          <div
            aria-hidden="true"
            className="relative w-full max-w-[360px] transition-[transform,opacity] duration-700 ease-out"
            style={{
              height: "220px",
              willChange: animating ? "transform, opacity" : "auto",
              opacity: stage === 0 ? 0 : stage >= 3 ? 0.14 : 1,
              transform:
                stage === 0
                  ? "translate3d(0, 72px, 0) scale(0.92)"
                  : stage >= 3
                    ? "translate3d(0, 44px, 0) scale(0.9)"
                    : "translate3d(0, 0, 0) scale(1)",
            }}
          >
            {/* Soft neon glow underneath envelope */}
            <div className="absolute -inset-3 rounded-3xl bg-primary/20 blur-2xl" />

            {/* Light spilling upward when flap opens */}
            <div
              className="pointer-events-none absolute left-1/2 top-2 h-24 w-4/5 -translate-x-1/2 rounded-full bg-primary/35 blur-xl transition-[transform,opacity] duration-700"
              style={{
                opacity: stage === 2 ? 0.95 : 0,
                transform: stage === 2 ? "scale(1.1)" : "scale(0.6)",
              }}
            />

            {/* Envelope base */}
            <div className="relative h-full w-full overflow-hidden rounded-2xl border border-primary/40 bg-gradient-to-b from-card to-background shadow-2xl">
              {/* Decorative pocket diagonal fold */}
              <div
                className="absolute inset-x-0 bottom-0 h-32 border-t border-primary/25 bg-secondary/45"
                style={{ clipPath: "polygon(0 0, 50% 42%, 100% 0, 100% 100%, 0 100%)" }}
              />
            </div>

            {/* Top flap */}
            <div
              className="absolute inset-x-0 top-0 h-28 origin-top rounded-t-2xl border-x border-t border-primary/50 bg-gradient-to-b from-secondary/95 to-card/95 shadow-lg"
              style={{
                clipPath: "polygon(0 0, 100% 0, 50% 100%)",
                willChange: animating ? "transform, opacity" : "auto",
                transitionProperty: "transform, opacity",
                transitionDuration: isFull ? `${WELCOME_TIMINGS.flapOpenDurationMs}ms` : "450ms",
                transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
                transform: isFull
                  ? stage >= 2
                    ? "rotateX(-170deg)"
                    : "rotateX(0deg)"
                  : "rotateX(0deg)",
                opacity: !isFull && stage >= 2 ? 0.35 : 1,
                backfaceVisibility: "hidden",
              }}
            />

            {/* Wax/neon seal with festival logo */}
            <div
              className="absolute left-1/2 top-[76px] z-10 flex h-14 w-14 -translate-x-1/2 items-center justify-center rounded-full border border-primary/60 bg-background/95 p-1.5 shadow-lg glow-sky transition-[transform,opacity] duration-500"
              style={{
                opacity: stage >= 2 ? 0 : 1,
                transform: stage >= 2 ? "scale(0.7)" : "scale(1)",
              }}
            >
              <img
                src={resolvedLogo}
                alt=""
                width={44}
                height={44}
                className="h-full w-full rounded-full object-contain"
              />
            </div>
          </div>
        )}

        {/* Lightweight CSS-only sparkles in full mode */}
        {isFull && stage >= 3 && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            {SPARKLE_POSITIONS.map((dot) => (
              <span
                key={dot.id}
                className={`welcome-sparkle absolute rounded-full ${dot.colorClass}`}
                style={{
                  left: `${dot.leftPct}%`,
                  top: `${dot.topPct}%`,
                  width: `${dot.sizePx}px`,
                  height: `${dot.sizePx}px`,
                  animationDelay: `${dot.delayMs}ms`,
                }}
              />
            ))}
          </div>
        )}

        {/* Elevated invitation card */}
        <div
          className="glass glow-sky relative z-20 w-full min-w-0 rounded-3xl border border-primary/45 bg-[#091124]/95 p-6 text-center shadow-2xl sm:p-8"
          style={{
            marginTop: isNone ? "0px" : "-175px",
            willChange: animating ? "transform, opacity" : "auto",
            transitionProperty: "transform, opacity",
            transitionDuration: isNone ? "0ms" : "750ms",
            transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
            opacity: isNone || stage >= 3 ? 1 : 0,
            transform: isNone
              ? "none"
              : stage >= 3
                ? "translate3d(0, 0, 0) scale(1)"
                : "translate3d(0, 56px, 0) scale(0.84)",
            pointerEvents: isNone || stage >= 3 ? "auto" : "none",
          }}
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-primary/45 bg-background/80 p-1.5 glow-sky">
            <img
              src={resolvedLogo}
              alt=""
              width={48}
              height={48}
              className="h-full w-full rounded-full object-contain"
            />
          </div>

          <p className="section-eyebrow mt-4 inline-flex items-center justify-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            <span>{variantBadge}</span>
          </p>

          <div
            className="mt-3 space-y-2 transition-[transform,opacity] duration-500"
            style={{
              opacity: isNone || stage >= 4 ? 1 : 0,
              transform: isNone || stage >= 4 ? "translate3d(0, 0, 0)" : "translate3d(0, 12px, 0)",
            }}
          >
            <h1
              id={headingId}
              className="font-display break-words text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl"
            >
              {title}
            </h1>
            <p id={descId} className="break-words text-sm font-medium text-primary sm:text-base">
              {subtitle}
            </p>
            {sanitizedDetails.length > 0 && (
              <div className="space-y-1 pt-2 text-xs leading-relaxed text-foreground/85 sm:text-sm">
                {sanitizedDetails.map((line, index) => (
                  <p key={`${index}-${line}`} className="mb-0 break-words">
                    {line}
                  </p>
                ))}
              </div>
            )}
          </div>

          <div
            className="mt-6 transition-[transform,opacity] duration-500"
            style={{
              opacity: isNone || stage >= 5 ? 1 : 0,
              transform: isNone || stage >= 5 ? "translate3d(0, 0, 0)" : "translate3d(0, 10px, 0)",
              pointerEvents: isNone || stage >= 5 ? "auto" : "none",
            }}
          >
            <Button
              ref={enterBtnRef}
              type="button"
              variant="hero"
              size="lg"
              onClick={handleEnter}
              className="min-h-12 w-full rounded-xl text-base font-semibold glow-sky focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span>{ctaLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  if (!mounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(overlayNode, document.body);
}
