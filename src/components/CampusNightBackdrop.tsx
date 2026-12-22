const TWINKLE_STARS = [
  { left: "12%", top: "14%", delay: "0s", size: "2px", color: "bg-[#00C8FF]" },
  { left: "24%", top: "9%", delay: "1.1s", size: "2.5px", color: "bg-white" },
  { left: "38%", top: "16%", delay: "2.2s", size: "2px", color: "bg-[#00C8FF]" },
  { left: "53%", top: "8%", delay: "0.7s", size: "2.5px", color: "bg-amber-200" },
  { left: "67%", top: "15%", delay: "1.8s", size: "2px", color: "bg-white" },
  { left: "79%", top: "11%", delay: "2.9s", size: "2.5px", color: "bg-[#00C8FF]" },
  { left: "88%", top: "19%", delay: "0.4s", size: "2px", color: "bg-white" },
  { left: "17%", top: "27%", delay: "2.5s", size: "2px", color: "bg-amber-200" },
  { left: "83%", top: "28%", delay: "1.4s", size: "2px", color: "bg-[#00C8FF]" },
] as const;

/**
 * Animated twilight campus photography backdrop that merges Kashi Institute of Technology
 * seamlessly into Techkriti 3.0's deep-navy neon surface.
 */
export function CampusNightBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Animated night campus architecture photo */}
      <picture className="block h-full w-full">
        <source
          type="image/webp"
          srcSet="/img/campus-night-bg-800.webp 800w, /img/campus-night-bg.webp 1600w"
          sizes="100vw"
        />
        <img
          src="/img/campus-night-bg.webp"
          alt=""
          className="campus-kenburns h-full w-full object-cover object-[50%_40%] opacity-85 brightness-[0.82] saturate-[1.08]"
        />
      </picture>

      {/* Deep navy edge & corner merge vignette (dissolves edges cleanly into #050B16) */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_82%_74%_at_50%_46%,rgba(5,11,22,0.16)_10%,rgba(5,11,22,0.72)_72%,#050B16_100%)]" />
      <div className="absolute inset-0 bg-gradient-to-b from-[#050B16]/88 via-[#071426]/20 to-[#050B16]/95" />

      {/* Drifting cyan & crimson ambient aurora washes */}
      <div className="campus-aurora absolute -left-24 top-8 h-96 w-96 rounded-full bg-[#00A8FF]/20 blur-[120px]" />
      <div
        className="campus-aurora absolute -right-24 bottom-6 h-96 w-96 rounded-full bg-[#EF477B]/18 blur-[130px]"
        style={{ animationDelay: "-7s" }}
      />

      {/* Subtle cyber grid accent fusing architecture with Techkriti 3.0 HUD theme */}
      <div className="grid-lines grid-lines-animated absolute inset-0 opacity-25" />

      {/* Subtle twinkling twilight stars in upper sky */}
      {TWINKLE_STARS.map((star, idx) => (
        <span
          key={idx}
          className={`campus-twinkle absolute rounded-full ${star.color}`}
          style={{
            left: star.left,
            top: star.top,
            width: star.size,
            height: star.size,
            animationDelay: star.delay,
            boxShadow: "0 0 8px rgba(0, 200, 255, 0.75)",
          }}
        />
      ))}
    </div>
  );
}
