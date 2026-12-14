import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion } from "framer-motion";
import { MOTION_CONFIG } from "@/lib/motion/motionConfig";
import { useMotionMode } from "@/lib/motion/MotionProvider";

interface FlipGroupContextValue {
  flippedId: string | null;
  openCard: (id: string, title?: string) => void;
  closeCard: (id?: string, title?: string) => void;
}

const FlipGroupContext = createContext<FlipGroupContextValue | null>(null);

/**
 * Coordinates a list/grid of FlipCards so only one card is flipped open at a time,
 * resets cleanly when `resetKey` changes, and announces state changes politely.
 */
export function FlipGroupProvider({
  children,
  resetKey,
}: {
  children: ReactNode;
  resetKey?: string;
}) {
  const [flippedId, setFlippedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    setFlippedId(null);
  }, [resetKey]);

  const openCard = useCallback((id: string, title?: string) => {
    setFlippedId(id);
    if (title) {
      setAnnouncement(`Showing details for ${title}. Press Escape or Back to return.`);
    }
  }, []);

  const closeCard = useCallback((id?: string, title?: string) => {
    setFlippedId((current) => {
      if (id && current !== id) return current;
      if (current !== null && title) {
        setAnnouncement(`Closed details for ${title}.`);
      }
      return null;
    });
  }, []);

  useEffect(() => {
    if (!flippedId) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeCard(flippedId, "card");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flippedId, closeCard]);

  return (
    <FlipGroupContext.Provider value={{ flippedId, openCard, closeCard }}>
      {children}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </FlipGroupContext.Provider>
  );
}

/**
 * Applies native `inert` AND explicit `tabindex="-1"` on hidden flip faces so
 * assistive technology, axe-core, and keyboard Tab cannot reach inactive controls.
 */
function useInertFace(ref: React.RefObject<HTMLDivElement | null>, hidden: boolean) {
  useEffect(() => {
    const container = ref.current;
    if (!container) return;

    const containerWithInert = container as HTMLDivElement & { inert?: boolean };
    containerWithInert.inert = hidden;

    const focusables = container.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
    );

    focusables.forEach((el) => {
      if (hidden) {
        if (!el.hasAttribute("data-orig-tabindex")) {
          el.setAttribute("data-orig-tabindex", el.getAttribute("tabindex") ?? "none");
        }
        el.setAttribute("tabindex", "-1");
      } else if (el.hasAttribute("data-orig-tabindex")) {
        const prev = el.getAttribute("data-orig-tabindex");
        el.removeAttribute("data-orig-tabindex");
        if (prev === "none" || prev === null) {
          el.removeAttribute("tabindex");
        } else {
          el.setAttribute("tabindex", prev);
        }
      }
    });
  }, [ref, hidden]);
}

export interface FlipCardFaceControls {
  isFlipped: boolean;
  flipToBack: () => void;
  flipToFront: () => void;
  detailsButtonRef: React.RefObject<HTMLButtonElement | null>;
  backButtonRef: React.RefObject<HTMLButtonElement | null>;
  frontId: string;
  backId: string;
}

export interface FlipCardProps {
  id: string;
  label: string;
  className?: string;
  renderFront: (controls: FlipCardFaceControls) => ReactNode;
  renderBack: (controls: FlipCardFaceControls) => ReactNode;
}

/**
 * Accessible 3D flip card stacked in a single CSS grid cell so card height never jumps.
 * Uses 3D rotateY in "full" mode and a simple opacity crossfade in "lite"/"none" modes
 * with a stable DOM subtree across SSR hydration.
 */
