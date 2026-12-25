import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Command, ExternalLink, Moon, RefreshCw, Search, Sun, UserCheck, X } from "lucide-react";
import type { AdminNavItem } from "@/components/admin/AdminShell";
import type { AdminParticipantRecord } from "@/lib/admin-analytics";

interface AdminCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: AdminNavItem[];
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  people: AdminParticipantRecord[];
  onSelectParticipant?: (participant: AdminParticipantRecord) => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  theme: "light" | "dark";
}

export function AdminCommandPalette({
  open,
  onOpenChange,
  navItems,
  activeTab,
  onSelectTab,
  people,
  onSelectParticipant,
  onRefresh,
  onToggleTheme,
  theme,
}: AdminCommandPaletteProps) {
  const prefersReducedMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery("");
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const q = query.trim().toLowerCase();

  const matchedNav = useMemo(() => {
    if (!q) return navItems;
    return navItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.value.toLowerCase().includes(q) ||
        (item.description?.toLowerCase().includes(q) ?? false),
    );
  }, [navItems, q]);

  const matchedPeople = useMemo(() => {
    if (!q || q.length < 2) return [];
    return people
      .filter((p) => {
        const haystack = [p.full_name, p.participant_code, p.email, p.college, p.phone]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      })
      .slice(0, 6);
  }, [people, q]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-16 backdrop-blur-sm sm:pt-24"
          onClick={() => onOpenChange(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Admin Command Palette"
        >
          <motion.div
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to section, search participant (name, ID, email, college)..."
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-lg p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                aria-label="Close command palette"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto p-2">
              {matchedPeople.length > 0 && (
                <div className="mb-2">
                  <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Participants
                  </p>
                  <div className="space-y-0.5">
                    {matchedPeople.map((person) => (
                      <button
                        key={person.user_id}
                        type="button"
                        onClick={() => {
                          if (onSelectParticipant) {
                            onSelectParticipant(person);
                          } else {
                            onSelectTab("users");
                          }
                          onOpenChange(false);
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition hover:bg-muted"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <UserCheck className="h-4 w-4 shrink-0 text-primary" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">
                              {person.full_name || person.email || person.user_id}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {[person.participant_code, person.college, person.email]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                          {person.payment_status}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mb-2">
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Navigation Sections
                </p>
                {matchedNav.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    No matching sections.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {matchedNav.map((item) => {
                      const Icon = item.icon;
                      const isActive = item.value === activeTab;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => {
                            onSelectTab(item.value);
                            onOpenChange(false);
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition ${
                            isActive
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-foreground hover:bg-muted"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Icon className="h-4 w-4 shrink-0" />
                            <div className="min-w-0">
                              <p className="truncate">{item.label}</p>
                              {item.description && (
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {item.description}
                                </p>
                              )}
                            </div>
                          </div>
                          {item.badge && (
                            <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Quick Actions
                </p>
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onRefresh();
                      onOpenChange(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-foreground transition hover:bg-muted"
                  >
                    <RefreshCw className="h-4 w-4 text-primary" />
                    <span>Refresh all console data</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleTheme();
                      onOpenChange(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-foreground transition hover:bg-muted"
                  >
                    {theme === "dark" ? (
                      <Sun className="h-4 w-4 text-amber-400" />
                    ) : (
                      <Moon className="h-4 w-4 text-indigo-500" />
                    )}
                    <span>Switch to {theme === "dark" ? "light" : "dark"} mode</span>
                  </button>
                  <a
                    href="/"
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => onOpenChange(false)}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-foreground transition hover:bg-muted"
                  >
                    <ExternalLink className="h-4 w-4 text-emerald-500" />
                    <span>Open public website in new tab</span>
                  </a>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Command className="h-3 w-3" />
                Quick Jump &amp; Search
              </span>
              <span>ESC to close</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
