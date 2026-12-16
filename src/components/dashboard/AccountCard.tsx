import { useState } from "react";
import {
  ArrowUpRight,
  Award,
  Bell,
  HelpCircle,
  Laptop,
  LogOut,
  Receipt,
  ShieldAlert,
} from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { uiMessages } from "@/config/messages";

const COMING_SOON_ITEMS = [
  { label: "Event Announcements", icon: Bell },
  { label: "Participation Certificates", icon: Award },
  { label: "Helpdesk & Queries", icon: HelpCircle },
] as const;

export function AccountCard({
  email,
  paid = false,
  onOpenReceipt,
  onSignOutLocal,
  onSignOutGlobal,
  busy = false,
}: {
  email: string;
  paid?: boolean;
  onOpenReceipt?: (() => void) | undefined;
  onSignOutLocal: () => Promise<void> | void;
  onSignOutGlobal: () => Promise<void> | void;
  busy?: boolean;
}) {
  const [confirmGlobalOpen, setConfirmGlobalOpen] = useState(false);

  return (
    <>
      <div className="space-y-6">
        <section
          aria-label="Account and active sessions"
          className="glass rounded-3xl border border-border/80 p-6"
        >
          <p className="section-eyebrow mb-1 text-[10px]">Account Security</p>
          <h2 className="font-display mb-0 text-lg font-bold text-foreground">
            Sessions &amp; Sign Out
          </h2>
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border/60 bg-background/40 p-3 text-xs text-muted-foreground">
            <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="mb-0 leading-relaxed">
              Signed in via Google (<span className="font-medium text-foreground">{email}</span>).
              Sessions stay active across your browsers until you log out.
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2.5">
            {paid && onOpenReceipt ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={onOpenReceipt}
                className="min-h-11 w-full justify-between rounded-xl"
              >
                <span className="flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>View Fee Receipt</span>
                </span>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                asChild
                variant="outline"
                className="min-h-11 w-full justify-between rounded-xl"
              >
                <a href="#payment-card">
                  <span className="flex items-center gap-2">
                    <Receipt className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span>{paid ? "Fee Receipt" : "Fee Receipt (after payment)"}</span>
                  </span>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </a>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void onSignOutLocal()}
              className="min-h-11 w-full justify-start rounded-xl"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{uiMessages.nav.logout}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmGlobalOpen(true)}
              className="min-h-11 w-full justify-start rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>{uiMessages.nav.logoutAllAction}</span>
            </Button>
          </div>
        </section>

        <section
          aria-label="Upcoming student portal features"
          className="glass rounded-3xl border border-border/70 p-6"
        >
          <p className="section-eyebrow mb-1 text-[10px]">Portal Roadmap</p>
          <h2 className="font-display mb-0 text-base font-bold text-foreground">
            More Features Coming Soon
          </h2>
          <ul className="mt-4 space-y-2.5">
            {COMING_SOON_ITEMS.map((item) => (
              <li
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/50 bg-background/30 px-3 py-2.5 text-xs text-muted-foreground"
              >
                <span className="flex items-center gap-2">
                  <item.icon className="h-3.5 w-3.5 shrink-0 text-primary/70" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                  Coming soon
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <AlertDialog open={confirmGlobalOpen} onOpenChange={setConfirmGlobalOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uiMessages.nav.logoutAllTitle}</AlertDialogTitle>
            <AlertDialogDescription>{uiMessages.nav.logoutAllDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{uiMessages.nav.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmGlobalOpen(false);
                void onSignOutGlobal();
              }}
              className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {uiMessages.nav.logoutAllConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
