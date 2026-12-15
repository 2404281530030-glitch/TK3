import { Megaphone } from "lucide-react";
import { cn } from "@/lib/utils";

export function AnnouncementBanner({
  text,
  embedded = false,
}: {
  text?: string | null;
  embedded?: boolean;
}) {
  const cleaned = text?.trim();
  if (!cleaned) return null;

  return (
    <div
      role="region"
      aria-label="Festival announcement"
      className={cn("relative z-20", embedded ? "w-full" : "mx-auto max-w-7xl px-5 pt-24")}
    >
      <div className="glass flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-foreground">
        <Megaphone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p className="mb-0 font-medium leading-snug">{cleaned}</p>
      </div>
    </div>
  );
}
