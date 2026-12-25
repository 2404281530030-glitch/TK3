import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  Clock,
  ExternalLink,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
} from "lucide-react";
import type { AdminTheme } from "@/lib/admin-theme";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface AdminNavItem {
  value: string;
  label: string;
  description: string;
  group: "workspace" | "cms";
  icon: ComponentType<{ className?: string }>;
  badge?: string | number;
}

export function AdminShell({
  navItems,
  activeTab,
  onTabChange,
  email,
  theme,
  onToggleTheme,
  busy,
  onRefresh,
  onSignOut,
  roleLabel = "Organiser",
  enterAnimated = false,
  onOpenCommandPalette,
  children,
}: {
  navItems: readonly AdminNavItem[];
  activeTab: string;
  onTabChange: (tab: string) => void;
  email: string;
  theme: AdminTheme;
  onToggleTheme: () => void;
  busy: boolean;
  onRefresh: () => void;
  onSignOut: () => Promise<void> | void;
  roleLabel?: string;
  enterAnimated?: boolean;
  onOpenCommandPalette?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [istTime, setIstTime] = useState(() =>
    new Date().toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setIstTime(
        new Date().toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const toggleNavigation = () => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) {
      setSidebarOpen((open) => !open);
      return;
    }
    setMobileOpen((open) => !open);
  };

  const activeItem = navItems.find((item) => item.value === activeTab) ?? navItems[0];
  const workspaceItems = navItems.filter((item) => item.group === "workspace");
  const cmsItems = navItems.filter((item) => item.group === "cms");

  const renderNavLinks = (closeOnSelect: boolean) => (
    <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
      <div>
        <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Operations
        </p>
        <nav aria-label="Operations navigation" className="space-y-1">
          {workspaceItems.map((item) => {
            const active = item.value === activeTab;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  onTabChange(item.value);
                  if (closeOnSelect) setMobileOpen(false);
                }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors",
                  active
                    ? "text-primary-foreground"
                    : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId={closeOnSelect ? "tk-admin-nav-mobile" : "tk-admin-nav-desktop"}
                    transition={{ type: "spring", stiffness: 320, damping: 28 }}
                    className="absolute inset-0 -z-10 rounded-xl bg-gradient-to-r from-primary via-sky-500 to-primary shadow-md shadow-primary/25"
                  />
                )}
                <span className="flex items-center gap-2.5 truncate">
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div>
        <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          CMS &amp; Governance
        </p>
        <nav aria-label="CMS and governance navigation" className="space-y-1">
          {cmsItems.map((item) => {
            const active = item.value === activeTab;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  onTabChange(item.value);
                  if (closeOnSelect) setMobileOpen(false);
                }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors",
                  active
                    ? "text-primary-foreground"
                    : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId={closeOnSelect ? "tk-admin-nav-mobile" : "tk-admin-nav-desktop"}
                    transition={{ type: "spring", stiffness: 320, damping: 28 }}
                    className="absolute inset-0 -z-10 rounded-xl bg-gradient-to-r from-primary via-sky-500 to-primary shadow-md shadow-primary/25"
                  />
                )}
                <span className="flex items-center gap-2.5 truncate">
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );

  const sidebarFooter = (
    <div className="border-t border-sidebar-border p-3.5">
      <div className="rounded-xl border border-sidebar-border bg-background/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <Badge
            variant="outline"
            className="border-primary/35 bg-primary/10 text-[10px] text-primary"
          >
            <ShieldCheck className="mr-1 h-3 w-3" />
            {roleLabel}
          </Badge>
          <Link
            to="/"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            Public site
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
        <p className="mb-0 mt-2 truncate text-xs font-medium text-foreground" title={email}>
          {email}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        onClick={() => setSignOutConfirmOpen(true)}
        className="mt-2.5 h-10 w-full justify-start gap-2 rounded-xl text-muted-foreground hover:text-destructive"
      >
        <LogOut className="h-4 w-4" />
        Sign out
      </Button>
    </div>
  );

  return (
    <div
      className={cn(
        "min-h-screen bg-background text-foreground transition-colors duration-200",
        sidebarOpen
          ? "md:grid md:grid-cols-[260px_minmax(0,1fr)]"
          : "md:grid md:grid-cols-[minmax(0,1fr)]",
        enterAnimated && "admin-console-reveal",
      )}
    >
      {/* Desktop Sticky Sidebar (collapsible via 3-line menu toggle) */}
      <aside
        className={cn(
          "hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
          sidebarOpen && "md:sticky md:top-0 md:flex md:h-screen md:flex-col",
        )}
      >
        <div className="flex items-center gap-3 border-b border-sidebar-border px-5 py-4">
          <img
            src="/img/techkriti-logo-256.webp"
            alt="Techकृति 3.0"
            width={36}
            height={36}
            className="h-9 w-9 rounded-full object-contain ring-1 ring-primary/35"
          />
          <div className="min-w-0">
            <p className="font-display mb-0 truncate text-base font-bold tracking-tight text-foreground">
              Techकृति 3.0
            </p>
            <p className="mb-0 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Control Room
            </p>
          </div>
        </div>
        {renderNavLinks(false)}
        {sidebarFooter}
      </aside>

      {/* Mobile Navigation Drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="flex w-[280px] flex-col bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetHeader className="border-b border-sidebar-border px-5 py-4 text-left">
            <div className="flex items-center gap-3">
              <img
                src="/img/techkriti-logo-256.webp"
                alt="Techकृति 3.0"
                width={32}
                height={32}
                className="h-8 w-8 rounded-full object-contain ring-1 ring-primary/35"
              />
              <div>
                <SheetTitle className="font-display text-base">Techकृति 3.0</SheetTitle>
                <SheetDescription className="text-[11px] uppercase tracking-wider">
                  Organiser Control Room
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>
          {renderNavLinks(true)}
          {sidebarFooter}
        </SheetContent>
      </Sheet>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 md:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Toggle navigation menu"
                aria-expanded={sidebarOpen || mobileOpen}
                onClick={toggleNavigation}
                className="h-10 w-10 shrink-0 rounded-xl"
              >
                <Menu className="h-4 w-4" />
              </Button>
              <div className="min-w-0">
                <h1 className="font-display mb-0 truncate text-xl font-bold tracking-tight md:text-2xl">
                  {activeItem?.label ?? "Overview"}
                </h1>
                {activeItem?.description && (
                  <p className="mb-0 hidden truncate text-xs text-muted-foreground sm:block">
                    {activeItem.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div
                className="hidden items-center gap-1.5 rounded-xl border border-border bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium tabular-nums text-muted-foreground lg:inline-flex"
                title="Indian Standard Time (Asia/Kolkata)"
              >
                <Clock className="h-3.5 w-3.5 text-primary" />
                <span>{istTime} IST</span>
              </div>

              {onOpenCommandPalette && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenCommandPalette}
                  aria-label="Open quick jump and search (Ctrl+K)"
                  className="h-9 gap-2 rounded-xl px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Quick Jump</span>
                  <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground md:inline-block">
                    ⌘K
                  </kbd>
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onToggleTheme}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                className="h-9 gap-1.5 rounded-xl px-3 text-xs font-medium"
              >
                {theme === "dark" ? (
                  <>
                    <Sun className="h-3.5 w-3.5 text-amber" />
                    <span>Light</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5 text-primary" />
                    <span>Dark</span>
                  </>
                )}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={busy}
                className="h-9 gap-1.5 rounded-xl px-3 text-xs font-medium"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} />
                <span>{busy ? "Syncing…" : "Refresh"}</span>
              </Button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-8">{children}</main>
      </div>

      {/* Sign out confirmation dialog */}
      <AlertDialog open={signOutConfirmOpen} onOpenChange={setSignOutConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of Admin Control Room?</AlertDialogTitle>
            <AlertDialogDescription>
              Your isolated organiser session ({email}) will end immediately. Participant sessions
              are unaffected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setSignOutConfirmOpen(false);
                void onSignOut();
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
