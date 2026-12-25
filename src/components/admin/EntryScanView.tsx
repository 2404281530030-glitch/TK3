import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  CloudOff,
  Download,
  QrCode,
  RefreshCw,
  UploadCloud,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  confirmEntry,
  downloadOfflineRoster,
  previewEntry,
  syncOfflineEntries,
} from "@/lib/entry-qr.functions";
import { issuePhysicalIdAdmin } from "@/lib/master-modules.functions";
import {
  loadEncryptedOfflineQueue,
  loadEncryptedOfflineRoster,
  lookupOfflineParticipant,
  type OfflineRosterPayload,
  type OfflineSyncResultItem,
  type QueuedOfflineEntry,
  reconcileSyncedQueue,
  saveEncryptedOfflineQueue,
  saveEncryptedOfflineRoster,
} from "@/lib/offline-scan-desk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface MatchingEvent {
  registrationId: string;
  eventId: string;
  eventTitle: string;
  status: "can_enter" | "already_entered" | "queued_offline";
  enteredAt: string | null;
}

interface PreviewData {
  token: string;
  mode: "online" | "offline";
  participant: {
    fullName: string;
    participantCode: string;
    college: string;
    branch: string;
    year: string;
    avatarUrl: string | null;
  };
  matchingEvents: MatchingEvent[];
}

function getOrCreateScannerDeviceId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const key = "tk3_scanner_device_id";
    let id = window.localStorage.getItem(key);
    if (!id) {
      id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().slice(0, 16)
          : Math.random().toString(36).slice(2, 18);
      window.localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

function playFeedback(success: boolean) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(success ? [60, 40, 60] : [180]);
    }
  } catch {
    // Ignore vibration errors on unsupported devices
  }
}

