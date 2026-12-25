import { motion, useScroll, useSpring } from "framer-motion";

/**
 * Sleek glowing top scroll progress indicator across public pages.
 */
export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px] origin-left bg-gradient-to-r from-primary via-sky-400 to-violet-500 shadow-[0_0_12px_hsl(var(--primary))]"
    />
  );
}
