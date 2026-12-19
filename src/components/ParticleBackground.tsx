import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useSiteTheme } from "@/hooks/useSiteTheme";
import { MOTION_CONFIG } from "@/lib/motion/motionConfig";
import { useMotionMode } from "@/lib/motion/MotionProvider";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
}

interface LaserBeam {
  angle: number;
  speed: number;
  width: number;
  color: string;
  alpha: number;
  originXFactor: number;
}

const BEAM_PALETTE = [
  { color: "0, 163, 255", alpha: 0.1 }, // Vibrant Sky
  { color: "2, 132, 199", alpha: 0.08 }, // Electric Azure
  { color: "225, 29, 72", alpha: 0.07 }, // Crimson Red
  { color: "245, 158, 11", alpha: 0.06 }, // Festive Amber
];

/**
 * Night-blue neon background with drifting particles and sweeping laser beams.
 * - "none": static night-blue radial gradient
 * - "lite": static gradient with two soft ambient neon glows
 * - "full": hardware-capped canvas animation that runs continuously while the tab is visible
 */
export default function ParticleBackground() {
  const { mode, hydrated } = useMotionMode();
  const { theme } = useSiteTheme();
  const isLight = theme === "light";
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!hydrated || mode !== "full") return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let isTabVisible = document.visibilityState === "visible";

    const dpr = Math.min(window.devicePixelRatio || 1, MOTION_CONFIG.particles.maxDpr);
    const pointer = { x: -9999, y: -9999 };
    let particles: Particle[] = [];
    const beams: LaserBeam[] = BEAM_PALETTE.map((entry, idx) => ({
      angle: -0.45 + idx * 0.28,
      speed: (idx % 2 === 0 ? 1 : -1) * (0.0012 + idx * 0.00035),
      width: 140 + idx * 35,
      color: entry.color,
      alpha: entry.alpha,
      originXFactor: 0.18 + idx * 0.22,
    }));

    const initScene = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isMobile = width < MOTION_CONFIG.particles.mobileBreakpointPx;
      const cap = isMobile ? MOTION_CONFIG.particles.mobileMax : MOTION_CONFIG.particles.desktopMax;
      const count = Math.min(cap, Math.max(14, Math.round((width * height) / 22000)));

      const colors = [
        "rgba(0, 163, 255, 0.72)",
        "rgba(2, 132, 199, 0.68)",
        "rgba(148, 163, 184, 0.55)",
        "rgba(225, 29, 72, 0.55)",
      ];

      particles = Array.from({ length: count }, (_, idx) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        r: 1 + (idx % 3) * 0.55,
        color: colors[idx % colors.length] ?? "rgba(0, 163, 255, 0.7)",
      }));
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const drawFrame = (now = 0) => {
      if (!isTabVisible) {
        rafId = 0;
        return;
      }

      ctx.clearRect(0, 0, width, height);

      const t = now * 0.001;
      const lightMode = isLightRef.current;

      // 1. Slow ambient nebula depth washes (painterly luminance behind beams)
      const orb1X = width * (0.24 + Math.sin(t * 0.18) * 0.08);
      const orb1Y = height * (0.28 + Math.cos(t * 0.14) * 0.07);
      const orb1 = ctx.createRadialGradient(
        orb1X,
        orb1Y,
        0,
        orb1X,
        orb1Y,
        Math.max(width, height) * 0.48,
      );
      orb1.addColorStop(0, lightMode ? "rgba(14, 165, 233, 0.075)" : "rgba(0, 163, 255, 0.085)");
      orb1.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = orb1;
      ctx.fillRect(0, 0, width, height);

      const orb2X = width * (0.76 + Math.cos(t * 0.15) * 0.08);
      const orb2Y = height * (0.68 + Math.sin(t * 0.19) * 0.08);
      const orb2 = ctx.createRadialGradient(
        orb2X,
        orb2Y,
        0,
        orb2X,
        orb2Y,
        Math.max(width, height) * 0.42,
      );
      orb2.addColorStop(0, lightMode ? "rgba(225, 29, 72, 0.045)" : "rgba(225, 29, 72, 0.065)");
      orb2.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = orb2;
      ctx.fillRect(0, 0, width, height);

      // 2. Rhythmic architectural dot-matrix fiducials breathing gently in background
      const step = width < MOTION_CONFIG.particles.mobileBreakpointPx ? 96 : 84;
      ctx.lineWidth = 0.75;
      for (let gx = step * 0.5; gx < width; gx += step) {
        for (let gy = step * 0.5; gy < height; gy += step) {
          const wave = 0.5 + 0.5 * Math.sin(t * 0.9 + gx * 0.008 + gy * 0.008);
          const nearMouse =
            pointer.x > 0 && Math.hypot(gx - pointer.x, gy - pointer.y) < 160 ? 0.11 : 0;
          const baseAlpha = (lightMode ? 0.045 : 0.06) * (0.45 + 0.55 * wave) + nearMouse;
          ctx.fillStyle = `rgba(${lightMode ? "2, 132, 199" : "56, 189, 248"}, ${baseAlpha.toFixed(3)})`;
          ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
        }
      }

      // 3. Soft cursor halo when pointer moves across desktop canvas
      if (pointer.x > 0 && pointer.y > 0) {
        const halo = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 175);
        halo.addColorStop(0, lightMode ? "rgba(14, 165, 233, 0.08)" : "rgba(0, 163, 255, 0.09)");
        halo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = halo;
        ctx.fillRect(pointer.x - 180, pointer.y - 180, 360, 360);
      }

      // Draw subtle sweeping neon laser beams from top edge
      const beamLength = Math.max(width, height) * 1.45;
      for (const beam of beams) {
        beam.angle += beam.speed;
        if (beam.angle > 0.65 || beam.angle < -0.65) {
          beam.speed *= -1;
        }
        const ox = width * beam.originXFactor;
        const oy = -40;
        const dx = Math.sin(beam.angle) * beamLength;
        const dy = Math.cos(beam.angle) * beamLength;

        const grad = ctx.createLinearGradient(ox, oy, ox + dx, oy + dy);
        grad.addColorStop(0, `rgba(${beam.color}, ${beam.alpha})`);
        grad.addColorStop(0.55, `rgba(${beam.color}, ${beam.alpha * 0.45})`);
        grad.addColorStop(1, `rgba(${beam.color}, 0)`);

        ctx.beginPath();
        ctx.moveTo(ox - beam.width * 0.15, oy);
        ctx.lineTo(ox + beam.width * 0.15, oy);
        ctx.lineTo(ox + dx + beam.width, oy + dy);
        ctx.lineTo(ox + dx - beam.width, oy + dy);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // Update and render particles
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0 || p.x > width) p.vx *= -1;
        if (p.y < 0 || p.y > height) p.vy *= -1;

        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0 && distSq < 9000) {
          const dist = Math.sqrt(distSq);
          p.x += (dx / dist) * 1.1;
          p.y += (dy / dist) * 1.1;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();
      }

      // Connect nearby particles with faint sky-tinted lines
      const maxLinkSq = 125 * 125;
      ctx.lineWidth = 0.85;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        if (!a) continue;
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          if (!b) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < maxLinkSq) {
            const alpha = 0.22 * (1 - Math.sqrt(distSq) / 125);
            ctx.beginPath();
            ctx.strokeStyle = `rgba(0, 163, 255, ${alpha.toFixed(3)})`;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    const startLoop = () => {
      if (!rafId && isTabVisible) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    };

    const onLeave = () => {
      pointer.x = -9999;
      pointer.y = -9999;
    };

    const onVisibilityChange = () => {
      isTabVisible = document.visibilityState === "visible";
      if (isTabVisible) startLoop();
      else stopLoop();
    };

    const onPageShow = () => {
      isTabVisible = document.visibilityState === "visible";
      if (isTabVisible) startLoop();
    };

    initScene();
    startLoop();

    window.addEventListener("resize", initScene, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerout", onLeave);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stopLoop();
      window.removeEventListener("resize", initScene);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerout", onLeave);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [hydrated, mode, pathname]);

  // Static gradient fallback for SSR, "none", and "lite" modes
  if (!hydrated || mode !== "full") {
    const baseBg = isLight ? "#f6f9ff" : "#050914";
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 transition-colors duration-300"
        style={{
          background:
            mode === "lite" && hydrated
              ? `radial-gradient(circle at 20% 15%, rgba(0, 163, 255, ${isLight ? "0.1" : "0.14"}), transparent 45%), radial-gradient(circle at 82% 22%, rgba(225, 29, 72, ${isLight ? "0.06" : "0.1"}), transparent 40%), ${baseBg}`
              : `radial-gradient(circle at 50% 0%, rgba(0, 163, 255, ${isLight ? "0.09" : "0.08"}), transparent 50%), ${baseBg}`,
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full transition-colors duration-300"
      style={{
        background: isLight
          ? "radial-gradient(circle at 50% 0%, rgba(14, 165, 233, 0.12), transparent 55%), #f6f9ff"
          : "radial-gradient(circle at 50% 0%, rgba(0, 163, 255, 0.11), transparent 55%), #050914",
      }}
    />
  );
}
