import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, ArrowRight, CheckCircle2, Lock, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  COURSE_OPTIONS,
  GENDER_OPTIONS,
  INDIAN_STATES,
  SEMESTER_OPTIONS,
  SUGGESTED_BRANCHES,
  SUGGESTED_COLLEGES,
  YEAR_OPTIONS,
} from "@/config/profile-options";
import { uiMessages } from "@/config/messages";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";
import { mapErrorToUi, type ResolvedUiError } from "@/lib/error-messages";
import { getMyProfile } from "@/lib/profile";
import { saveProfile } from "@/lib/profile.functions";
import type { ParticipantProfile } from "@/lib/supabase-extended";
import { sanitizeReturnPath } from "@/lib/return-to";
import {
  normalizeMobile,
  profileSchema,
  type ProfileInput,
  type ProfilePayload,
} from "@/lib/validation/profile";
import { AvatarUploader } from "@/components/AvatarUploader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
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

export const Route = createFileRoute("/_authenticated/profile")({
  headers: privateNoStoreHeaders,
  validateSearch: (search: Record<string, unknown>): { returnTo?: string } =>
    typeof search["returnTo"] === "string"
      ? { returnTo: sanitizeReturnPath(search["returnTo"], "/events") }
      : {},
  head: () => ({
    meta: [
      { title: `${uiMessages.profile.pageTitle} | ${DEFAULT_SITE_NAME}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ProfilePage,
});

const FIELD_ORDER: Array<keyof ProfileInput> = [
  "fullName",
  "mobile",
  "college",
  "course",
  "courseOther",
  "branch",
  "year",
  "semester",
  "rollNo",
  "gender",
  "city",
  "state",
];

function profileToFormValues(profile: ParticipantProfile): ProfileInput {
  return {
    fullName: profile.full_name ?? "",
    mobile: profile.phone ?? "",
    college: profile.college ?? "",
    course:
      COURSE_OPTIONS.find((c) => c === profile.course) ??
      ("B.Tech" as (typeof COURSE_OPTIONS)[number]),
    courseOther: profile.course_other ?? "",
    branch: profile.branch ?? "",
    year:
      YEAR_OPTIONS.find((y) => y === profile.year) ?? ("1st Year" as (typeof YEAR_OPTIONS)[number]),
    semester: SEMESTER_OPTIONS.find((s) => s === (profile.semester ?? "")) ?? "",
    rollNo: profile.roll_no ?? "",
    gender: profile.gender ?? "",
    city: profile.city ?? "",
    state:
      INDIAN_STATES.find((s) => s === profile.state) ??
      ("Uttar Pradesh" as (typeof INDIAN_STATES)[number]),
  };
}

function ProfilePage() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const runSaveProfile = useServerFn(saveProfile);

  const [profile, setProfile] = useState<ParticipantProfile | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [expectedVersion, setExpectedVersion] = useState(0);
  const [onboardingComplete, setOnboardingComplete] = useState(false);
  const [serverError, setServerError] = useState<ResolvedUiError | null>(null);
  const [rateLimitSecs, setRateLimitSecs] = useState<number | null>(null);
  const [conflictLatest, setConflictLatest] = useState<ParticipantProfile | null>(null);
  const [pendingSubmit, setPendingSubmit] = useState<ProfilePayload | null>(null);

  const collegeListId = useId();
  const branchListId = useId();
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setFocus,
    setError,
    formState: { errors, isSubmitting, isDirty, submitCount },
  } = useForm<ProfileInput, unknown, ProfilePayload>({
    resolver: zodResolver(profileSchema),
    mode: "onTouched",
    defaultValues: {
      fullName: "",
      mobile: "",
      college: "",
      course: "B.Tech",
      courseOther: "",
      branch: "",
      year: "1st Year",
      semester: "",
      rollNo: "",
      gender: "",
      city: "",
      state: "Uttar Pradesh",
    },
  });

  const loadProfile = useCallback(async () => {
    setLoadState("loading");
    const row = await getMyProfile(user.id);
    if (!row) {
      setLoadState("error");
      return;
    }
    setProfile(row);
    setExpectedVersion(row.profile_version);
    reset(profileToFormValues(row));
    setLoadState("ready");
  }, [user.id, reset]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  // Warn before unloading tab only when form has unsaved edits
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const watchedCourse = watch("course");
  const watchedValues = watch();

  const completedRequiredCount = [
    (watchedValues.fullName ?? "").trim().length >= 2,
    Boolean(normalizeMobile(watchedValues.mobile ?? "")),
    (watchedValues.college ?? "").trim().length >= 2,
    Boolean(watchedValues.course),
    watchedValues.course !== "Other" || (watchedValues.courseOther ?? "").trim().length >= 2,
    Boolean(watchedValues.year),
    (watchedValues.city ?? "").trim().length >= 2,
    Boolean(watchedValues.state),
  ].filter(Boolean).length;
  const progressPct = Math.round((completedRequiredCount / 8) * 100);

  const executeSave = async (values: ProfilePayload, versionOverride?: number) => {
    setServerError(null);
    setRateLimitSecs(null);

    const versionToSend = versionOverride ?? expectedVersion;
    const wasOnboarding = !profile?.profile_completed;

    try {
      const result = await runSaveProfile({
        data: {
          ...values,
          expectedVersion: versionToSend,
        },
      });

      if (!result.ok) {
        if (result.code === "VERSION_CONFLICT") {
          setPendingSubmit(values);
          setConflictLatest(result.latest);
          return;
        }
        if (result.code === "RATE_LIMITED") {
          setRateLimitSecs(result.retryAfterSeconds);
          setServerError(mapErrorToUi(result));
          return;
        }
        if (result.code === "VALIDATION_ERROR" && result.fieldErrors) {
          for (const [key, msg] of Object.entries(result.fieldErrors)) {
            if (FIELD_ORDER.includes(key as keyof ProfileInput)) {
              setError(key as keyof ProfileInput, { message: msg });
            }
          }
        }
        setServerError(mapErrorToUi(result));
        return;
      }

      setProfile(result.profile);
      setExpectedVersion(result.profile.profile_version);
      setConflictLatest(null);
      setPendingSubmit(null);
      reset(profileToFormValues(result.profile));
      toast.success(uiMessages.profile.savedToast);

      if (wasOnboarding && result.profile.profile_completed) {
        setOnboardingComplete(true);
      }
    } catch (err) {
      setServerError(
        mapErrorToUi(err, {
          networkMessage: "Network issue while saving profile. Your entries are preserved — retry.",
          unknownMessage: "Could not save your profile right now. Please try again.",
        }),
      );
    }
  };

  const onInvalid = () => {
    for (const key of FIELD_ORDER) {
      if (errors[key]) {
        setFocus(key);
        break;
      }
    }
    errorSummaryRef.current?.focus();
  };

  if (loadState === "loading") {
    return (
      <div className="mx-auto max-w-3xl px-5 pb-16 pt-32 text-center text-muted-foreground">
        Loading your participant profile…
      </div>
    );
  }

  if (loadState === "error" || !profile) {
    return (
      <div className="mx-auto max-w-xl px-5 pb-16 pt-32 text-center">
        <div className="glass rounded-2xl border border-destructive/40 p-8">
          <h1 className="font-display text-2xl font-bold">Could not load profile</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Check your connection and retry loading your participant details.
          </p>
          <Button type="button" onClick={loadProfile} className="mt-5 min-h-11">
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Retry
          </Button>
        </div>
      </div>
    );
  }

  const isOnboarding = !profile.profile_completed;
  const errorEntries = FIELD_ORDER.map((key) => {
    const err = errors[key];
    return err?.message ? { field: key, message: err.message } : null;
  }).filter((item): item is { field: keyof ProfileInput; message: string } => Boolean(item));

  const nextSafeRoute = sanitizeReturnPath(search.returnTo, "/events");

  if (onboardingComplete) {
    return (
      <div className="mx-auto max-w-2xl px-5 pb-16 pt-32">
        <div className="glass glow-sky rounded-3xl border border-primary/40 p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden="true" />
          <p className="section-eyebrow mt-4">{profile.participant_code}</p>
          <h1 className="font-display mt-2 text-3xl font-bold">
            {uiMessages.profile.onboardingSuccessTitle}
          </h1>
          <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
            {uiMessages.profile.onboardingSuccessBody}
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Button
              type="button"
              variant="hero"
              size="lg"
              onClick={() => navigate({ to: nextSafeRoute })}
              className="min-h-12"
            >
              Continue <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button asChild variant="outline" size="lg" className="min-h-12">
              <Link to="/dashboard">Go to Dashboard</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-5 pb-16 pt-28 sm:pt-32">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-eyebrow">
            {isOnboarding ? uiMessages.profile.onboardingEyebrow : uiMessages.profile.editEyebrow}
          </p>
          <h1 className="font-display mt-2 text-3xl font-bold sm:text-4xl">
            {isOnboarding ? uiMessages.profile.onboardingHeading : uiMessages.profile.editHeading}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground sm:text-base">
            {isOnboarding ? uiMessages.profile.onboardingSubtitle : uiMessages.profile.editSubtitle}
          </p>
        </div>

        <Badge variant="outline" className="font-mono text-xs px-3 py-1.5 border-primary/40">
          {profile.participant_code}
        </Badge>
      </div>

      {isOnboarding && (
        <div className="glass mt-6 rounded-2xl border border-primary/25 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Profile completion</span>
            <span className="tabular-nums text-primary">{progressPct}%</span>
          </div>
          <Progress
            value={progressPct}
            aria-label="Profile completion progress"
            className="mt-2 h-2"
          />
        </div>
      )}

      <div className="mt-6">
        <AvatarUploader
          userId={user.id}
          fullName={watchedValues.fullName || profile.full_name}
          avatarUrl={profile.avatarUrl}
          onUploaded={(nextPath, nextSignedUrl) => {
            setProfile((prev) =>
              prev ? { ...prev, avatar_path: nextPath, avatarUrl: nextSignedUrl } : prev,
            );
          }}
        />
      </div>

      {submitCount > 0 && errorEntries.length > 0 && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          role="alert"
          aria-labelledby="profile-error-summary-heading"
          className="mt-6 rounded-2xl border border-destructive/50 bg-destructive/10 p-4 text-sm outline-none"
        >
          <p
            id="profile-error-summary-heading"
            className="flex items-center gap-2 font-semibold text-destructive"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Please fix {errorEntries.length} highlighted field{errorEntries.length > 1 ? "s" : ""}:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-foreground">
            {errorEntries.map((item) => (
              <li key={item.field}>
                <button
                  type="button"
                  onClick={() => setFocus(item.field)}
                  className="underline hover:text-primary text-left"
                >
                  {item.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="mt-6 flex items-start justify-between gap-3 rounded-2xl border border-destructive/50 bg-destructive/10 p-4 text-sm text-foreground"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <div>
              <p className="font-medium">{serverError.message}</p>
              {serverError.showContactLink && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Need help?{" "}
                  <Link to="/contact" className="underline hover:text-primary">
                    Contact the organisers
                  </Link>
                  .
                </p>
              )}
              {rateLimitSecs !== null && (
                <p className="mt-1 text-xs text-muted-foreground">
                  You can try saving again after {rateLimitSecs} seconds.
                </p>
              )}
            </div>
          </div>
          {serverError.canRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSubmitting}
              onClick={() => void handleSubmit((data) => executeSave(data), onInvalid)()}
              className="shrink-0"
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}

      <form
        onSubmit={handleSubmit((data) => executeSave(data), onInvalid)}
        noValidate
        className="glass mt-6 space-y-6 rounded-2xl border border-primary/25 p-5 sm:p-8"
      >
        {/* Read-only verified Google email */}
        <div className="space-y-1.5">
          <Label htmlFor="profile-email" className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            {uiMessages.profile.emailLabel}
          </Label>
          <Input
            id="profile-email"
            type="email"
            value={profile.email}
            readOnly
            disabled
            aria-describedby="profile-email-help"
            className="min-h-11 text-base opacity-80"
          />
          <p id="profile-email-help" className="text-xs text-muted-foreground">
            {uiMessages.profile.emailHelper}
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          {/* Full Name */}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="profile-fullName">
              Full name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="profile-fullName"
              type="text"
              autoComplete="name"
              placeholder="e.g. Aarav Kumar Sharma"
              aria-invalid={Boolean(errors.fullName)}
              aria-describedby="profile-fullName-help profile-fullName-err"
              className="min-h-11 text-base"
              {...register("fullName")}
            />
            <p id="profile-fullName-help" className="text-xs text-muted-foreground">
              Letters only (English or Hindi/regional scripts); appears on your festival
              certificate.
            </p>
            {errors.fullName && (
              <p id="profile-fullName-err" className="text-xs font-medium text-destructive">
                {errors.fullName.message}
              </p>
            )}
          </div>

          {/* Mobile */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-mobile">
              Mobile number <span className="text-destructive">*</span>
            </Label>
            <div className="flex items-stretch">
              <span className="inline-flex min-h-11 items-center rounded-l-md border border-r-0 border-input bg-secondary px-3 text-sm font-medium text-muted-foreground">
                +91
              </span>
              <Input
                id="profile-mobile"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="9810293847"
                aria-invalid={Boolean(errors.mobile)}
                aria-describedby="profile-mobile-help profile-mobile-err"
                className="min-h-11 rounded-l-none text-base"
                {...register("mobile", {
                  onBlur: (e) => {
                    const normalized = normalizeMobile(e.target.value);
                    if (normalized) {
                      setValue("mobile", normalized, { shouldValidate: true, shouldDirty: true });
                    }
                  },
                })}
              />
            </div>
            <p id="profile-mobile-help" className="text-xs text-muted-foreground">
              10-digit Indian mobile number (spaces or +91 auto-cleaned).
            </p>
            {errors.mobile && (
              <p id="profile-mobile-err" className="text-xs font-medium text-destructive">
                {errors.mobile.message}
              </p>
            )}
          </div>

          {/* Gender (optional) */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-gender">Gender (optional)</Label>
            <select
              id="profile-gender"
              aria-invalid={Boolean(errors.gender)}
              className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("gender")}
            >
              <option value="">Select (optional)</option>
              {GENDER_OPTIONS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
            {errors.gender && (
              <p className="text-xs font-medium text-destructive">{errors.gender.message}</p>
            )}
          </div>

          {/* College */}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="profile-college">
              College / Institution <span className="text-destructive">*</span>
            </Label>
            <Input
              id="profile-college"
              type="text"
              autoComplete="organization"
              list={collegeListId}
              placeholder="e.g. Kashi Institute of Technology, Varanasi"
              aria-invalid={Boolean(errors.college)}
              aria-describedby="profile-college-err"
              className="min-h-11 text-base"
              {...register("college")}
            />
            <datalist id={collegeListId}>
              {SUGGESTED_COLLEGES.map((col) => (
                <option key={col} value={col} />
              ))}
            </datalist>
            {errors.college && (
              <p id="profile-college-err" className="text-xs font-medium text-destructive">
                {errors.college.message}
              </p>
            )}
          </div>

          {/* Department / Course */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-course">
              Department / Course <span className="text-destructive">*</span>
            </Label>
            <select
              id="profile-course"
              aria-invalid={Boolean(errors.course)}
              className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("course")}
            >
              {COURSE_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {errors.course && (
              <p className="text-xs font-medium text-destructive">{errors.course.message}</p>
            )}
          </div>

          {/* Year */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-year">
              Academic Year <span className="text-destructive">*</span>
            </Label>
            <select
              id="profile-year"
              aria-invalid={Boolean(errors.year)}
              className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("year")}
            >
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            {errors.year && (
              <p className="text-xs font-medium text-destructive">{errors.year.message}</p>
            )}
          </div>

          {/* Semester */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-semester">Semester</Label>
            <select
              id="profile-semester"
              aria-invalid={Boolean(errors.semester)}
              className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("semester")}
            >
              <option value="">Select semester</option>
              {SEMESTER_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {errors.semester && (
              <p className="text-xs font-medium text-destructive">{errors.semester.message}</p>
            )}
          </div>

          {/* Roll No */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-rollNo">Roll Number</Label>
            <Input
              id="profile-rollNo"
              type="text"
              placeholder="e.g. 2304280100045"
              aria-invalid={Boolean(errors.rollNo)}
              aria-describedby="profile-rollNo-err"
              className="min-h-11 text-base"
              {...register("rollNo")}
            />
            {errors.rollNo && (
              <p id="profile-rollNo-err" className="text-xs font-medium text-destructive">
                {errors.rollNo.message}
              </p>
            )}
          </div>

          {/* Course Other (conditional) */}
          {watchedCourse === "Other" && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="profile-courseOther">
                Specify your course <span className="text-destructive">*</span>
              </Label>
              <Input
                id="profile-courseOther"
                type="text"
                placeholder="e.g. B.Arch, LLB"
                aria-invalid={Boolean(errors.courseOther)}
                aria-describedby="profile-courseOther-err"
                className="min-h-11 text-base"
                {...register("courseOther")}
              />
              {errors.courseOther && (
                <p id="profile-courseOther-err" className="text-xs font-medium text-destructive">
                  {errors.courseOther.message}
                </p>
              )}
            </div>
          )}

          {/* Branch (optional) */}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="profile-branch">Branch / Specialization (optional)</Label>
            <Input
              id="profile-branch"
              type="text"
              list={branchListId}
              placeholder="e.g. Computer Science & Engineering, AI & ML"
              aria-invalid={Boolean(errors.branch)}
              aria-describedby="profile-branch-err"
              className="min-h-11 text-base"
              {...register("branch")}
            />
            <datalist id={branchListId}>
              {SUGGESTED_BRANCHES.map((br) => (
                <option key={br} value={br} />
              ))}
            </datalist>
            {errors.branch && (
              <p id="profile-branch-err" className="text-xs font-medium text-destructive">
                {errors.branch.message}
              </p>
            )}
          </div>

          {/* City */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-city">
              City <span className="text-destructive">*</span>
            </Label>
            <Input
              id="profile-city"
              type="text"
              autoComplete="address-level2"
              placeholder="e.g. Varanasi"
              aria-invalid={Boolean(errors.city)}
              aria-describedby="profile-city-err"
              className="min-h-11 text-base"
              {...register("city")}
            />
            {errors.city && (
              <p id="profile-city-err" className="text-xs font-medium text-destructive">
                {errors.city.message}
              </p>
            )}
          </div>

          {/* State */}
          <div className="space-y-1.5">
            <Label htmlFor="profile-state">
              State / Union Territory <span className="text-destructive">*</span>
            </Label>
            <select
              id="profile-state"
              autoComplete="address-level1"
              aria-invalid={Boolean(errors.state)}
              className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("state")}
            >
              {INDIAN_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            {errors.state && (
              <p className="text-xs font-medium text-destructive">{errors.state.message}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-5">
          <Button asChild variant="ghost" className="min-h-11">
            <Link to="/dashboard">Back to dashboard</Link>
          </Button>
          <Button
            type="submit"
            variant="hero"
            size="lg"
            disabled={isSubmitting}
            className="min-h-12 px-8"
          >
            {isSubmitting ? uiMessages.profile.savingButton : uiMessages.profile.saveButton}
          </Button>
        </div>
      </form>

      {/* Optimistic Concurrency Conflict Resolution Dialog */}
      <AlertDialog
        open={Boolean(conflictLatest)}
        onOpenChange={(open) => {
          if (!open) setConflictLatest(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uiMessages.profile.conflictTitle}</AlertDialogTitle>
            <AlertDialogDescription>{uiMessages.profile.conflictBody}</AlertDialogDescription>
          </AlertDialogHeader>
          {conflictLatest && (
            <div className="rounded-xl border border-border bg-secondary/40 p-3 text-xs space-y-1">
              <p>
                <strong>Latest saved name:</strong> {conflictLatest.full_name || "—"}
              </p>
              <p>
                <strong>College:</strong> {conflictLatest.college || "—"}
              </p>
              <p>
                <strong>Course / City:</strong> {conflictLatest.course || "—"} ·{" "}
                {conflictLatest.city || "—"}
              </p>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                if (conflictLatest) {
                  setProfile(conflictLatest);
                  setExpectedVersion(conflictLatest.profile_version);
                  reset(profileToFormValues(conflictLatest));
                  setConflictLatest(null);
                  setPendingSubmit(null);
                }
              }}
            >
              {uiMessages.profile.conflictUseLatest}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (conflictLatest && pendingSubmit) {
                  const latestVer = conflictLatest.profile_version;
                  setExpectedVersion(latestVer);
                  setConflictLatest(null);
                  void executeSave(pendingSubmit, latestVer);
                }
              }}
            >
              {uiMessages.profile.conflictOverwrite}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
