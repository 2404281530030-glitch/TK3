import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type MouseEvent } from "react";
import { motion } from "framer-motion";
import {
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ShieldAlert,
  Sun,
  UserCog,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import { useSiteTheme } from "@/hooks/useSiteTheme";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { performSignOut } from "@/lib/auth-actions";
import { DEFAULT_ASCII_SITE_NAME, DEFAULT_LOGO_PATH } from "@/lib/date-utils";
import { formatEditionLabel } from "@/lib/types/events";
import { cn } from "@/lib/utils";
import { uiMessages } from "@/config/messages";

const links = [
  { to: "/", label: "Home" },
  { to: "/events", label: "Events" },
  { to: "/schedule", label: "Schedule" },
  { to: "/gallery", label: "Gallery" },
  { to: "/contact", label: "Contact" },
] as const;

export function SiteNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmGlobalOpen, setConfirmGlobalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const { data: settings } = useSiteSettings();
  const { theme, toggleTheme } = useSiteTheme();
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const qc = useQueryClient();

  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const rawName =
    typeof meta["full_name"] === "string"
      ? meta["full_name"]
      : typeof meta["name"] === "string"
        ? meta["name"]
        : "";
  const userInitials = (() => {
    const clean = rawName.trim();
    if (clean) {
      const letters = clean
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => Array.from(part)[0] ?? "")
        .join("");
      if (letters) return letters.toUpperCase();
    }
    const emailFirst = Array.from((user?.email ?? "").trim())[0];
    return emailFirst ? emailFirst.toUpperCase() : "TK";
  })();

  const handleHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    setOpen(false);
    if (pathname !== "/") return;
    e.preventDefault();
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
    window.dispatchEvent(new CustomEvent("techkriti:hero-replay"));
    void qc.invalidateQueries({ queryKey: ["public"] });
    void router.invalidate();
  };

  const brandLabel = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const editionTag = settings ? `${settings.eventEdition}.0` : "3.0";
  const logoSrc = settings?.logoUrl || DEFAULT_LOGO_PATH;

  const handleSignOut = async (scope: "local" | "global") => {
    setSigningOut(true);
    setOpen(false);
    setConfirmGlobalOpen(false);
    const { error } = await performSignOut(qc, scope);
    setSigningOut(false);
    if (error) {
      toast.error("Could not sign out completely. Please retry.");
      return;
    }
    if (scope === "global") {
      toast.success("Logged out from all devices.");
    }
    navigate({ to: "/auth", replace: true });
  };

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 30);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <>
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-50 transition-all duration-300",
          scrolled || open ? "glass border-x-0 border-t-0" : "bg-transparent",
        )}
      >
        <nav
          aria-label="Main navigation"
          className="mx-auto flex h-20 max-w-7xl items-center gap-6 px-5"
        >
          <Link
            to="/"
            className="flex items-center gap-2 rounded-full"
            aria-label={`${brandLabel} Home`}
            onClick={handleHomeClick}
          >
            <picture>
              {!settings?.logoUrl && (
                <source type="image/webp" srcSet="/img/techkriti-logo-256.webp" />
              )}
              <img
                src={logoSrc}
                alt={brandLabel}
                width={48}
                height={48}
                className="h-12 w-12 rounded-full object-contain ring-1 ring-primary/40"
              />
            </picture>
            <span className="font-display hidden rounded border border-primary/40 px-1.5 py-0.5 text-xs text-primary sm:inline">
              {editionTag}
            </span>
          </Link>

          <div className="ml-auto hidden items-center gap-5 md:flex">
            {links.map((l) => {
              const isActive = l.to === "/" ? pathname === "/" : pathname.startsWith(l.to);
              return (
                <Link
                  key={l.to}
                  to={l.to}
                  activeOptions={{ exact: l.to === "/" }}
                  onClick={l.to === "/" ? handleHomeClick : undefined}
                  className="relative rounded px-1.5 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground data-[status=active]:font-medium data-[status=active]:text-primary"
                >
                  {l.label}
                  {isActive && (
                    <motion.span
                      layoutId="sitenav-active-underline"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="bg-gradient-brand absolute inset-x-1 bottom-0.5 h-0.5 rounded-full"
                    />
                  )}
                </Link>
              );
            })}

            <div className="flex min-w-[168px] items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                title={theme === "dark" ? "Light mode" : "Dark mode"}
                className="min-h-10 gap-1.5 rounded-full px-3 text-xs"
              >
                {theme === "dark" ? (
                  <>
                    <Sun className="h-4 w-4 text-amber" aria-hidden="true" />
                    <span>Light</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Dark</span>
                  </>
                )}
              </Button>

              {authLoading ? (
                <Skeleton className="h-10 w-[160px] rounded-full" aria-hidden="true" />
              ) : user ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={signingOut}
                      aria-label="Account menu"
                      className="min-h-10 gap-2 rounded-full pl-1.5 pr-3"
                    >
                      <Avatar className="h-7 w-7 border border-primary/40">
                        <AvatarFallback className="bg-primary/15 font-display text-[11px] font-bold text-primary">
                          {userInitials}
                        </AvatarFallback>
                      </Avatar>
                      <span className="max-w-[92px] truncate text-xs font-medium">
                        {rawName.trim().split(/\s+/)[0] || "Account"}
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuItem asChild>
                      <Link to="/dashboard" className="cursor-pointer">
                        <LayoutDashboard className="mr-2 h-4 w-4" />
                        Dashboard
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link to="/profile" className="cursor-pointer">
                        <UserCog className="mr-2 h-4 w-4" />
                        Profile
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => handleSignOut("local")}
                      className="cursor-pointer"
                    >
                      <LogOut className="mr-2 h-4 w-4" />
                      {uiMessages.nav.logout}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setConfirmGlobalOpen(true)}
                      className="cursor-pointer text-destructive focus:text-destructive"
                    >
                      <ShieldAlert className="mr-2 h-4 w-4" />
                      {uiMessages.nav.logoutAllAction}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <>
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="min-h-10 rounded-full px-4"
                  >
                    <Link to="/auth">Login</Link>
                  </Button>
                  <Button asChild variant="hero" size="sm" className="min-h-10 rounded-full px-5">
                    <Link to="/register">Register</Link>
                  </Button>
                </>
              )}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1.5 md:hidden">
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="h-10 w-10 rounded-full"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-primary" aria-hidden="true" />
              )}
            </Button>

            <button
              type="button"
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </nav>

        {open && (
          <div className="flex flex-col gap-1 px-5 pb-6 md:hidden">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                onClick={(e) => {
                  if (l.to === "/") {
                    handleHomeClick(e);
                  } else {
                    setOpen(false);
                  }
                }}
                className="rounded-lg px-3 py-3 text-lg hover:bg-secondary"
              >
                {l.label}
              </Link>
            ))}
            {user ? (
              <>
                <Button asChild variant="hero" className="mt-3 h-12 rounded-full">
                  <Link to="/dashboard" onClick={() => setOpen(false)}>
                    <LayoutDashboard className="h-4 w-4" /> Dashboard
                  </Link>
                </Button>
                <Button asChild variant="outline" className="mt-2 h-12 rounded-full">
                  <Link to="/profile" onClick={() => setOpen(false)}>
                    <UserCog className="h-4 w-4" /> Profile
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={signingOut}
                  className="mt-2 h-12 rounded-full"
                  onClick={() => handleSignOut("local")}
                >
                  <LogOut className="h-4 w-4" /> {uiMessages.nav.logout}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={signingOut}
                  className="mt-1 h-12 rounded-full text-destructive hover:text-destructive"
                  onClick={() => setConfirmGlobalOpen(true)}
                >
                  <ShieldAlert className="h-4 w-4" /> {uiMessages.nav.logoutAllAction}
                </Button>
              </>
            ) : (
              <>
                <Button asChild variant="outline" className="mt-3 h-12 rounded-full">
                  <Link to="/auth" onClick={() => setOpen(false)}>
                    Login
                  </Link>
                </Button>
                <Button asChild variant="hero" className="mt-2 h-12 rounded-full">
                  <Link to="/register" onClick={() => setOpen(false)}>
                    Register now
                  </Link>
                </Button>
              </>
            )}
          </div>
        )}
      </header>

      <AlertDialog open={confirmGlobalOpen} onOpenChange={setConfirmGlobalOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uiMessages.nav.logoutAllTitle}</AlertDialogTitle>
            <AlertDialogDescription>{uiMessages.nav.logoutAllDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{uiMessages.nav.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => handleSignOut("global")}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {uiMessages.nav.logoutAllConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
