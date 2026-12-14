import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { motion } from "framer-motion";
import { computeStaggerDelay, MOTION_CONFIG } from "@/lib/motion/motionConfig";
import { useMotionMode } from "@/lib/motion/MotionProvider";

export type RevealPreset = "foldDown" | "slideLeft" | "slideRight" | "rise";

export interface Reveal3DProps {
  children: ReactNode;
  preset?: RevealPreset;
  index?: number;
  delay?: number;
  className?: string;
}

function getHiddenState(preset: RevealPreset, isLite: boolean) {
  if (isLite || preset === "rise") {
    return { opacity: 0, y: MOTION_CONFIG.reveal.riseDistancePx };
  }

  switch (preset) {
    case "foldDown":
      return {
        opacity: 0,
        rotateX: MOTION_CONFIG.reveal.foldAngleDeg,
        y: -12,
      };
    case "slideLeft":
      return {
        opacity: 0,
        x: -MOTION_CONFIG.reveal.slideDistancePx,
        rotateY: MOTION_CONFIG.reveal.slideAngleDeg,
      };
    case "slideRight":
      return {
        opacity: 0,
        x: MOTION_CONFIG.reveal.slideDistancePx,
        rotateY: -MOTION_CONFIG.reveal.slideAngleDeg,
      };
  }
}

const VISIBLE_STATE = {
  opacity: 1,
  x: 0,
  y: 0,
  rotateX: 0,
  rotateY: 0,
};

/**
 * Scroll-triggered 3D reveal using transform and opacity only.
 * Renders fully visible on SSR/no-JS, downgrades to simple rise in lite mode,
 * disables animation in reduced-motion ("none"), and reveals immediately on focus.
 */
export function Reveal3D({
  children,
  preset = "rise",
  index = 0,
  delay,
  className = "",
}: Reveal3DProps) {
  const { mode, hydrated } = useMotionMode();
  const containerRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(true);
  const [armed, setArmed] = useState(false);
  const [animating, setAnimating] = useState(false);

  useEffect(() => {
    if (!hydrated) return;
    if (mode === "none") {
      setArmed(false);
      setRevealed(true);
      setAnimating(false);
      return;
    }

    const el = containerRef.current;
    if (!el || typeof window === "undefined") return;

    // Never hide elements already inside or above the viewport on hydration or history scroll restoration
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96) {
      setArmed(false);
      setRevealed(true);
      return;
    }

    setRevealed(false);
    setArmed(true);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setAnimating(true);
            setRevealed(true);
            observer.disconnect();
            break;
          }
        }
      },
      {
        rootMargin: MOTION_CONFIG.reveal.viewportRootMargin,
        threshold: MOTION_CONFIG.reveal.viewportThreshold,
      },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hydrated, mode]);

  const handleFocusCapture = useCallback(() => {
    if (!revealed) {
      setAnimating(true);
      setRevealed(true);
    }
  }, [revealed]);

  const isLite = mode === "lite";
  const resolvedDelay = delay ?? computeStaggerDelay(index);
  const hiddenState = getHiddenState(preset, isLite);
  const duration = isLite ? MOTION_CONFIG.reveal.liteDuration : MOTION_CONFIG.reveal.duration;
  const usesPerspective = !isLite && preset !== "rise";
  const origin = !isLite && preset === "foldDown" ? "top center" : "center center";

  // Before hydration or in "none" mode, render a clean, static, visible container
  if (!hydrated || mode === "none" || !armed) {
    return (
      <div ref={containerRef} className={className}>
        {children}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onFocusCapture={handleFocusCapture}
      className={className}
      style={usesPerspective ? { perspective: `${MOTION_CONFIG.reveal.perspective}px` } : undefined}
    >
      <motion.div
        initial={hiddenState}
        animate={revealed ? VISIBLE_STATE : hiddenState}
        transition={{
          duration,
          delay: resolvedDelay,
          ease: MOTION_CONFIG.reveal.ease,
        }}
        onAnimationComplete={() => setAnimating(false)}
        style={{
          transformOrigin: origin,
          willChange: animating ? "transform, opacity" : "auto",
        }}
      >
        {children}
      </motion.div>
    </div>
  );
}

export interface TiltCardProps {
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}

/**
 * Optional desktop-only subtle pointer tilt (max 8 deg), throttled with rAF.
 * Disabled on touch pointers, lite/none motion modes, and flipped cards.
 */
export function TiltCard({ children, disabled = false, className = "" }: TiltCardProps) {
  const { mode, hydrated } = useMotionMode();
  const cardRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);

  const canTilt = hydrated && mode === "full" && !disabled;

  const resetTilt = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const el = cardRef.current;
    if (el) {
      el.style.transform = "";
      el.style.willChange = "auto";
    }
  }, []);

  useEffect(() => {
    if (!canTilt) {
      resetTilt();
    }
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [canTilt, resetTilt]);

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!canTilt || e.pointerType !== "mouse") return;
      const el = cardRef.current;
      if (!el) return;

      const clientX = e.clientX;
      const clientY = e.clientY;

      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = window.requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const normX = ((clientX - rect.left) / rect.width - 0.5) * 2;
        const normY = ((clientY - rect.top) / rect.height - 0.5) * 2;
        const rotateY = Math.max(-1, Math.min(1, normX)) * MOTION_CONFIG.tilt.maxDeg;
        const rotateX = -Math.max(-1, Math.min(1, normY)) * MOTION_CONFIG.tilt.maxDeg;
        el.style.willChange = "transform";
        el.style.transform = `perspective(${MOTION_CONFIG.tilt.perspective}px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) scale3d(${MOTION_CONFIG.tilt.scale}, ${MOTION_CONFIG.tilt.scale}, 1)`;
      });
    },
    [canTilt],
  );

  return (
    <div
      ref={cardRef}
      onPointerMove={canTilt ? handlePointerMove : undefined}
      onPointerLeave={canTilt ? resetTilt : undefined}
      onPointerCancel={canTilt ? resetTilt : undefined}
      className={`transition-transform duration-200 ease-out ${className}`.trim()}
    >
      {children}
    </div>
  );
}
