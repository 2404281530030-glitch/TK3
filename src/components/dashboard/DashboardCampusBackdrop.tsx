import { useSiteTheme } from "@/hooks/useSiteTheme";
import { cn } from "@/lib/utils";

export const DASHBOARD_BG_DARK_SRC = "/img/dashboard-campus-dark.webp";
export const DASHBOARD_BG_LIGHT_SRC = "/img/dashboard-campus-light.webp";

/**
 * Dual-theme fixed ambient campus backdrop tailored for the student dashboard.
 * Smoothly adapts between the midnight neon campus scene (dark mode) and the
 * warm morning sky-cream campus scene (light mode), keeping the building
 * compactly anchored at the bottom-right so cards remain airy and legible.
 */
export function DashboardCampusBackdrop() {
  const { theme } = useSiteTheme();
  const isLight = theme === "light";

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-0 z-0 select-none overflow-hidden transition-colors duration-500 motion-reduce:transition-none",
        isLight
          ? "bg-[linear-gradient(155deg,#c9dce9_0%,#dfeaf2_38%,#f4e6d8_78%,#f7ede2_100%)]"
          : "bg-[radial-gradient(ellipse_at_22%_16%,rgba(12,34,68,0.72)_0%,#050B16_58%,#040812_100%)]",
      )}
    >
      {/* Subtle full-canvas tech circuit grid echoes across upper sky */}
      <div
        className={cn(
          "absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none",
          isLight ? "opacity-45" : "opacity-30",
        )}
        style={{
          backgroundImage: isLight
            ? "linear-gradient(rgba(255,255,255,0.42) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.42) 1px, transparent 1px)"
            : "linear-gradient(rgba(56,189,248,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.14) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
          maskImage:
            "radial-gradient(ellipse 92% 72% at 50% 8%, black 18%, rgba(0,0,0,0.45) 48%, transparent 78%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 92% 72% at 50% 8%, black 18%, rgba(0,0,0,0.45) 48%, transparent 78%)",
        }}
      />

      {/* Crisp matching top-left circuit trace geometry */}
      <svg
        viewBox="0 0 360 220"
        className={cn(
          "absolute left-0 top-14 w-64 transition-opacity duration-500 motion-reduce:transition-none sm:w-80 lg:w-96",
          isLight ? "opacity-55" : "opacity-45",
        )}
        fill="none"
      >
        <path
          d="M 0 38 H 72 L 106 72 H 184 L 210 46"
          stroke={isLight ? "rgba(255,255,255,0.75)" : "rgba(56,189,248,0.45)"}
          strokeWidth="1.2"
        />
        <path
          d="M 0 96 H 52 L 82 126 V 176"
          stroke={isLight ? "rgba(255,255,255,0.65)" : "rgba(56,189,248,0.35)"}
          strokeWidth="1.1"
        />
        <circle
          cx="106"
          cy="72"
          r="2.8"
          fill={isLight ? "rgba(255,255,255,0.9)" : "rgba(56,189,248,0.85)"}
        />
        <circle
          cx="210"
          cy="46"
          r="2.4"
          fill={isLight ? "rgba(255,255,255,0.85)" : "rgba(244,63,148,0.75)"}
        />
        <circle
          cx="82"
          cy="176"
          r="2.4"
          fill={isLight ? "rgba(255,255,255,0.85)" : "rgba(56,189,248,0.75)"}
        />
      </svg>

      {/* Delicate ambient horizon glow on left side matching dark & dawn palettes */}
      <div
        className={cn(
          "absolute -bottom-24 -left-24 h-96 w-96 rounded-full blur-3xl transition-opacity duration-500 motion-reduce:transition-none",
          isLight ? "bg-[#f8d7b8]/55" : "bg-[#00A8FF]/10",
        )}
      />

      {/* Controlled-proportion campus wing anchored compactly at bottom-right */}
      <div
        className="absolute bottom-0 right-0 aspect-video w-[86vw] max-w-[780px] sm:w-[66vw] lg:w-[min(54vw,800px)]"
        style={{
          maskImage:
            "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.5) 18%, black 42%, black 100%), linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.55) 18%, black 40%, black 100%)",
          WebkitMaskImage:
            "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.5) 18%, black 42%, black 100%), linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.55) 18%, black 40%, black 100%)",
          maskComposite: "intersect",
          WebkitMaskComposite: "source-in",
        }}
      >
        <img
          src={DASHBOARD_BG_DARK_SRC}
          alt=""
          loading="eager"
          decoding="async"
          className={cn(
            "absolute inset-0 h-full w-full object-contain object-right-bottom transition-opacity duration-500 motion-reduce:transition-none",
            isLight ? "opacity-0" : "opacity-85",
          )}
        />
        <img
          src={DASHBOARD_BG_LIGHT_SRC}
          alt=""
          loading="eager"
          decoding="async"
          className={cn(
            "absolute inset-0 h-full w-full object-contain object-right-bottom transition-opacity duration-500 motion-reduce:transition-none",
            isLight ? "opacity-90" : "opacity-0",
          )}
        />
      </div>
    </div>
  );
}
