import { Link } from "@tanstack/react-router";
import { ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DashboardNextStep } from "./dashboard-state";

const TONE_CLASSES: Record<DashboardNextStep["tone"], string> = {
  amber: "border-amber/45 bg-amber/10",
  sky: "border-primary/45 bg-primary/10 glow-sky",
  success: "border-success/40 bg-success/10",
  muted: "border-border bg-secondary/40",
};

export function NextStepBanner({ step }: { step: DashboardNextStep }) {
  return (
    <section
      aria-label="Your next step"
      className={`glass rounded-2xl border p-5 transition-all duration-300 motion-reduce:transition-none sm:p-6 ${TONE_CLASSES[step.tone]}`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="section-eyebrow mb-1 inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            <span>Your next step · {step.badge}</span>
          </p>
          <h2 className="font-display mb-0 text-lg font-bold text-foreground sm:text-xl">
            {step.title}
          </h2>
          <p className="mb-0 mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {step.description}
          </p>
        </div>

        {step.ctaType === "link" && step.ctaTarget && (
          <Button asChild variant="hero" className="min-h-11 shrink-0 rounded-xl px-5">
            <Link to={step.ctaTarget as never}>
              <span>{step.ctaLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        )}

        {step.ctaType === "anchor" && step.ctaTarget && (
          <Button asChild variant="hero" className="min-h-11 shrink-0 rounded-xl px-5">
            <a href={step.ctaTarget}>
              <span>{step.ctaLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}