export function FlipCard({ id, label, className = "", renderFront, renderBack }: FlipCardProps) {
  const { mode, hydrated } = useMotionMode();
  const group = useContext(FlipGroupContext);
  const [localFlipped, setLocalFlipped] = useState(false);

  const isFlipped = group ? group.flippedId === id : localFlipped;
  const wasFlippedRef = useRef(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const frontFaceRef = useRef<HTMLDivElement>(null);
  const backFaceRef = useRef<HTMLDivElement>(null);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);

  const reactId = useId();
  const frontId = `${reactId}-front`;
  const backId = `${reactId}-back`;

  const flipToBack = useCallback(() => {
    if (group) {
      group.openCard(id, label);
    } else {
      setLocalFlipped(true);
    }
  }, [group, id, label]);

  const flipToFront = useCallback(() => {
    if (group) {
      group.closeCard(id, label);
    } else {
      setLocalFlipped(false);
    }
  }, [group, id, label]);

  useEffect(() => {
    if (isFlipped && !wasFlippedRef.current) {
      const timer = window.setTimeout(() => {
        backButtonRef.current?.focus({ preventScroll: true });
      }, 40);
      wasFlippedRef.current = true;
      return () => window.clearTimeout(timer);
    }

    if (!isFlipped && wasFlippedRef.current) {
      const timer = window.setTimeout(() => {
        const active = document.activeElement;
        if (!active || active === document.body || rootRef.current?.contains(active)) {
          detailsButtonRef.current?.focus({ preventScroll: true });
        }
      }, 40);
      wasFlippedRef.current = false;
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isFlipped]);

  useEffect(() => {
    if (!isFlipped) return;

    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        flipToFront();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isFlipped, flipToFront]);

  useInertFace(frontFaceRef, isFlipped);
  useInertFace(backFaceRef, !isFlipped);

  const controls: FlipCardFaceControls = {
    isFlipped,
    flipToBack,
    flipToFront,
    detailsButtonRef,
    backButtonRef,
    frontId,
    backId,
  };

  const use3DFlip = hydrated && mode === "full";
  const fadeDurationMs = mode === "none" ? 0 : Math.round(MOTION_CONFIG.flip.liteDuration * 1000);

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`.trim()}
      style={use3DFlip ? { perspective: `${MOTION_CONFIG.flip.perspective}px` } : undefined}
    >
      <motion.div
        animate={use3DFlip ? { rotateY: isFlipped ? 180 : 0 } : { rotateY: 0 }}
        transition={
          use3DFlip
            ? { duration: MOTION_CONFIG.flip.duration, ease: MOTION_CONFIG.flip.ease }
            : { duration: 0 }
        }
        className={`grid grid-cols-1 grid-rows-1 h-full ${use3DFlip ? "preserve-3d" : ""}`.trim()}
        style={{
          transformStyle: use3DFlip ? "preserve-3d" : undefined,
          willChange: use3DFlip && isFlipped ? "transform" : "auto",
        }}
      >
        <div
          ref={frontFaceRef}
          id={frontId}
          aria-hidden={isFlipped}
          inert={isFlipped ? true : undefined}
          className={`col-start-1 row-start-1 min-h-full ${use3DFlip ? "backface-hidden" : "transition-opacity ease-out"}`.trim()}
          style={
            use3DFlip
              ? {
                  WebkitBackfaceVisibility: "hidden",
                  backfaceVisibility: "hidden",
                  transform: "rotateY(0deg) translateZ(0)",
                  pointerEvents: isFlipped ? "none" : "auto",
                }
              : {
                  transitionDuration: `${fadeDurationMs}ms`,
                  opacity: isFlipped ? 0 : 1,
                  pointerEvents: isFlipped ? "none" : "auto",
                }
          }
        >
          {renderFront(controls)}
        </div>

        <div
          ref={backFaceRef}
          id={backId}
          aria-hidden={!isFlipped}
          inert={!isFlipped ? true : undefined}
          className={`col-start-1 row-start-1 min-h-full ${use3DFlip ? "backface-hidden" : "transition-opacity ease-out"}`.trim()}
          style={
            use3DFlip
              ? {
                  WebkitBackfaceVisibility: "hidden",
                  backfaceVisibility: "hidden",
                  transform: "rotateY(180deg) translateZ(0)",
                  pointerEvents: isFlipped ? "auto" : "none",
                }
              : {
                  transitionDuration: `${fadeDurationMs}ms`,
                  opacity: isFlipped ? 1 : 0,
                  pointerEvents: isFlipped ? "auto" : "none",
                }
          }
        >
          {renderBack(controls)}
        </div>
      </motion.div>
    </div>
  );
}
