import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Pencil,
  RefreshCw,
  Send,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  ACADEMIC_YEAR_OPTIONS,
  COURSE_OPTIONS,
  SEMESTER_OPTIONS,
  SUGGESTED_BRANCHES,
  SUGGESTED_COLLEGES,
} from "@/config/profile-options";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  getMyDutyAttendanceState,
  markCoordinatorDutyAttendance,
  saveCoordinatorAcademicProfile,
  type AssignedEventOptionDto,
  type CoordinatorAcademicProfileDto,
  type DutyAttendanceRowDto,
} from "@/lib/duty-attendance.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function captureLiveVideoFrame(video: HTMLVideoElement): string | null {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 640;
  const maxDim = 640;
  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const targetW = Math.max(120, Math.round(vw * scale));
  const targetH = Math.max(120, Math.round(vh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, targetW, targetH);
  return canvas.toDataURL("image/jpeg", 0.84);
}

export function DutyAttendanceView() {
  const loadFn = useServerFn(getMyDutyAttendanceState);
  const saveProfileFn = useServerFn(saveCoordinatorAcademicProfile);
  const markFn = useServerFn(markCoordinatorDutyAttendance);

  const collegeListId = useId();
  const branchListId = useId();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [profile, setProfile] = useState<CoordinatorAcademicProfileDto | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [assignedEvents, setAssignedEvents] = useState<AssignedEventOptionDto[]>([]);
  const [logs, setLogs] = useState<DutyAttendanceRowDto[]>([]);

  // Academic profile form state
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [college, setCollege] = useState("Kashi Institute of Technology, Varanasi");
  const [course, setCourse] = useState<string>("B.Tech");
  const [courseOther, setCourseOther] = useState("");
  const [branch, setBranch] = useState("");
  const [rollNo, setRollNo] = useState("");
  const [year, setYear] = useState<string>("1st Year");
  const [semester, setSemester] = useState<string>("Semester 1");
  const [savingProfile, setSavingProfile] = useState(false);

  // Attendance capture state
  const [eventId, setEventId] = useState<string>("");
  const [dutyRoleLabel, setDutyRoleLabel] = useState("Coordinator Duty");
  const [locationLabel, setLocationLabel] = useState("");
  const [note, setNote] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [coords, setCoords] = useState<{
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowIstLabel, setNowIstLabel] = useState(() =>
    formatKolkataDateTime(new Date().toISOString()),
  );

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowIstLabel(formatKolkataDateTime(new Date().toISOString()));
    }, 15_000);
    return () => {
      window.clearInterval(id);
      stopCamera();
    };
  }, [stopCamera]);

  const hydrateFromState = useCallback(
    (p: CoordinatorAcademicProfileDto, eventsList: AssignedEventOptionDto[]) => {
      setProfile(p);
      setEditingProfile(!p.profileReady);
      setFullName(p.fullName);
      setMobile(p.phone);
      setCollege(p.college || "Kashi Institute of Technology, Varanasi");
      setCourse(
        COURSE_OPTIONS.includes(p.course as never) ? p.course : p.course ? "Other" : "B.Tech",
      );
      setCourseOther(
        p.courseOther || (!COURSE_OPTIONS.includes(p.course as never) ? p.course : ""),
      );
      setBranch(p.branch);
      setRollNo(p.rollNo);
      setYear(ACADEMIC_YEAR_OPTIONS.includes(p.year as never) ? p.year : "1st Year");
      setSemester(SEMESTER_OPTIONS.includes(p.semester as never) ? p.semester : "Semester 1");
      if (eventsList.length > 0 && !eventId) {
        setEventId(eventsList[0]?.id ?? "");
      }
    },
    [eventId],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await loadFn();
      setMigrationRequired(res.migrationRequired);
      setAssignedEvents(res.assignedEvents);
      setLogs(res.logs);
      hydrateFromState(res.profile, res.assignedEvents);
    } catch {
      toast.error("Could not load Duty Attendance state.");
    } finally {
      setLoading(false);
    }
  }, [loadFn, hydrateFromState]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await saveProfileFn({
        data: {
          fullName,
          mobile,
          college,
          course: course as (typeof COURSE_OPTIONS)[number],
          courseOther,
          branch,
          rollNo,
          year: year as (typeof ACADEMIC_YEAR_OPTIONS)[number],
          semester: semester as (typeof SEMESTER_OPTIONS)[number],
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setEditingProfile(false);
      await load();
    } catch {
      toast.error("Could not save academic profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const openCamera = async () => {
    setCameraError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not available in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setCameraError(
        "Camera permission denied or camera unavailable. Allow camera access and retry.",
      );
    }
  };

  const takeSelfie = () => {
    if (!videoRef.current) return;
    const dataUrl = captureLiveVideoFrame(videoRef.current);
    if (!dataUrl) {
      setCameraError("Could not capture camera frame. Please retry.");
      return;
    }
    setSelfieDataUrl(dataUrl);
    stopCamera();
    toast.success("Selfie captured.");
  };

  const captureGeoLocation = () => {
    setGeoError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("GPS Geolocation is not supported in this browser.");
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : null,
        });
        setGeoBusy(false);
        toast.success("Live GPS geo-tag captured.");
      },
      (err) => {
        setGeoBusy(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError("Location permission denied. Enable GPS/Location for this site and retry.");
        } else if (err.code === err.TIMEOUT) {
          setGeoError("GPS timed out. Move to an open area or retry location capture.");
        } else {
          setGeoError("Could not determine GPS location. Retry.");
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const handleSubmitAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.profileReady) {
      toast.error("Save your Department, Roll No, Year & Semester profile first.");
      return;
    }
    if (!selfieDataUrl) {
      toast.error("Capture a live selfie before submitting attendance.");
      return;
    }
    if (!coords) {
      toast.error("Capture your live GPS geo-tag location before submitting.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await markFn({
        data: {
          eventId: eventId ? eventId : null,
          dutyRoleLabel: dutyRoleLabel.trim() || "Coordinator Duty",
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracyMeters: coords.accuracyMeters,
          locationLabel: locationLabel.trim(),
          note: note.trim(),
          selfieDataUrl,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setSelfieDataUrl(null);
      setNote("");
      await load();
    } catch {
      toast.error("Failed to submit duty attendance.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        Loading duty attendance workspace…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <div
          role="alert"
          className="rounded-xl border border-amber/40 bg-amber/10 p-4 text-xs text-foreground"
        >
          Database migration <code>0032_academic_profile_and_duty_attendance.sql</code> is required
          to activate Duty Attendance storage and tracking.
        </div>
      )}

      {/* Step 1: Academic Profile Card */}
      <Card className="border-primary/25 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <UserCheck className="h-4 w-4 text-primary" />
              Coordinator Academic Profile (One-time Setup)
            </CardTitle>
            <CardDescription>
              Set your Department, Branch, Roll No, Year, and Semester once. These details appear on
              teacher duty attendance reports.
            </CardDescription>
          </div>
          {profile?.profileReady && !editingProfile && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditingProfile(true)}
            >
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              Edit Profile
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {profile?.profileReady && !editingProfile ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-success/35 bg-success/10 p-3.5 text-xs">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              <span className="font-semibold text-foreground">{profile.fullName}</span>
              <Badge variant="outline" className="font-mono">
                Roll: {profile.rollNo}
              </Badge>
              <Badge variant="secondary">
                {profile.course === "Other" && profile.courseOther
                  ? profile.courseOther
                  : profile.course}
                {profile.branch ? ` · ${profile.branch}` : ""}
              </Badge>
              <Badge variant="secondary">
                {profile.year} · {profile.semester}
              </Badge>
              <span className="text-muted-foreground">{profile.college}</span>
            </div>
          ) : (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="duty-full-name">Full Name *</Label>
                  <Input
                    id="duty-full-name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Prince Maurya"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-mobile">Mobile Number</Label>
                  <Input
                    id="duty-mobile"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="10-digit mobile"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-college">College / Institute *</Label>
                  <Input
                    id="duty-college"
                    required
                    list={collegeListId}
                    value={college}
                    onChange={(e) => setCollege(e.target.value)}
                    placeholder="Kashi Institute of Technology, Varanasi"
                  />
                  <datalist id={collegeListId}>
                    {SUGGESTED_COLLEGES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-course">Department / Course *</Label>
                  <select
                    id="duty-course"
                    required
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {COURSE_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {course === "Other" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="duty-course-other">Specify Department / Course *</Label>
                    <Input
                      id="duty-course-other"
                      required
                      value={courseOther}
                      onChange={(e) => setCourseOther(e.target.value)}
                      placeholder="e.g. B.Arch"
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="duty-branch">
                    Branch{" "}
                    {["B.Tech", "M.Tech", "Polytechnic", "Diploma"].includes(course)
                      ? "*"
                      : "(optional)"}
                  </Label>
                  <Input
                    id="duty-branch"
                    list={branchListId}
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="e.g. CSE, IT, ECE, General"
                  />
                  <datalist id={branchListId}>
                    {SUGGESTED_BRANCHES.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-roll-no">Roll Number *</Label>
                  <Input
                    id="duty-roll-no"
                    required
                    value={rollNo}
                    onChange={(e) => setRollNo(e.target.value)}
                    placeholder="e.g. 2304280100045"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-year">Academic Year *</Label>
                  <select
                    id="duty-year"
                    required
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {ACADEMIC_YEAR_OPTIONS.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-semester">Semester *</Label>
                  <select
                    id="duty-semester"
                    required
                    value={semester}
                    onChange={(e) => setSemester(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {SEMESTER_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={savingProfile}>
                  {savingProfile ? "Saving Profile…" : "Save Academic Profile"}
                </Button>
                {profile?.profileReady && (
                  <Button type="button" variant="ghost" onClick={() => setEditingProfile(false)}>
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Step 2: Live Selfie + Geo-Tag Duty Check-In */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <Camera className="h-4 w-4 text-primary" />
            Mark Duty Attendance (Selfie + Live Geo-Tag)
          </CardTitle>
          <CardDescription>
            Capture a live camera selfie and GPS coordinates. Exact IST time is recorded by the
            server upon submission.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!profile?.profileReady ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Save your Academic Profile above first to unlock Selfie &amp; Geo-Tag Duty Attendance.
            </div>
          ) : (
            <form onSubmit={handleSubmitAttendance} className="space-y-5">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="duty-event">Assigned Event / Desk</Label>
                  <select
                    id="duty-event"
                    value={eventId}
                    onChange={(e) => setEventId(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Registration Desk / General Duty</option>
                    {assignedEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-role-label">Duty Role</Label>
                  <Input
                    id="duty-role-label"
                    value={dutyRoleLabel}
                    onChange={(e) => setDutyRoleLabel(e.target.value)}
                    placeholder="e.g. Registration Coordinator / Event Lead"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="duty-loc-label">Campus Spot / Venue Note (optional)</Label>
                  <Input
                    id="duty-loc-label"
                    value={locationLabel}
                    onChange={(e) => setLocationLabel(e.target.value)}
                    placeholder="e.g. Main Auditorium / Gate 1 Desk"
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {/* Camera Box */}
                <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      1. Live Camera Selfie *
                    </span>
                    {selfieDataUrl && (
                      <Badge variant="default" className="text-[10px]">
                        Selfie Ready
                      </Badge>
                    )}
                  </div>

                  {cameraOpen && (
                    <div className="space-y-2">
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        autoPlay
                        className="aspect-square w-full max-w-[280px] rounded-xl border border-border bg-black object-cover"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" onClick={takeSelfie}>
                          <Camera className="mr-1.5 h-3.5 w-3.5" />
                          Capture Selfie
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={stopCamera}>
                          Close Camera
                        </Button>
                      </div>
                    </div>
                  )}

                  {!cameraOpen && selfieDataUrl && (
                    <div className="space-y-2">
                      <img
                        src={selfieDataUrl}
                        alt="Captured coordinator duty selfie preview"
                        className="aspect-square w-44 rounded-xl border border-border object-cover"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelfieDataUrl(null);
                          void openCamera();
                        }}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        Retake Selfie
                      </Button>
                    </div>
                  )}

                  {!cameraOpen && !selfieDataUrl && (
                    <Button type="button" variant="outline" onClick={() => void openCamera()}>
                      <Camera className="mr-1.5 h-4 w-4" />
                      Open Camera &amp; Take Selfie
                    </Button>
                  )}

                  {cameraError && (
                    <p
                      role="alert"
                      className="mb-0 flex items-center gap-1.5 text-xs text-destructive"
                    >
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {cameraError}
                    </p>
                  )}
                </div>

                {/* Geo-Tag & Server Time Box */}
                <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      2. Live Geo-Tag Location &amp; Time *
                    </span>
                    {coords && (
                      <Badge variant="default" className="text-[10px]">
                        GPS Locked
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5 text-primary" />
                    <span>
                      Current IST: <strong className="text-foreground">{nowIstLabel}</strong>
                    </span>
                  </div>

                  {coords ? (
                    <div className="space-y-2 rounded-lg border border-success/35 bg-success/10 p-3 text-xs">
                      <p className="mb-0 font-mono text-foreground">
                        Lat: {coords.latitude.toFixed(6)} · Lng: {coords.longitude.toFixed(6)}
                        {coords.accuracyMeters != null ? ` (±${coords.accuracyMeters}m)` : ""}
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        <a
                          href={`https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-primary underline"
                        >
                          Verify Pin on Map <ExternalLink className="h-3 w-3" />
                        </a>
                        <button
                          type="button"
                          onClick={captureGeoLocation}
                          className="text-xs text-muted-foreground underline hover:text-foreground"
                        >
                          Refresh GPS
                        </button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={geoBusy}
                      onClick={captureGeoLocation}
                    >
                      <MapPin className="mr-1.5 h-4 w-4" />
                      {geoBusy ? "Fetching GPS Coordinates…" : "Capture Live Geo-Tag Location"}
                    </Button>
                  )}

                  {geoError && (
                    <p
                      role="alert"
                      className="mb-0 flex items-center gap-1.5 text-xs text-destructive"
                    >
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {geoError}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="duty-note">Duty Note (optional)</Label>
                <Input
                  id="duty-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Gate 1 registration desk morning shift"
                />
              </div>

              <Button
                type="submit"
                disabled={submitting || !selfieDataUrl || !coords}
                className="min-h-11 gap-2"
              >
                <Send className="h-4 w-4" />
                {submitting ? "Submitting Attendance…" : "Mark Duty Attendance"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Section 3: My Submitted Duty Attendance History */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display text-base">
            My Duty Attendance Records ({logs.length})
          </CardTitle>
          <CardDescription>
            Every check-in is visible immediately in the Admin Panel with selfie, GPS pin, and IST
            time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="mb-0 text-sm text-muted-foreground">No duty attendance marked yet.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {logs.map((row) => (
                <div
                  key={row.id}
                  className="flex gap-3 rounded-xl border border-border bg-muted/20 p-3 text-xs"
                >
                  {row.selfieUrl ? (
                    <img
                      src={row.selfieUrl}
                      alt={`${row.fullName} duty selfie`}
                      className="h-20 w-20 shrink-0 rounded-lg border border-border object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-[10px] text-muted-foreground">
                      No preview
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <p className="mb-0 truncate font-semibold text-foreground">{row.eventTitle}</p>
                    <p className="mb-0 text-muted-foreground">
                      {formatKolkataDateTime(row.markedAt)}
                    </p>
                    <p className="mb-0 text-muted-foreground">
                      {row.department}
                      {row.branch ? ` (${row.branch})` : ""} · Roll: {row.rollNo} · {row.year} /{" "}
                      {row.semester}
                    </p>
                    <a
                      href={`https://www.google.com/maps?q=${row.latitude},${row.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary underline"
                    >
                      <MapPin className="h-3 w-3" />
                      {row.locationLabel ||
                        `${row.latitude.toFixed(4)}, ${row.longitude.toFixed(4)}`}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
