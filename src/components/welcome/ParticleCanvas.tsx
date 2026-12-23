import { useEffect, useRef, type RefObject } from "react";

export type InvitationPhase = "closed" | "burst" | "rising" | "spinning" | "opened";

export interface ParticleCanvasProps {
  phase: InvitationPhase;
  sealRef: RefObject<HTMLButtonElement | null>;
  cardRef: RefObject<HTMLDivElement | null>;
  prefersReducedMotion: boolean;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  drag: number;
  life: number;
  maxLife: number;
  hue: "cyan" | "white";
  history: Array<{ x: number; y: number }>;
}

interface AmbientBokeh {
  cluster: number;
  t: number;
  offsetX: number;
  offsetY: number;
  radius: number;
  speed: number;
  pulsePhase: number;
  pulseSpeed: number;
  isCyan: boolean;
}

interface SpiralSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  cyan: boolean;
}

/**
 * High-DPI Canvas FX layer:
 * 1. Cyan radial light-streak explosion on the wax seal ('burst')
 * 2. Two golden helical comet lines that do a full continuous rotation around the card
 *    during 'rising' + 'spinning' and then dissolve completely before 'opened'
 * 3. Luminous golden & cyan corner bokeh sparkles on the settled card ('opened')
 */
export default function ParticleCanvas({
  phase,
  sealRef,
  cardRef,
  prefersReducedMotion,
}: ParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef<InvitationPhase>(phase);
  const phaseStartedAtRef = useRef<number>(
    typeof performance !== "undefined" ? performance.now() : 0,
  );
  const spiralStartRef = useRef<number | null>(null);

  useEffect(() => {
    const now = performance.now();
    phaseRef.current = phase;
    phaseStartedAtRef.current = now;

    if (phase === "rising") {
      spiralStartRef.current = now;
    } else if (phase === "closed" || phase === "burst") {
      spiralStartRef.current = null;
    }
  }, [phase]);

  useEffect(() => {
    if (prefersReducedMotion || typeof window === "undefined") return undefined;

    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let animationFrameId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    let burstParticles: BurstParticle[] = [];
    let burstSeededForPhase = "";

    const seedBurst = (originX: number, originY: number): BurstParticle[] => {
      const count = 76;
      const items: BurstParticle[] = [];
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.2;
        const speed = 2.4 + Math.random() * 5.8;
        const size = 1.6 + Math.random() * 2.8;
        items.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size,
          drag: 0.94 + Math.random() * 0.03,
          life: 0,
          maxLife: 44 + Math.random() * 34,
          hue: Math.random() > 0.2 ? "cyan" : "white",
          history: [],
        });
      }
      return items;
    };

    const ambientBokeh: AmbientBokeh[] = Array.from({ length: 48 }).map((_, idx) => ({
      cluster: idx % 5,
      t: Math.random(),
      offsetX: (Math.random() - 0.5) * 38,
      offsetY: (Math.random() - 0.5) * 38,
      radius: 1.4 + Math.random() * 3.6,
      speed: 0.002 + Math.random() * 0.0038,
      pulsePhase: Math.random() * Math.PI * 2,
      pulseSpeed: 0.03 + Math.random() * 0.04,
      isCyan: idx % 4 === 0,
    }));

    const spiralSparks: SpiralSpark[] = [];

    const drawGlowingCircle = (
      x: number,
      y: number,
      r: number,
      innerColor: string,
      outerColor: string,
      alpha: number,
    ) => {
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      grad.addColorStop(0, innerColor);
      grad.addColorStop(0.35, outerColor);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const getAnchorCenters = () => {
      let sealX = width / 2;
      let sealY = height * 0.5;
      if (sealRef.current) {
        const sr = sealRef.current.getBoundingClientRect();
        if (sr.width > 0) {
          sealX = sr.left + sr.width / 2;
          sealY = sr.top + sr.height / 2;
        }
      }

      let cardRect = {
        left: width / 2 - 185,
        top: height * 0.12,
        width: 370,
        height: 440,
      };
      if (cardRef.current) {
        const cr = cardRef.current.getBoundingClientRect();
        if (cr.width > 20 && cr.height > 20) {
          cardRect = cr;
        }
      }

      return { sealX, sealY, cardRect };
    };

    const render = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "lighter";

      const currentPhase = phaseRef.current;
      const elapsed = now - phaseStartedAtRef.current;
      const { sealX, sealY, cardRect } = getAnchorCenters();

      // 1. BURST PHASE: Cyan starburst & radial light filaments on the seal
      if (currentPhase === "burst") {
        if (burstSeededForPhase !== "burst") {
          burstParticles = seedBurst(sealX, sealY);
          burstSeededForPhase = "burst";
        }

        const flashProgress = Math.min(elapsed / 850, 1);
        const flashAlpha = Math.sin(flashProgress * Math.PI) * 0.95;
        const flashRadius = 38 + Math.sin(flashProgress * Math.PI) * 72;
        drawGlowingCircle(
          sealX,
          sealY,
          flashRadius * 0.45,
          "rgba(255,255,255,1)",
          "rgba(0,235,255,0.85)",
          flashAlpha,
        );

        burstParticles.forEach((p) => {
          p.life += 1;
          if (p.life > p.maxLife) return;

          p.history.push({ x: p.x, y: p.y });
          if (p.history.length > 9) p.history.shift();

          p.vx *= p.drag;
          p.vy *= p.drag;
          p.vy += 0.018;
          p.x += p.vx;
          p.y += p.vy;

          const progress = p.life / p.maxLife;
          const alpha = progress < 0.15 ? progress / 0.15 : 1 - (progress - 0.15) / 0.85;

          const firstPt = p.history[0];
          if (p.history.length > 1 && firstPt) {
            ctx.save();
            ctx.globalAlpha = alpha * 0.85;
            ctx.strokeStyle =
              p.hue === "white" ? "rgba(210, 252, 255, 0.95)" : "rgba(0, 232, 255, 0.9)";
            ctx.lineWidth = p.size * 0.9;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(firstPt.x, firstPt.y);
            for (let j = 1; j < p.history.length; j += 1) {
              const pt = p.history[j];
              if (pt) ctx.lineTo(pt.x, pt.y);
            }
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            ctx.restore();
          }

          drawGlowingCircle(
            p.x,
            p.y,
            p.size * 0.9,
            "rgba(255,255,255,1)",
            "rgba(0,232,255,0.9)",
            alpha,
          );
        });
      } else {
        burstSeededForPhase = "";
      }

      // 2. CONTINUOUS SPIRAL PHASE: 2 golden lines rotate around the rising card & dissolve cleanly
      if (
        spiralStartRef.current !== null &&
        currentPhase !== "closed" &&
        currentPhase !== "burst"
      ) {
        const spiralDuration = 1850;
        const spiralElapsed = now - spiralStartRef.current;

        if (spiralElapsed < 1400) {
          burstParticles.forEach((p) => {
            p.life += 0.7;
            if (p.life > p.maxLife * 1.45) return;
            p.vx *= 0.97;
            p.vy = p.vy * 0.97 + 0.025;
            p.x += p.vx;
            p.y += p.vy;
            const alpha = Math.max(0, 1 - p.life / (p.maxLife * 1.45)) * 0.6;
            drawGlowingCircle(
              p.x,
              p.y,
              p.size * 0.75,
              "rgba(220,255,255,0.9)",
              "rgba(0,220,255,0.7)",
              alpha,
            );
          });
        }

        if (spiralElapsed < spiralDuration) {
          const totalProg = spiralElapsed / spiralDuration;
          const cx = cardRect.left + cardRect.width / 2;
          const cy = cardRect.top + cardRect.height / 2;
          const rx = cardRect.width * 0.62;
          const ry = cardRect.height * 0.44;

          let envelopeAlpha = 1;
          if (totalProg < 0.15) {
            envelopeAlpha = totalProg / 0.15;
          } else if (totalProg > 0.72) {
            envelopeAlpha = Math.max(0, 1 - (totalProg - 0.72) / 0.28);
          }

          const spinAngle = totalProg * Math.PI * 4.2;
          const headFrac = Math.min(1.15, totalProg * 1.25);
          const tailFrac = Math.max(0, totalProg * 1.1 - 0.55);

          if (headFrac > tailFrac && envelopeAlpha > 0.01) {
            for (let strand = 0; strand < 2; strand += 1) {
              const phaseOffset = strand * Math.PI;
              const steps = 42;

              ctx.save();
              ctx.beginPath();
              for (let s = 0; s <= steps; s += 1) {
                const frac = tailFrac + ((headFrac - tailFrac) * s) / steps;
                const theta = frac * Math.PI * 2.2 + spinAngle + phaseOffset;
                const px = cx + Math.cos(theta) * rx * (1.02 - frac * 0.14);
                const py = cy + ry - frac * (ry * 2.05) + Math.sin(theta) * 26;

                if (s === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);

                if (s > steps - 8 && spiralSparks.length < 150 && Math.random() > 0.45) {
                  spiralSparks.push({
                    x: px + (Math.random() - 0.5) * 14,
                    y: py + (Math.random() - 0.5) * 14,
                    vx: (Math.random() - 0.5) * 1.4,
                    vy: -0.5 - Math.random() * 1.4,
                    r: 1.5 + Math.random() * 2.8,
                    life: 0,
                    maxLife: 24 + Math.random() * 20,
                    cyan: Math.random() > 0.68,
                  });
                }
              }

              ctx.globalAlpha = envelopeAlpha * (strand === 0 ? 0.9 : 0.68);
              ctx.strokeStyle = strand === 0 ? "#FFF0A8" : "#F5C451";
              ctx.lineWidth = strand === 0 ? 2.4 : 1.7;
              ctx.lineCap = "round";
              ctx.shadowColor = "#F5C451";
              ctx.shadowBlur = 16;
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      }

      for (let i = spiralSparks.length - 1; i >= 0; i -= 1) {
        const sp = spiralSparks[i];
        if (!sp) continue;
        sp.life += 1;
        if (sp.life >= sp.maxLife) {
          spiralSparks.splice(i, 1);
          continue;
        }
        sp.x += sp.vx;
        sp.y += sp.vy;
        const alpha = Math.sin((sp.life / sp.maxLife) * Math.PI) * 0.85;
        drawGlowingCircle(
          sp.x,
          sp.y,
          sp.r,
          "rgba(255,255,255,0.95)",
          sp.cyan ? "rgba(0,225,255,0.85)" : "rgba(245,196,81,0.9)",
          alpha,
        );
      }

      // 3. OPENED PHASE: Luminous golden & cyan corner bokeh around card frame
      if (currentPhase === "spinning" || currentPhase === "opened") {
        const settleFade = currentPhase === "spinning" ? Math.min(elapsed / 700, 1) * 0.7 : 1;

        ambientBokeh.forEach((b) => {
          b.t = (b.t + b.speed) % 1;
          b.pulsePhase += b.pulseSpeed;

          let bx: number;
          let by: number;

          if (b.cluster === 0) {
            bx = cardRect.left + 12 + b.offsetX * 0.85;
            by = cardRect.top + 24 + b.offsetY * 1.0 - b.t * 26;
          } else if (b.cluster === 1) {
            bx = cardRect.left + cardRect.width - 12 + b.offsetX * 1.05;
            by = cardRect.top + cardRect.height - 24 + b.offsetY * 1.0 - b.t * 28;
          } else if (b.cluster === 2) {
            bx = cardRect.left + b.offsetX * 0.5;
            by = cardRect.top + cardRect.height * (1 - b.t);
          } else if (b.cluster === 3) {
            bx = cardRect.left + cardRect.width + b.offsetX * 0.55;
            by = cardRect.top + cardRect.height * (1 - b.t);
          } else {
            bx = cardRect.left + cardRect.width * 0.5 + b.offsetX * 4;
            by = cardRect.top + cardRect.height * 0.88 + b.offsetY - b.t * 40;
          }

          const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(b.pulsePhase));
          const edgeFade = Math.sin(b.t * Math.PI);
          const alpha = settleFade * twinkle * (0.42 + 0.58 * edgeFade);

          drawGlowingCircle(
            bx,
            by,
            b.radius,
            "rgba(255, 252, 230, 0.95)",
            b.isCyan ? "rgba(0, 224, 255, 0.8)" : "rgba(247, 200, 74, 0.88)",
            alpha,
          );
        });
      }

      ctx.globalCompositeOperation = "source-over";
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener("resize", resize);
    };
  }, [prefersReducedMotion, sealRef, cardRef]);

  if (prefersReducedMotion) return null;

  return (
    <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-40" aria-hidden="true" />
  );
}
