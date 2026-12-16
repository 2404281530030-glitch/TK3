import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { getEntryQr, getEntryStatus, getMyEventContacts } from "@/lib/entry-qr.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Participant } from "./types";

const LazyQrCodeSvg = lazy(() =>
  import("@/components/dashboard/QrCodeSvg").then((m) => ({ default: m.QrCodeSvg })),
);

interface EntryEventStatus {
  registrationId: string;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  venue: string | null;
  startsAt: string | null;
  entered: boolean;
  enteredAt: string | null;
  idCardIssued: boolean;
}

interface CoordinatorContact {
  eventId: string;
  eventTitle: string;
  coordinatorName: string;
  publicContactPhone: string;
}

function formatCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function EntryPassCard({
  me,
  paid,
  confirmedEventsCount,
  isDevPreview = false,
}: {
  me: Participant;
  paid: boolean;
  confirmedEventsCount: number;
  isDevPreview?: boolean;
}) {
  const fetchQrFn = useServerFn(getEntryQr);
  const fetchStatusFn = useServerFn(getEntryStatus);
  const fetchContactsFn = useServerFn(getMyEventContacts);

  const [qrVisible, setQrVisible] = useState(false);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));
  const [rotation, setRotation] = useState<number>(0);
  const [events, setEvents] = useState<EntryEventStatus[]>([]);
  const [contacts, setContacts] = useState<CoordinatorContact[]>([]);

  const lastRotationRef = useRef<number>(0);
  const eligibleToShow = paid && confirmedEventsCount > 0 && !isDevPreview;

  const refreshStatusAndContacts = useCallback(
    async (reloadQrOnRotationBump: boolean) => {
      if (!paid || isDevPreview) return;
      try {
        const [stRes, ctRes] = await Promise.all([fetchStatusFn(), fetchContactsFn()]);
        if (stRes.ok) {
          setEvents(stRes.events);
          if (reloadQrOnRotationBump && qrVisible && stRes.rotation !== lastRotationRef.current) {
            lastRotationRef.current = stRes.rotation;
            setRotation(stRes.rotation);
            toast.success("Entry confirmed! Your Entry QR has been rotated.");
            const qrRes = await fetchQrFn();
            if (qrRes.ok) {
              setQrPayload(qrRes.payload);
              setExpiresAt(qrRes.expiresAt);
              setNowSec(qrRes.serverTime);
            }
          } else {
            lastRotationRef.current = stRes.rotation;
            setRotation(stRes.rotation);
          }
        }
        if (ctRes.ok) {
          setContacts(ctRes.contacts);
        }
      } catch {
        // Keep current status calmly
      }
    },
    [paid, isDevPreview, fetchStatusFn, fetchContactsFn, qrVisible, fetchQrFn],
  );

  useEffect(() => {
    void refreshStatusAndContacts(false);
  }, [refreshStatusAndContacts]);

  const revealQr = useCallback(async () => {
    if (!eligibleToShow) return;
    setQrLoading(true);
    setQrError(null);
    try {
      const res = await fetchQrFn();
      if (!res.ok) {
        setQrError(res.message);
        return;
      }
      setQrPayload(res.payload);
      setExpiresAt(res.expiresAt);
      setNowSec(res.serverTime);
      setRotation(res.rotation);
      lastRotationRef.current = res.rotation;
      setQrVisible(true);
    } catch {
      setQrError("Could not load Entry QR. Please check your connection and retry.");
    } finally {
      setQrLoading(false);
    }
  }, [eligibleToShow, fetchQrFn]);

  // Countdown + auto-refresh 10s before expiry (only while visible and tab active)
  useEffect(() => {
    if (!qrVisible || !expiresAt || typeof document === "undefined") return;
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const current = Math.floor(Date.now() / 1000);
      setNowSec(current);
      if (expiresAt - current <= 10 && !qrLoading) {
        void revealQr();
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [qrVisible, expiresAt, qrLoading, revealQr]);

  // Poll entry status every 10s while QR is visible and tab is active
  useEffect(() => {
    if (!qrVisible || typeof document === "undefined") return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshStatusAndContacts(true);
      }
    }, 10_000);
    return () => window.clearInterval(poll);
  }, [qrVisible, refreshStatusAndContacts]);

  const secondsLeft = Math.max(0, expiresAt - nowSec);
  const istNowLabel = useMemo(
    () => formatKolkataDateTime(new Date(nowSec * 1000).toISOString()),
    [nowSec],
  );
  const enteredEvents = events.filter((e) => e.entered);

  return (
    <section
      aria-label="Entry Pass and Digital ID Status"
      className="glass rounded-3xl border border-primary/25 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="section-eyebrow mb-1 text-[10px]">Event Gate Pass</p>
          <h2 className="font-display mb-0 flex items-center gap-2 text-lg font-bold text-foreground">
            <QrCode className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>Entry Pass &amp; Digital ID</span>
          </h2>
        </div>
        <Badge variant="outline" className="font-mono text-xs">
          {me.participant_code}
        </Badge>
      </div>

      {/* Show / Hide QR Controls */}
      <div className="mt-4">
        {!qrVisible ? (
          <div className="space-y-2 rounded-2xl border border-border/70 bg-background/45 p-4">
            <p className="mb-0 text-xs text-muted-foreground">
              {!paid
                ? "Complete your registration fee payment to unlock your rotating Entry QR."
                : confirmedEventsCount === 0
                  ? "Join at least one event to generate your Entry QR."
                  : "Your Entry QR stays hidden for privacy. Tap below at the event desk."}
            </p>
            <Button
              type="button"
              variant="hero"
              disabled={!eligibleToShow || qrLoading}
              onClick={() => void revealQr()}
              className="min-h-11 w-full rounded-xl"
            >
              <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {qrLoading ? "Generating rotating QR…" : "Show my entry QR"}
            </Button>
            {qrError && (
              <p role="alert" className="mb-0 text-xs text-destructive">
                {qrError}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3 rounded-2xl border border-primary/35 bg-background/60 p-4 text-center">
            <div className="mx-auto inline-block rounded-2xl bg-white p-3 shadow-sm">
              <Suspense fallback={<div className="h-44 w-44 animate-pulse rounded-lg bg-muted" />}>
                {qrPayload && (
                  <LazyQrCodeSvg value={qrPayload} size={176} label="Rotating Techkriti Entry QR" />
                )}
              </Suspense>
            </div>
            <div className="space-y-1">
              <p className="mb-0 font-mono text-xs font-semibold text-primary">
                Refreshes in {formatCountdown(secondsLeft)} · Key #{rotation}
              </p>
              <p className="mb-0 text-[11px] text-muted-foreground">IST Time: {istNowLabel}</p>
              <p className="mb-0 text-[11px] font-medium text-amber">
                Do not share or post this QR. Valid only for live desk verification.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void revealQr()}
                disabled={qrLoading}
              >
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${qrLoading ? "animate-spin" : ""}`} />
                Refresh now
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setQrVisible(false)}>
                <EyeOff className="mr-1 h-3.5 w-3.5" />
                Hide QR
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Per-event Digital ID Entry Status */}
      {paid && events.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-border/60 pt-4">
          <p className="mb-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Registered Events Entry Status
          </p>
          <div className="space-y-2">
            {events.map((ev) => (
              <div
                key={ev.registrationId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/40 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="mb-0 font-semibold text-foreground">{ev.eventTitle}</p>
                  {ev.entered ? (
                    <p className="mb-0 text-[11px] text-success">
                      You are eligible for {ev.eventTitle} · Entry successful{" "}
                      {ev.enteredAt ? `(${formatKolkataDateTime(ev.enteredAt)})` : ""}
                    </p>
                  ) : (
                    <p className="mb-0 text-[11px] text-muted-foreground">Entry pending at desk</p>
                  )}
                </div>
                {ev.entered ? (
                  <Badge variant="default" className="gap-1 bg-success text-[10px] text-white">
                    <CheckCircle2 className="h-3 w-3" />
                    Entered
                  </Badge>
                ) : (
                  <Badge variant="outline" className="gap-1 text-[10px]">
                    <Clock className="h-3 w-3" />
                    Pending
                  </Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Coordinator Contacts (shown ONLY after entry) */}
      {enteredEvents.length > 0 && contacts.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-border/60 pt-4">
          <p className="mb-0 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary">
            <ShieldCheck className="h-3.5 w-3.5" />
            Coordinator Contacts
          </p>
          <div className="space-y-1.5">
            {contacts.map((c, idx) => (
              <div
                key={`${c.eventId}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/40 px-3 py-2 text-xs"
              >
                <div>
                  <p className="mb-0 font-medium text-foreground">{c.coordinatorName}</p>
                  <p className="mb-0 text-[11px] text-muted-foreground">{c.eventTitle}</p>
                </div>
                <a
                  href={`tel:${c.publicContactPhone}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-primary/35 bg-primary/10 px-2.5 py-1 font-mono text-xs font-medium text-primary hover:bg-primary/20"
                >
                  <Phone className="h-3 w-3" />
                  {c.publicContactPhone}
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
