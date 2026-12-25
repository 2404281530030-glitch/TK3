import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Camera, CheckCircle2, Lock, RotateCcw, Vote } from "lucide-react";
import { toast } from "sonner";
import { getPublicVotingState, submitStudentVote } from "@/lib/master-modules.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/vote")({
  component: VotingPage,
});

function VotingPage() {
  const getStateFn = useServerFn(getPublicVotingState);
  const submitFn = useServerFn(submitStudentVote);

  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<{
    roundName: string;
    isEnabled: boolean;
    resultsPublished: boolean;
    requireSelfie: boolean;
    requireErp: boolean;
  } | null>(null);
  const [teams, setTeams] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      leaderName: string;
      photoUrl: string | null;
    }>
  >([]);
  const [results, setResults] = useState<
    Array<{ teamId: string; name: string; votes: number; pct: number }>
  >([]);
  const [totalApproved, setTotalApproved] = useState(0);

  // Vote form state
  const [email, setEmail] = useState("");
  const [erpId, setErpId] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [consent, setConsent] = useState(false);
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getStateFn();
      if (res.ok) {
        setSettings(res.settings);
        setTeams(res.teams);
        setResults(res.publishedResults);
        setTotalApproved(res.totalApprovedVotes);
      }
    } finally {
      setLoading(false);
    }
  }, [getStateFn]);

  useEffect(() => {
    void load();
    return () => stopCamera();
  }, [load, stopCamera]);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: 480, height: 480 },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      toast.error("Camera access denied. Allow camera permission to capture live selfie.");
    }
  };

  const captureSelfie = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 400;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, 400, 400);
    const dataUrl = canvas.toDataURL("image/webp", 0.8);
    setSelfieDataUrl(dataUrl);
    stopCamera();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeamId) {
      toast.error("Choose a coordinator team to vote for.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitFn({
        data: {
          email: email.trim(),
          erpId: erpId.trim(),
          teamId: selectedTeamId,
          consentAccepted: consent,
          selfieDataUrl,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setSubmittedMsg(res.message);
      toast.success("Vote submitted!");
    } catch {
      toast.error("Could not submit vote right now.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto min-h-[75vh] max-w-4xl px-5 py-16">
      <div className="mb-8 text-center">
        <p className="section-eyebrow inline-flex items-center gap-1.5">
          <Vote className="h-3.5 w-3.5" />
          Techकृति 3.0
        </p>
        <h1 className="font-display mt-1 text-3xl font-bold md:text-4xl">
          {settings?.roundName ?? "Coordinator Team Voting"}
        </h1>
      </div>

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Loading voting portal…
          </CardContent>
        </Card>
      ) : !settings?.isEnabled && !settings?.resultsPublished ? (
        <Card className="mx-auto max-w-lg border-primary/30 text-center">
          <CardContent className="py-14">
            <Lock className="mx-auto mb-3 h-10 w-10 text-primary/70" />
            <h2 className="font-display text-xl font-bold">Voting is currently closed</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The student voting section stays hidden until enabled by the Super Admin.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-8">
          {/* Published Aggregate Results */}
          {settings.resultsPublished && (
            <Card className="border-primary/35">
              <CardHeader>
                <CardTitle className="font-display flex items-center justify-between text-lg">
                  Published Results
                  <Badge variant="secondary">{totalApproved} verified votes</Badge>
                </CardTitle>
                <CardDescription>
                  Verified aggregate results only. Voter identities remain strictly private.
                </CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={results} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} fontSize={11} />
                    <YAxis type="category" dataKey="name" width={135} fontSize={11} />
                    <Tooltip />
                    <Bar dataKey="votes" fill="#0ea5e9" radius={[0, 8, 8, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {/* Voting Form */}
          {settings.isEnabled &&
            (submittedMsg ? (
              <Card className="border-success/50 bg-success/5 text-center">
                <CardContent className="py-12">
                  <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-success" />
                  <h2 className="font-display text-2xl font-bold">Thank you for voting!</h2>
                  <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                    {submittedMsg}
                  </p>
                </CardContent>
              </Card>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
                <Card className="glass border-primary/25">
                  <CardHeader>
                    <CardTitle className="font-display text-base">
                      1. Verify Student Details
                    </CardTitle>
                    <CardDescription>
                      One vote per eligible Email and ERP ID per round. No facial recognition is
                      performed; selfies are kept privately for manual verification.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="vote-email">Student Email</Label>
                      <Input
                        id="vote-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@kashiit.ac.in"
                      />
                    </div>
                    <div>
                      <Label htmlFor="vote-erp">ERP / Enrollment ID</Label>
                      <Input
                        id="vote-erp"
                        required={settings.requireErp}
                        value={erpId}
                        onChange={(e) => setErpId(e.target.value)}
                        placeholder="e.g. 2404281530030"
                      />
                    </div>
                  </CardContent>
                </Card>

                {/* Live Camera Selfie */}
                {settings.requireSelfie && (
                  <Card className="glass border-primary/25">
                    <CardHeader>
                      <CardTitle className="font-display text-base">
                        2. Capture Live Verification Selfie
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col items-center gap-4">
                      {selfieDataUrl ? (
                        <>
                          <img
                            src={selfieDataUrl}
                            alt="Captured verification selfie"
                            className="h-48 w-48 rounded-full border-4 border-primary/50 object-cover"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setSelfieDataUrl(null);
                              void startCamera();
                            }}
                          >
                            <RotateCcw className="mr-1.5 h-4 w-4" />
                            Retake Selfie
                          </Button>
                        </>
                      ) : cameraActive ? (
                        <>
                          <video
                            ref={videoRef}
                            playsInline
                            muted
                            className="h-56 w-56 rounded-full border-4 border-primary object-cover"
                          />
                          <Button type="button" onClick={captureSelfie}>
                            <Camera className="mr-1.5 h-4 w-4" />
                            Capture Photo
                          </Button>
                        </>
                      ) : (
                        <Button type="button" variant="outline" onClick={() => void startCamera()}>
                          <Camera className="mr-1.5 h-4 w-4" />
                          Open Camera for Live Selfie
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Team Choice */}
                <Card className="glass border-primary/25">
                  <CardHeader>
                    <CardTitle className="font-display text-base">
                      3. Choose One Coordinator Team
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2">
                    {teams.map((t) => {
                      const active = selectedTeamId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTeamId(t.id)}
                          className={cn(
                            "cursor-pointer rounded-2xl border p-4 text-left transition-all",
                            active
                              ? "border-primary bg-primary/15 shadow-md shadow-primary/20"
                              : "border-border bg-card/50 hover:border-primary/50",
                          )}
                        >
                          <p className="font-display mb-0 text-base font-bold">{t.name}</p>
                          {t.leaderName && (
                            <p className="mb-0 mt-0.5 text-xs font-medium text-primary">
                              Lead: {t.leaderName}
                            </p>
                          )}
                          {t.description && (
                            <p className="mb-0 mt-1 text-xs text-muted-foreground">
                              {t.description}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </CardContent>
                </Card>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-card/40 p-4 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    I confirm I am an eligible student voting once in this round and consent to
                    storing my live selfie privately for manual organiser verification (no facial
                    recognition).
                  </span>
                </label>

                <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? "Submitting vote…" : "Confirm & Submit Vote"}
                </Button>
              </form>
            ))}
        </div>
      )}
    </main>
  );
}
