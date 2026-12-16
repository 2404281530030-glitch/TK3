import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  QrCode,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { confirmEntry, previewEntry } from "@/lib/entry-qr.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface MatchingEvent {
  registrationId: string;
  eventId: string;
  eventTitle: string;
  status: "can_enter" | "already_entered";
  enteredAt: string | null;
}

interface PreviewData {
  token: string;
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

  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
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
    outcome: "entered" | "already_entered" | "rejected";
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

  const handleTokenPreview = useCallback(
    async (rawToken: string) => {
      const clean = rawToken.trim();
      if (!clean || busy) return;
      if (!online) {
        setScanError("Connect to the internet to scan.");
        return;
      }

      setBusy(true);
      setScanError(null);
      setConfirmResults(null);
      try {
        const res = await previewFn({ data: { token: clean } });
        if (!res.ok) {
          playFeedback(false);
          setPreview(null);
          setScanError(res.message);
          return;
        }
        playFeedback(true);
        setPreview({
          token: clean,
          participant: res.participant,
          matchingEvents: res.matchingEvents,
        });
        setSelectedRegs(
          res.matchingEvents.filter((m) => m.status === "can_enter").map((m) => m.registrationId),
        );
      } catch {
        setScanError("Could not verify QR right now. Check connection and retry.");
      } finally {
        setBusy(false);
      }
    },
    [busy, online, previewFn],
  );

  // Camera loop using lazy jsQR (or native BarcodeDetector)
  useEffect(() => {
    if (!cameraActive || !online) return;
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
  }, [cameraActive, online, stopCamera, handleTokenPreview]);

  const handleConfirm = async () => {
    if (!preview || selectedRegs.length === 0 || busy) return;
    setBusy(true);
    try {
      const res = await confirmFn({
        data: {
          token: preview.token,
          registrationIds: selectedRegs,
          idCardIssued,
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
      toast.error("Could not confirm entry right now.");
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
          className="flex items-center gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm font-medium text-destructive"
        >
          <WifiOff className="h-5 w-5 shrink-0" />
          <span>Connect to the internet to scan. Offline entry is disabled.</span>
        </div>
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
                disabled={!online || busy}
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
              aria-label="Paste QR token payload"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Or paste QR token (TK1.…)"
              className="font-mono text-xs"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={!online || busy || !manualToken.trim()}
            >
              {busy ? "Checking…" : "Verify"}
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

            {preview.matchingEvents.length === 0 ? (
              <p className="mb-0 rounded-xl border border-amber/40 bg-amber/10 p-3 text-sm">
                Not registered for any event you are approved to scan.
              </p>
            ) : (
              <div className="space-y-2">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Matching Events for Your Desk
                </Label>
                {preview.matchingEvents.map((ev) => {
                  const already = ev.status === "already_entered";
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
                      {already ? (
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
                  disabled={busy || !online}
                  onClick={() => void handleConfirm()}
                  className="w-full"
                >
                  {busy
                    ? "Confirming Entry…"
                    : `Confirm Entry (${selectedRegs.length} event${selectedRegs.length === 1 ? "" : "s"})`}
                </Button>
              </div>
            )}

            {confirmResults && (
              <div className="space-y-2 border-t border-border pt-3">
                {confirmResults.map((r, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-sm"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <CheckCircle2 className="h-4 w-4 text-success" />
                      {r.eventTitle || "Event"}
                    </span>
                    <Badge variant="secondary" className="capitalize">
                      {r.outcome.replace("_", " ")}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
