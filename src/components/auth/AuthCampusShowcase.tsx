import { cn } from "@/lib/utils";

export const AUTH_HD_BG_SRC = "/img/auth-campus-hd.webp";
export const AUTH_HD_BG_960_SRC = "/img/auth-campus-hd-960.webp";

const NIGHT_STARS = [
  { left: "9%", top: "12%", delay: "0s", size: "2px", tone: "bg-sky-200" },
  { left: "18%", top: "8%", delay: "1.2s", size: "2.5px", tone: "bg-white" },
  { left: "27%", top: "15%", delay: "2.4s", size: "2px", tone: "bg-[#00C8FF]" },
  { left: "36%", top: "7%", delay: "0.8s", size: "2.5px", tone: "bg-white" },
  { left: "44%", top: "13%", delay: "1.9s", size: "2px", tone: "bg-amber-200" },
  { left: "58%", top: "9%", delay: "2.9s", size: "2.5px", tone: "bg-[#00C8FF]" },
  { left: "66%", top: "14%", delay: "0.5s", size: "2px", tone: "bg-white" },
  { left: "76%", top: "10%", delay: "1.6s", size: "2.5px", tone: "bg-sky-200" },
  { left: "84%", top: "17%", delay: "2.2s", size: "2px", tone: "bg-white" },
  { left: "92%", top: "11%", delay: "1.1s", size: "2px", tone: "bg-amber-200" },
  { left: "13%", top: "22%", delay: "2.7s", size: "2px", tone: "bg-[#00C8FF]" },
  { left: "89%", top: "23%", delay: "0.3s", size: "2px", tone: "bg-sky-200" },
] as const;

const COURTYARD_MOTES = [
  { left: "16%", bottom: "18%", delay: "0s", size: "4px", tone: "bg-amber-300/80" },
  { left: "29%", bottom: "14%", delay: "1.8s", size: "3px", tone: "bg-[#00C8FF]/80" },
  { left: "41%", bottom: "21%", delay: "3.2s", size: "4px", tone: "bg-amber-200/80" },
  { left: "62%", bottom: "16%", delay: "0.9s", size: "3px", tone: "bg-[#00C8FF]/75" },
  { left: "78%", bottom: "22%", delay: "2.5s", size: "4px", tone: "bg-amber-300/80" },
  { left: "87%", bottom: "15%", delay: "4.1s", size: "3px", tone: "bg-[#EF477B]/75" },
] as const;

/**
 * Full-screen 1080p HD twilight Kashi Institute of Technology campus backdrop
 * with GPU-composited Ken Burns drift, twinkling stars, floating courtyard motes,
 * aurora ambience, and a clean cinematic light sweep.
 */
export function AuthCampusShowcase({ animated = true }: { animated?: boolean }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Razor-sharp 1080p WebP campus photography kept bright & crystal clear */}
      <picture className="block h-full w-full">
        <source
          type="image/webp"
          srcSet={`${AUTH_HD_BG_960_SRC} 960w, ${AUTH_HD_BG_SRC} 1920w`}
          sizes="100vw"
        />
        <img
          src={AUTH_HD_BG_SRC}
          alt=""
          loading="eager"
          decoding="async"
          className={cn(
            "h-full w-full object-cover object-[50%_46%] brightness-[1.03] contrast-[1.03] saturate-[1.05]",
            animated && "campus-kenburns",
          )}
        />
      </picture>

      {/* Gentle edge-only sky & floor dissolves so navbar/footer stay crisp without dimming the building */}
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-background/65 via-background/20 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#050B16]/85 via-[#050B16]/30 to-transparent" />

      {/* Subtle drifting neon aurora glow along outer sky corners */}
      {animated && (
        <>
          <div className="campus-aurora absolute -left-24 top-12 h-80 w-80 rounded-full bg-[#00A8FF]/14 blur-[110px]" />
          <div
            className="campus-aurora absolute -right-24 top-16 h-80 w-80 rounded-full bg-[#EF477B]/12 blur-[120px]"
            style={{ animationDelay: "-6s" }}
          />
          <div className="cinematic-sweep absolute inset-0 opacity-75" />
        </>
      )}

      {/* Twinkling sky stars above the illuminated roofline */}
      {NIGHT_STARS.map((star, idx) => (
        <span
          key={idx}
          className={cn("absolute rounded-full", star.tone, animated && "campus-twinkle")}
          style={{
            left: star.left,
            top: star.top,
            width: star.size,
            height: star.size,
            animationDelay: star.delay,
            boxShadow: "0 0 8px rgba(125, 211, 252, 0.8)",
          }}
        />
      ))}

      {/* Warm twilight courtyard firefly motes */}
      {animated &&
        COURTYARD_MOTES.map((mote, idx) => (
          <span
            key={idx}
            className={cn("auth-mote-float absolute rounded-full blur-[0.5px]", mote.tone)}
            style={{
              left: mote.left,
              bottom: mote.bottom,
              width: mote.size,
              height: mote.size,
              animationDelay: mote.delay,
              boxShadow: "0 0 12px rgba(251, 191, 36, 0.65)",
            }}
          />
        ))}
    </div>
  );
}
