import { useEffect, useRef } from "react";
import type { AdminTheme } from "@/lib/admin-theme";

interface WarpParticle {
  angle: number;
  speed: number;
  radius: number;
  size: number;
  alpha: number;
  rgb: string;
}

interface PlasmaRibbon {
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  endX: number;
  endY: number;
  delay: number;
  width: number;
  alpha: number;
}

export interface PortalOrigin {
  x: number;
  y: number;
}

const PORTAL_DURATION_MS = 1680;

function sampleCubicBezier(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

export function AdminPostLoginPortal({
  open,
  theme = "light",
  origin,
  onComplete,
}: {
  open: boolean;
  theme?: AdminTheme;
  origin?: PortalOrigin | null;
  onComplete: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      completedRef.current = false;
      return;
    }

    if (
      typeof window === "undefined" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      onComplete();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      const id = window.setTimeout(onComplete, 400);
      return () => window.clearTimeout(id);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      const id = window.setTimeout(onComplete, 400);
      return () => window.clearTimeout(id);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ox = origin?.x ?? width * 0.5;
    const oy = origin?.y ?? height * 0.58;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxDim = Math.hypot(width, height);

    const particles: WarpParticle[] = Array.from({ length: 78 }, (_, idx) => {
      const seed = (idx * 137.508) % 360;
      const angle = (seed * Math.PI) / 180;
      return {
        angle,
        speed: 0.45 + ((idx * 19) % 100) / 85,
        radius: ((idx * 31) % 60) + 12,
        size: 1.8 + ((idx * 7) % 5) * 0.85,
        alpha: 0.5 + ((idx * 11) % 50) / 100,
        rgb: idx % 3 === 0 ? "165, 243, 252" : idx % 2 === 0 ? "56, 189, 248" : "34, 211, 238",
      };
    });

    // Luminous cyan plasma ribbons sweeping radially toward the console corners and rails
    const ribbons: PlasmaRibbon[] = [
      {
        cp1x: cx - width * 0.14,
        cp1y: cy - height * 0.1,
        cp2x: width * 0.16,
        cp2y: height * 0.2,
        endX: 16,
        endY: 16,
        delay: 0.0,
        width: 3.2,
        alpha: 0.95,
      },
      {
        cp1x: cx + width * 0.15,
        cp1y: cy - height * 0.14,
        cp2x: width * 0.82,
        cp2y: height * 0.16,
        endX: width - 16,
        endY: 16,
        delay: 0.04,
        width: 3.4,
        alpha: 0.95,
      },
      {
        cp1x: cx - width * 0.18,
        cp1y: cy + height * 0.12,
        cp2x: width * 0.14,
        cp2y: height * 0.84,
        endX: 16,
        endY: height - 16,
        delay: 0.06,
        width: 3.0,
        alpha: 0.9,
      },
      {
        cp1x: cx + width * 0.16,
        cp1y: cy + height * 0.12,
        cp2x: width * 0.84,
        cp2y: height * 0.82,
        endX: width - 16,
        endY: height - 16,
        delay: 0.03,
        width: 3.0,
        alpha: 0.9,
      },
      {
        cp1x: cx - width * 0.22,
        cp1y: cy - height * 0.03,
        cp2x: width * 0.18,
        cp2y: height * 0.45,
        endX: width > 768 ? 260 : 16,
        endY: 72,
        delay: 0.08,
        width: 2.2,
        alpha: 0.85,
      },
      {
        cp1x: cx + width * 0.2,
        cp1y: cy + height * 0.04,
        cp2x: width * 0.8,
        cp2y: height * 0.5,
        endX: width - 16,
        endY: 72,
        delay: 0.1,
        width: 2.2,
        alpha: 0.85,
      },
    ];

    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / PORTAL_DURATION_MS);

      ctx.clearRect(0, 0, width, height);

      // Deep midnight spatial backdrop holds full opacity during warp burst, then reveals console
      const backdropAlpha = t < 0.42 ? 0.97 : Math.max(0, 0.97 * (1 - (t - 0.42) / 0.44));
      if (backdropAlpha > 0.005) {
        const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, maxDim * 0.72);
        bgGrad.addColorStop(0, `rgba(10, 26, 52, ${backdropAlpha})`);
        bgGrad.addColorStop(0.55, `rgba(5, 13, 28, ${backdropAlpha})`);
        bgGrad.addColorStop(1, `rgba(3, 8, 18, ${backdropAlpha})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);
      }

      const streamOpacity = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
      if (streamOpacity > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        // Expanding central warp bloom
        if (t < 0.52) {
          const bloomAlpha = Math.sin((t / 0.52) * Math.PI) * 0.42;
          const bloomRadius = 90 + t * 520;
          const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, bloomRadius);
          bloom.addColorStop(0, `rgba(165, 243, 252, ${bloomAlpha})`);
          bloom.addColorStop(0.4, `rgba(56, 189, 248, ${bloomAlpha * 0.55})`);
          bloom.addColorStop(1, "rgba(56, 189, 248, 0)");
          ctx.fillStyle = bloom;
          ctx.beginPath();
          ctx.arc(cx, cy, bloomRadius, 0, Math.PI * 2);
          ctx.fill();
        }

        // Sweeping cyan plasma fiber ribbons
        const ribbonWindow = Math.min(1, t / 0.64);
        for (const r of ribbons) {
          const local = Math.max(0, Math.min(1, (ribbonWindow - r.delay) / (1 - r.delay)));
          if (local <= 0.01) continue;

          const head = Math.min(1, local * 1.25);
          const tail = Math.max(0, local - 0.42);
          const steps = 22;

          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const p = tail + ((head - tail) * s) / steps;
            const px = sampleCubicBezier(p, ox, r.cp1x, r.cp2x, r.endX);
            const py = sampleCubicBezier(p, oy, r.cp1y, r.cp2y, r.endY);
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }

          ctx.strokeStyle = `rgba(34, 211, 238, ${0.34 * r.alpha * streamOpacity})`;
          ctx.lineWidth = r.width * 3.4;
          ctx.lineCap = "round";
          ctx.stroke();

          ctx.strokeStyle = `rgba(224, 242, 254, ${0.92 * r.alpha * streamOpacity})`;
          ctx.lineWidth = r.width;
          ctx.lineCap = "round";
          ctx.stroke();
        }

        // Radial starfield orbs & soft neon streaks
        const warpFactor = t * t * 1.65 + t * 0.55;
        for (const p of particles) {
          const dist = p.radius + warpFactor * p.speed * (maxDim * 0.34);
          const px = cx + Math.cos(p.angle) * dist;
          const py = cy + Math.sin(p.angle) * dist;
          if (px < -40 || px > width + 40 || py < -40 || py > height + 40) continue;

          const depthScale = Math.min(2.2, 0.55 + dist / (maxDim * 0.35));
          const r = p.size * depthScale;
          const alpha = p.alpha * streamOpacity;

          const glow = ctx.createRadialGradient(px, py, 0, px, py, r * 3.2);
          glow.addColorStop(0, `rgba(224, 242, 254, ${alpha})`);
          glow.addColorStop(0.35, `rgba(${p.rgb}, ${alpha * 0.65})`);
          glow.addColorStop(1, `rgba(${p.rgb}, 0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(px, py, r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else if (!completedRef.current) {
        completedRef.current = true;
        onComplete();
      }
    };

    rafId = window.requestAnimationFrame(tick);
    const safetyTimer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete();
      }
    }, PORTAL_DURATION_MS + 140);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(safetyTimer);
    };
  }, [open, origin, onComplete]);

  if (!open) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* Wireframe Admin Console Perimeter Outline */}
      <div className="admin-wireframe-frame absolute inset-3 overflow-hidden rounded-2xl border border-sky-400/55 shadow-[0_0_52px_-8px_rgba(56,189,248,0.45),inset_0_0_32px_-12px_rgba(34,211,238,0.3)] sm:inset-5">
        <div
          className={
            theme === "dark"
              ? "flex h-14 items-center justify-between border-b border-sky-400/35 bg-[#061124]/45 px-5"
              : "flex h-14 items-center justify-between border-b border-sky-400/45 bg-slate-950/35 px-5"
          }
        >
          <span className="text-[11px] font-semibold uppercase tracking-[0.26em] text-sky-300">
            Techkriti 3.0 · Admin Console
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-cyan-200/90">
            <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-300 shadow-[0_0_8px_#67e8f9]" />
            Session verified
          </span>
        </div>
        <div className="hidden h-[calc(100%-3.5rem)] md:block md:w-[244px] md:border-r md:border-sky-400/25" />
      </div>
    </div>
  );
}
