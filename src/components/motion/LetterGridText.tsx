import { useEffect, useMemo, useRef, useState } from "react";
import { useMotionMode } from "@/lib/motion/MotionProvider";

const MATRIX_GLYPHS = ["░", "▒", "▓", "┼", "×", "▫", "·", "+"];

function splitGraphemes(input: string): string[] {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
    return Array.from(segmenter.segment(input), (seg) => seg.segment);
  }
  return Array.from(input);
}

interface IndexedToken {
  type: "word" | "space";
  text: string;
  chars: Array<{ char: string; index: number }>;
}

function buildWordTokens(graphemes: string[]): IndexedToken[] {
  const tokens: IndexedToken[] = [];
  let i = 0;
  while (i < graphemes.length) {
    const g = graphemes[i] ?? "";
    if (/\s/.test(g)) {
      tokens.push({ type: "space", text: g, chars: [{ char: g, index: i }] });
      i += 1;
      continue;
    }
    const chars: Array<{ char: string; index: number }> = [];
    let wordText = "";
    while (i < graphemes.length && !/\s/.test(graphemes[i] ?? "")) {
      const ch = graphemes[i] ?? "";
      chars.push({ char: ch, index: i });
      wordText += ch;
      i += 1;
    }
    tokens.push({ type: "word", text: wordText, chars });
  }
  return tokens;
}

export interface LetterGridTextProps {
  text: string;
  className?: string;
  /** Optional key to re-trigger the matrix grid resolve animation (e.g. hero replay). */
  replayKey?: number | string;
  /** Trigger immediately on mount rather than waiting for viewport intersection. */
  immediate?: boolean;
  /** Subtle monospace coordinate grid accent around unsettled cells. */
  showCellGrid?: boolean;
}

/**
 * Kinetic letter-grid typography reveal: resolves grapheme clusters (preserving
 * Devanagari akshar ligatures and word wrapping) across staggered coordinate cells
 * before settling to native crisp typography (preserving gradients like .text-gradient).
 */
export function LetterGridText({
  text,
  className = "",
  replayKey = 0,
  immediate = false,
  showCellGrid = true,
}: LetterGridTextProps) {
  const { mode, hydrated } = useMotionMode();
  const rootRef = useRef<HTMLSpanElement>(null);
  const graphemes = useMemo(() => splitGraphemes(text), [text]);
  const tokens = useMemo(() => buildWordTokens(graphemes), [graphemes]);
  const [settledCount, setSettledCount] = useState<number>(graphemes.length);
  const [tick, setTick] = useState(0);
  const [triggered, setTriggered] = useState(false);

  const shouldAnimate = hydrated && mode !== "none";

  useEffect(() => {
    if (!shouldAnimate) {
      setSettledCount(graphemes.length);
      setTriggered(false);
      return;
    }

    const el = rootRef.current;
    if (!el || typeof window === "undefined") {
      setSettledCount(graphemes.length);
      return;
    }

    setTriggered(false);
    setSettledCount(0);

    const startReveal = () => setTriggered(true);

    if (immediate) {
      const raf = window.requestAnimationFrame(startReveal);
      return () => window.cancelAnimationFrame(raf);
    }

    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96) {
      startReveal();
      return;
    }

    if (typeof IntersectionObserver === "undefined") {
      startReveal();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startReveal();
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -24px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldAnimate, graphemes.length, immediate, replayKey, text]);

  useEffect(() => {
    if (!shouldAnimate || !triggered) return;

    const stepMs = mode === "full" ? 22 : 28;
    const stride = graphemes.length > 26 ? 2 : 1;
    let current = 0;

    const intervalId = window.setInterval(() => {
      current = Math.min(graphemes.length, current + stride);
      setSettledCount(current);
      setTick((t) => t + 1);
      if (current >= graphemes.length) {
        window.clearInterval(intervalId);
      }
    }, stepMs);

    return () => window.clearInterval(intervalId);
  }, [shouldAnimate, triggered, graphemes.length, mode]);

  const isSettled = !shouldAnimate || (triggered && settledCount >= graphemes.length);

  if (isSettled) {
    return (
      <span ref={rootRef} className={className}>
        {text}
      </span>
    );
  }

  return (
    <span ref={rootRef} className="relative inline-block">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline">
        {tokens.map((tok, tokIdx) => {
          if (tok.type === "space") {
            return <span key={`sp-${tokIdx}`}>{tok.text}</span>;
          }
          return (
            <span key={`wd-${tokIdx}`} className="inline-block whitespace-nowrap">
              {tok.chars.map(({ char, index }) => {
                const settled = triggered && index < settledCount;
                const activeWindow = triggered && index >= settledCount && index < settledCount + 4;
                const glyph = activeWindow
                  ? MATRIX_GLYPHS[(index + tick) % MATRIX_GLYPHS.length]
                  : char;

                return (
                  <span
                    key={`${index}-${char}`}
                    className={`inline-block transition-all duration-300 ${
                      settled
                        ? "translate-y-0 text-foreground opacity-100 [transform:perspective(500px)_rotateX(0deg)]"
                        : activeWindow
                          ? showCellGrid
                            ? "rounded-[3px] border border-primary/45 bg-primary/10 px-[1px] text-primary opacity-95 [transform:perspective(500px)_rotateX(-18deg)]"
                            : "text-primary opacity-90"
                          : "translate-y-1 text-foreground/20 opacity-20 [transform:perspective(500px)_rotateX(-65deg)]"
                    }`}
                  >
                    {settled ? char : glyph}
                  </span>
                );
              })}
            </span>
          );
        })}
      </span>
    </span>
  );
}
