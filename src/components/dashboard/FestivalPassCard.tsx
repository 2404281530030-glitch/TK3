import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Download, Lock, Printer, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_LOGO_PATH, DEFAULT_SITE_NAME, formatKolkataDateTime } from "@/lib/date-utils";
import { getMyPassToken } from "@/lib/pass.functions";
import { downloadQrPng } from "@/lib/qr-code";
import { QrCodeSvg } from "./QrCodeSvg";
import type { Participant } from "./types";

export function FestivalPassCard({
  me,
  paid,
  festivalTitle = DEFAULT_SITE_NAME,
  logoUrl,
  isDevPreview = false,
  demoPassToken = null,
}: {
  me: Participant;
  paid: boolean;
  festivalTitle?: string;
  logoUrl?: string | null;
  isDevPreview?: boolean;
  demoPassToken?: string | null;
}) {
  const fetchPassToken = useServerFn(getMyPassToken);
  const [savingPng, setSavingPng] = useState(false);

  const previewMode = Boolean(import.meta.env.DEV && isDevPreview);

  const passTokenQuery = useQuery({
    queryKey: ["student", me.user_id, "pass-token"],
    queryFn: () => fetchPassToken(),
    enabled: paid && !previewMode,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const activeQrValue = previewMode
    ? paid
      ? demoPassToken
      : null
    : paid
      ? (passTokenQuery.data?.token ?? null)
      : null;

  const academicText = [me.course === "Other" ? me.course_other : me.course, me.branch, me.year]
    .filter(Boolean)
    .join(" · ");

  const handleSavePass = async () => {
    if (!activeQrValue || savingPng) return;
    setSavingPng(true);
    try {
      const prefix = previewMode ? "DEMO-" : "";
      await downloadQrPng(activeQrValue, `${prefix}${me.participant_code}-festival-pass`);
      toast.success(previewMode ? "Demo pass QR saved as PNG" : "Festival pass QR saved as PNG");
    } catch {
      toast.error("Could not export pass QR image. Please retry.");
    } finally {
      setSavingPng(false);
    }
  };

  const handlePrintPass = () => {
    if (typeof window === "undefined" || typeof document === "undefined" || !activeQrValue) return;
    document.body.setAttribute("data-print-target", "pass");
    const cleanup = () => {
      document.body.removeAttribute("data-print-target");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    try {
      window.print();
    } finally {
      window.setTimeout(cleanup, 1500);
    }
  };

  return (
    <section
      id="festival-pass-card"
      aria-label="Festival Pass"
      className="glass glow-sky relative overflow-hidden rounded-3xl border border-primary/35 p-6 transition-all duration-300 motion-reduce:transition-none"
    >
      <div
        aria-hidden="true"
        className="bg-gradient-brand no-print pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full opacity-25 blur-2xl"
      />

      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <img
            src={logoUrl || DEFAULT_LOGO_PATH}
            alt={festivalTitle}
            width={36}
            height={36}
            className="h-9 w-9 rounded-full object-contain ring-1 ring-primary/40"
          />
          <div>
            <p className="section-eyebrow mb-0 text-[10px]">Festival Pass</p>
            <p className="font-display mb-0 text-sm font-bold text-foreground">{festivalTitle}</p>
          </div>
        </div>
        <Badge
          variant={paid ? "default" : "outline"}
          className={
            paid
              ? "border-success/40 bg-success/15 text-success"
              : "border-amber/40 bg-amber/10 text-amber"
          }
        >
          {paid ? "Active · Paid" : "Locked · Unpaid"}
        </Badge>
      </div>

      <div className="relative mt-6">
        <p className="mb-0 text-[11px] uppercase tracking-widest text-muted-foreground">
          Participant Code
        </p>
        <p className="font-display text-gradient mb-0 mt-1 text-3xl font-black tracking-wide">
          {me.participant_code}
        </p>
      </div>

      <div className="relative mt-5 space-y-1 border-t border-border/70 pt-4 text-sm">
        <p className="mb-0 font-semibold text-foreground">{me.full_name || "Name not set"}</p>
        <p className="mb-0 text-xs text-muted-foreground">{me.college || "College not added"}</p>
        {academicText && <p className="mb-0 text-xs text-muted-foreground">{academicText}</p>}
      </div>

      <div className="relative mt-5 rounded-2xl border border-dashed border-primary/35 bg-background/60 p-4 text-center">
        {!paid ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-secondary/40 text-muted-foreground">
              <QrCode className="h-5 w-5 opacity-45" aria-hidden="true" />
              <Lock className="-ml-2 mt-3 h-3.5 w-3.5 text-amber" aria-hidden="true" />
            </div>
            <p className="mb-0 text-xs font-semibold text-foreground">
              Your pass unlocks after payment
            </p>
            <p className="mb-0 text-[11px] text-muted-foreground">
              Complete your profile and festival pass fee to activate check-in.
            </p>
          </div>
        ) : !previewMode && passTokenQuery.isLoading ? (
          <div className="flex flex-col items-center gap-3 py-3" aria-busy="true">
            <Skeleton className="h-40 w-40 rounded-2xl" />
            <p className="mb-0 text-xs text-muted-foreground">Generating verified gate QR pass…</p>
          </div>
        ) : !previewMode && (passTokenQuery.isError || !activeQrValue) ? (
          <div role="alert" className="flex flex-col items-center gap-2.5 py-2">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-destructive/40 bg-destructive/10 text-destructive">
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mb-0 text-xs font-semibold text-foreground">
              Could not load verified gate QR
            </p>
            <p className="mb-0 text-[11px] text-muted-foreground">
              {passTokenQuery.error instanceof Error
                ? passTokenQuery.error.message
                : "Retry to fetch your signed festival check-in token."}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={passTokenQuery.isFetching}
              onClick={() => void passTokenQuery.refetch()}
              className="no-print mt-1 min-h-11 rounded-xl"
            >
              <RefreshCw
                className={`h-4 w-4 ${passTokenQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{passTokenQuery.isFetching ? "Retrying…" : "Retry QR"}</span>
            </Button>
          </div>
        ) : activeQrValue ? (
          <div className="flex flex-col items-center gap-3 py-1">
            {previewMode && (
              <Badge
                variant="outline"
                className="border-amber/60 bg-amber/15 text-[10px] font-semibold uppercase tracking-wider text-amber"
              >
                DEMO QR · Invalid for gate entry
              </Badge>
            )}

            <QrCodeSvg
              value={activeQrValue}
              size={168}
              label={
                previewMode
                  ? `Demo festival pass QR for ${me.participant_code}, invalid for gate entry`
                  : `Verified festival pass QR for ${me.participant_code}`
              }
            />

            <div className="space-y-0.5">
              <p className="mb-0 flex items-center justify-center gap-1.5 text-xs font-semibold text-foreground">
                <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                <span>{previewMode ? "Demo Pass Preview" : "Verified Gate E-Pass"}</span>
              </p>
              <p className="mb-0 text-[11px] text-muted-foreground">
                {previewMode
                  ? "Sample QR only — real gate tokens are signed server-side after payment."
                  : passTokenQuery.data?.expiresAt
                    ? `Valid until ${formatKolkataDateTime(passTokenQuery.data.expiresAt)}`
                    : "Present this QR at the campus check-in desk."}
              </p>
            </div>

            <div className="no-print flex w-full flex-wrap justify-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handlePrintPass}
                className="min-h-11 min-w-[120px] flex-1 rounded-xl"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print Pass</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="hero"
                disabled={savingPng}
                onClick={() => void handleSavePass()}
                className="min-h-11 min-w-[120px] flex-1 rounded-xl"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{savingPng ? "Saving…" : "Save Pass"}</span>
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