export function EntryScanView() {
  const previewFn = useServerFn(previewEntry);
  const confirmFn = useServerFn(confirmEntry);
  const downloadRosterFn = useServerFn(downloadOfflineRoster);
  const syncQueueFn = useServerFn(syncOfflineEntries);
  const issueIdFn = useServerFn(issuePhysicalIdAdmin);
  const [issuingId, setIssuingId] = useState(false);

  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [staffUserId, setStaffUserId] = useState<string | null>(null);
  const [offlineRoster, setOfflineRoster] = useState<OfflineRosterPayload | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineEntry[]>([]);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [syncReport, setSyncReport] = useState<{
    entered: OfflineSyncResultItem[];
    conflicts: OfflineSyncResultItem[];
    rejected: OfflineSyncResultItem[];
  } | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [selectedRegs, setSelectedRegs] = useState<string[]>([]);
  const [idCardIssued, setIdCardIssued] = useState(true);
  const [confirmResults, setConfirmResults] = useState<Array<{
    eventTitle?: string;
    outcome:
      | "entered"
      | "already_entered"
      | "not_registered"
      | "not_allowed"
      | "rejected"
      | "queued_offline";
    enteredAt?: string;
    reason?: string;
  }> | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastDecodedRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const hydrateOfflineState = async () => {
      try {
        const { data } = await adminClient.auth.getSession();
        const uid = data.session?.user?.id ?? null;
        if (!active || !uid) return;
        setStaffUserId(uid);
        const [cachedRoster, cachedQueue] = await Promise.all([
          loadEncryptedOfflineRoster(uid),
          loadEncryptedOfflineQueue(uid),
        ]);
        if (!active) return;
        setOfflineRoster(cachedRoster);
        setOfflineQueue(cachedQueue);
      } catch {
        // Ignore offline hydration errors cleanly
      }
    };
    void hydrateOfflineState();
    return () => {
      active = false;
    };
  }, []);

  const handlePrepareOfflineRoster = useCallback(async () => {
    if (!online || offlineBusy) return;
    setOfflineBusy(true);
    try {
      const res = await downloadRosterFn();
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      const saved = await saveEncryptedOfflineRoster(
        res.staffUserId,
        {
          generatedAt: res.generatedAt,
          events: res.events,
          participants: res.participants,
        },
        res.ttlSeconds * 1000,
      );
      setStaffUserId(res.staffUserId);
      setOfflineRoster(saved);
      toast.success(
        `Offline roster encrypted & cached (${res.participants.length} participants across ${res.events.length} events).`,
      );
    } catch {
      toast.error("Could not download offline roster.");
    } finally {
      setOfflineBusy(false);
    }
  }, [downloadRosterFn, offlineBusy, online]);

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!online || !staffUserId || offlineQueue.length === 0 || offlineBusy) return;
    setOfflineBusy(true);
    try {
      let currentQueue = [...offlineQueue];
      const allResults: OfflineSyncResultItem[] = [];
      for (let i = 0; i < currentQueue.length; i += 100) {
        const batch = currentQueue.slice(i, i + 100);
        const res = await syncQueueFn({
          data: {
            entries: batch.map((b) => ({
              clientEntryId: b.clientEntryId,
              registrationId: b.registrationId,
              idCardIssued: b.idCardIssued,
            })),
          },
        });
        if (!res.ok) {
          toast.error(res.message);
          return;
        }
        allResults.push(...res.results);
      }

      const reconciled = reconcileSyncedQueue(currentQueue, allResults);
      currentQueue = reconciled.remainingQueue;
      await saveEncryptedOfflineQueue(staffUserId, currentQueue);
      setOfflineQueue(currentQueue);
      setSyncReport({
        entered: reconciled.enteredItems,
        conflicts: reconciled.conflictItems,
        rejected: reconciled.rejectedItems,
      });

      if (reconciled.conflictItems.length > 0 || reconciled.rejectedItems.length > 0) {
        toast.warning(
          `Synced ${reconciled.enteredItems.length} check-in(s), ${reconciled.conflictItems.length} already-entered conflict(s), ${reconciled.rejectedItems.length} skipped.`,
        );
      } else {
        toast.success(`Synced ${reconciled.enteredItems.length} offline check-in(s).`);
      }
    } catch {
      toast.error("Offline sync failed. Queue remains safely saved on device.");
    } finally {
      setOfflineBusy(false);
    }
  }, [offlineBusy, offlineQueue, online, staffUserId, syncQueueFn]);

  useEffect(() => {
    if (online && staffUserId && offlineQueue.length > 0 && !offlineBusy) {
      void handleSyncOfflineQueue();
    }
  }, [online, staffUserId, offlineQueue.length, offlineBusy, handleSyncOfflineQueue]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const tryOfflineLookup = useCallback(
    (cleanInput: string, fallbackNote?: string): boolean => {
      if (!offlineRoster) return false;
      const match = lookupOfflineParticipant(offlineRoster, cleanInput, offlineQueue);
      if (!match) {
        playFeedback(false);
        setPreview(null);
        setScanError(
          fallbackNote
            ? `${fallbackNote} Participant not found in cached offline roster.`
            : "Participant not found in cached offline roster for your assigned events.",
        );
        return true;
      }
      playFeedback(true);
      const eventsMapped: MatchingEvent[] = match.participant.events.map((ev) => ({
        registrationId: ev.registrationId,
        eventId: ev.eventId,
        eventTitle: ev.eventTitle,
        status: ev.queuedOffline ? "queued_offline" : ev.entered ? "already_entered" : "can_enter",
        enteredAt: ev.enteredAt,
      }));
      setPreview({
        token: cleanInput,
        mode: "offline",
        participant: {
          fullName: match.participant.fullName,
          participantCode: match.participant.participantCode,
          college: match.participant.college,
          branch: match.participant.branch,
          year: match.participant.year,
          avatarUrl: null,
        },
        matchingEvents: eventsMapped,
      });
      setSelectedRegs(
        eventsMapped.filter((m) => m.status === "can_enter").map((m) => m.registrationId),
      );
      return true;
    },
    [offlineQueue, offlineRoster],
  );

  const handleTokenPreview = useCallback(
    async (rawToken: string) => {
      const clean = rawToken.trim();
      if (!clean || busy) return;

      setBusy(true);
      setScanError(null);
      setConfirmResults(null);
      try {
        if (!online) {
          if (!tryOfflineLookup(clean)) {
            setScanError(
              "Offline with no cached roster. Connect to the internet and prepare offline roster first.",
            );
          }
          return;
        }

        const res = await previewFn({
          data: { token: clean, deviceId: getOrCreateScannerDeviceId() },
        });
        if (!res.ok) {
          playFeedback(false);
          setPreview(null);
          setScanError(res.message);
          return;
        }
        playFeedback(true);
        setPreview({
          token: clean,
          mode: "online",
          participant: res.participant,
          matchingEvents: res.matchingEvents,
        });
        setSelectedRegs(
          res.matchingEvents.filter((m) => m.status === "can_enter").map((m) => m.registrationId),
        );
      } catch {
        if (!tryOfflineLookup(clean, "Network unreachable — switched to offline roster.")) {
          setScanError("Could not verify QR right now. Check connection and retry.");
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, online, previewFn, tryOfflineLookup],
  );

  // Camera loop using lazy jsQR (works online, and offline against cached encrypted roster)
  useEffect(() => {
    if (!cameraActive || (!online && !offlineRoster)) return;
    let cancelled = false;
    let timer = 0;

    const startLoop = async () => {
      try {
        const jsqrMod = await import("jsqr");
        const jsQR = jsqrMod.default;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const tick = () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height);
              if (decoded?.data) {
                const now = Date.now();
                if (
                  decoded.data !== lastDecodedRef.current.value ||
                  now - lastDecodedRef.current.at > 4000
                ) {
                  lastDecodedRef.current = { value: decoded.data, at: now };
                  stopCamera();
                  void handleTokenPreview(decoded.data);
                  return;
                }
              }
            }
          }
          timer = window.setTimeout(tick, 250);
        };
        timer = window.setTimeout(tick, 250);
      } catch {
        if (!cancelled) {
          setCameraError(
            "Camera access unavailable. Allow HTTPS camera permission or paste the QR payload below.",
          );
          stopCamera();
        }
      }
    };

    void startLoop();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cameraActive, offlineRoster, online, stopCamera, handleTokenPreview]);

  const handleConfirm = async () => {
    if (!preview || selectedRegs.length === 0 || busy) return;
    setBusy(true);
    try {
      const queueLocally = async () => {
        if (!staffUserId) {
          toast.error("Organiser session unavailable for offline queue.");
          return;
        }
        const nowIso = new Date().toISOString();
        const existingRegIds = new Set(offlineQueue.map((q) => q.registrationId));
        const newItems: QueuedOfflineEntry[] = [];
        for (const regId of selectedRegs) {
          if (existingRegIds.has(regId)) continue;
          const ev = preview.matchingEvents.find((m) => m.registrationId === regId);
          if (!ev) continue;
          newItems.push({
            clientEntryId:
              typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                ? crypto.randomUUID()
                : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
            registrationId: regId,
            eventId: ev.eventId,
            eventTitle: ev.eventTitle,
            participantCode: preview.participant.participantCode,
            fullName: preview.participant.fullName,
            idCardIssued,
            lookupSource: preview.token.startsWith("TK1.")
              ? "qr_unverified_offline"
              : "manual_code",
            queuedAt: nowIso,
          });
        }
        const nextQueue = [...offlineQueue, ...newItems];
        const savedOk = await saveEncryptedOfflineQueue(staffUserId, nextQueue);
        if (!savedOk) {
          toast.error("Could not encrypt offline queue on this browser.");
          return;
        }
        setOfflineQueue(nextQueue);
        playFeedback(true);
        setConfirmResults(
          selectedRegs.map((regId) => {
            const ev = preview.matchingEvents.find((m) => m.registrationId === regId);
            return {
              eventTitle: ev?.eventTitle ?? "Event",
              outcome: "queued_offline",
              reason: "Queued encrypted on device — syncs automatically when online",
            };
          }),
        );
        toast.success("Check-in queued offline safely.");
      };

      if (preview.mode === "offline" || !online) {
        await queueLocally();
        return;
      }

      const res = await confirmFn({
        data: {
          token: preview.token,
          registrationIds: selectedRegs,
          idCardIssued,
          deviceId: getOrCreateScannerDeviceId(),
        },
      });
      if (!res.ok) {
        playFeedback(false);
        toast.error(res.message);
        setScanError(res.message);
        return;
      }
      playFeedback(true);
      setConfirmResults(res.results);
      toast.success("Entry confirmed!");
    } catch {
      if (offlineRoster && staffUserId && (!online || preview.mode === "offline")) {
        toast.error("Offline queue save failed.");
      } else {
        toast.error("Could not confirm entry right now.");
      }
    } finally {
      setBusy(false);
    }
  };

  const resetScanner = () => {
    setPreview(null);
    setConfirmResults(null);
    setScanError(null);
    setManualToken("");
    lastDecodedRef.current = { value: "", at: 0 };
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {!online && (
        <div
          role="alert"
          className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm font-medium ${
            offlineRoster
              ? "border-amber/50 bg-amber/10 text-foreground"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            {offlineRoster ? (
              <>
                <p className="mb-0 font-semibold">
                  Offline Fallback Active ({offlineRoster.participants.length} participants cached)
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  QR signature &amp; rotation freshness cannot be verified offline. Match student
                  Name, Code &amp; ID visually before queueing. Server unique constraints settle
                  conflicts on sync. Cache expires{" "}
                  {formatKolkataDateTime(new Date(offlineRoster.expiresAt).toISOString())}.
                </p>
              </>
            ) : (
              <span>
                Offline with no cached roster. Connect to the internet and download your Offline
                Roster before gate network drops.
              </span>
            )}
          </div>
        </div>
      )}

      {offlineQueue.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <span className="flex items-center gap-2 font-medium">
            <CloudOff className="h-4 w-4 text-primary" />
            <span>
              {offlineQueue.length} offline check-in{offlineQueue.length === 1 ? "" : "s"} queued
              (keep this browser session open until synced)
            </span>
          </span>
          {online && (
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={offlineBusy}
              onClick={() => void handleSyncOfflineQueue()}
            >
              <UploadCloud className="mr-1.5 h-4 w-4" />
              {offlineBusy ? "Syncing…" : "Sync Now"}
            </Button>
          )}
        </div>
      )}

      {syncReport && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardContent className="space-y-2 p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                Offline Sync Report ({syncReport.entered.length} entered,{" "}
                {syncReport.conflicts.length} already entered, {syncReport.rejected.length} skipped)
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSyncReport(null)}>
                Dismiss
              </Button>
            </div>
            {syncReport.conflicts.map((c, idx) => (
              <p key={idx} className="mb-0 text-xs text-amber">
                Conflict · {c.eventTitle || "Event"} already entered{" "}
                {c.enteredAt ? `at ${formatKolkataDateTime(c.enteredAt)}` : "earlier"}
              </p>
            ))}
            {syncReport.rejected.map((r, idx) => (
              <p key={idx} className="mb-0 text-xs text-destructive">
                Skipped · {r.eventTitle || "Event"}: {r.reason || r.outcome}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-lg">
            <QrCode className="h-5 w-5 text-primary" />
            Entry Verification Desk
          </CardTitle>
          <CardDescription>
            Scan a participant&apos;s rotating Entry QR to verify their identity and confirm event
            entry.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {cameraActive ? (
              <Button type="button" variant="outline" onClick={stopCamera}>
                <CameraOff className="mr-1.5 h-4 w-4" />
                Stop Camera
              </Button>
            ) : (
              <Button
                type="button"
                disabled={(!online && !offlineRoster) || busy}
                onClick={() => {
                  setCameraError(null);
                  resetScanner();
                  setCameraActive(true);
                }}
              >
                <Camera className="mr-1.5 h-4 w-4" />
                Start Camera Scanner
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={!online || offlineBusy}
              onClick={() => void handlePrepareOfflineRoster()}
            >
              <Download className="mr-1.5 h-4 w-4" />
              {offlineBusy
                ? "Caching…"
                : offlineRoster
                  ? `Refresh Offline Roster (${offlineRoster.participants.length})`
                  : "Prepare Offline Roster"}
            </Button>
            {(preview || scanError || confirmResults) && (
              <Button type="button" variant="ghost" onClick={resetScanner}>
                <RefreshCw className="mr-1.5 h-4 w-4" />
                Scan Next Participant
              </Button>
            )}
          </div>

          {cameraError && (
            <p className="mb-0 text-xs text-amber" role="status">
              {cameraError}
            </p>
          )}

          {cameraActive && (
            <div className="overflow-hidden rounded-xl border border-primary/40 bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-video w-full object-cover"
              />
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTokenPreview(manualToken);
            }}
            className="flex gap-2"
          >
            <Input
              aria-label="Paste QR token payload or student code"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder={
                !online && offlineRoster
                  ? "Paste QR (TK1.…) or Participant Code (TK3-…)"
                  : "Or paste QR token (TK1.…)"
              }
              className="font-mono text-xs"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={(!online && !offlineRoster) || busy || !manualToken.trim()}
            >
              {busy ? "Checking…" : !online && offlineRoster ? "Lookup" : "Verify"}
            </Button>
          </form>

          {scanError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {preview && (
        <Card className="border-primary/35 bg-card shadow-sm">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-center gap-4">
              {preview.participant.avatarUrl ? (
                <img
                  src={preview.participant.avatarUrl}
                  alt={preview.participant.fullName}
                  className="h-16 w-16 rounded-2xl object-cover ring-2 ring-primary/40"
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-lg font-bold text-primary">
                  {preview.participant.fullName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h2 className="font-display mb-0 text-xl font-bold text-foreground">
                  {preview.participant.fullName}
                </h2>
                <p className="mb-0 font-mono text-xs text-primary">
                  {preview.participant.participantCode}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  {preview.participant.college || "College not set"}
                  {preview.participant.branch ? ` · ${preview.participant.branch}` : ""}
                  {preview.participant.year ? ` · ${preview.participant.year}` : ""}
                </p>
              </div>
            </div>

            {online && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={issuingId}
                onClick={async () => {
                  setIssuingId(true);
                  try {
                    const res = await issueIdFn({
                      data: { participantCode: preview.participant.participantCode },
                    });
                    if (!res.ok) toast.error(res.message);
                    else toast.success(res.message);
                  } catch {
                    toast.error("Could not mark physical ID issued.");
                  } finally {
                    setIssuingId(false);
                  }
                }}
              >
                <CheckCircle2 className="mr-1.5 h-4 w-4 text-success" />
                {issuingId ? "Recording…" : "Physical ID Card Issued"}
              </Button>
            )}

            {preview.matchingEvents.length === 0 ? (
              <p className="mb-0 rounded-xl border border-amber/40 bg-amber/10 p-3 text-sm">
                Not registered for any event you are approved to scan.
              </p>
            ) : (
              <div className="space-y-2">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Matching Events for Your Desk
                </Label>
                {preview.mode === "offline" && (
                  <p className="mb-0 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs">
                    Offline mode: QR signature/freshness is not verified locally. Visually check
                    student ID card before queueing.
                  </p>
                )}

                {preview.matchingEvents.map((ev) => {
                  const already = ev.status === "already_entered" || ev.status === "queued_offline";
                  const checked = selectedRegs.includes(ev.registrationId);
                  return (
                    <label
                      key={ev.registrationId}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-sm ${
                        already ? "border-border/60 bg-muted/40 opacity-80" : "border-border"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 font-medium">
                        {!already && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedRegs((prev) =>
                                prev.includes(ev.registrationId)
                                  ? prev.filter((id) => id !== ev.registrationId)
                                  : [...prev, ev.registrationId],
                              )
                            }
                          />
                        )}
                        <span>{ev.eventTitle}</span>
                      </span>
                      {ev.status === "queued_offline" ? (
                        <Badge variant="outline" className="text-xs">
                          Queued offline
                        </Badge>
                      ) : ev.status === "already_entered" ? (
                        <Badge variant="outline" className="text-xs">
                          Already entered{" "}
                          {ev.enteredAt ? `(${formatKolkataDateTime(ev.enteredAt)})` : ""}
                        </Badge>
                      ) : (
                        <Badge variant="default" className="text-xs">
                          Eligible
                        </Badge>
                      )}
                    </label>
                  );
                })}
              </div>
            )}

            {selectedRegs.length > 0 && !confirmResults && (
              <div className="space-y-3 border-t border-border pt-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={idCardIssued}
                    onChange={(e) => setIdCardIssued(e.target.checked)}
                  />
                  <span>Physical ID card handed over at desk</span>
                </label>
                <Button
                  type="button"
                  size="lg"
                  disabled={busy || (!online && preview.mode !== "offline")}
                  onClick={() => void handleConfirm()}
                  className="w-full"
                >
                  {busy
                    ? "Confirming Entry…"
                    : preview.mode === "offline"
                      ? `Queue Offline Entry (${selectedRegs.length} event${selectedRegs.length === 1 ? "" : "s"})`
                      : `Confirm Entry (${selectedRegs.length} event${selectedRegs.length === 1 ? "" : "s"})`}
                </Button>
              </div>
            )}

            {confirmResults && (
              <div className="space-y-2 border-t border-border pt-3">
                {confirmResults.map((r, i) => {
                  const ok =
                    r.outcome === "entered" ||
                    r.outcome === "already_entered" ||
                    r.outcome === "queued_offline";
                  return (
                    <div
                      key={i}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-sm ${
                        ok
                          ? "border-success/40 bg-success/10"
                          : "border-destructive/40 bg-destructive/10"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        {ok ? (
                          <CheckCircle2 className="h-4 w-4 text-success" />
                        ) : (
                          <AlertCircle className="h-4 w-4 text-destructive" />
                        )}
                        <span>
                          {r.eventTitle || "Event"}
                          {r.reason ? ` · ${r.reason}` : ""}
                        </span>
                      </span>
                      <Badge variant={ok ? "secondary" : "destructive"} className="capitalize">
                        {r.outcome.replace(/_/g, " ")}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
