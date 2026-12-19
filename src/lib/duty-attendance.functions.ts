import { createServerFn } from "@tanstack/react-start";
import { attachAdminAuth, requireAdminAuth } from "@/lib/admin-auth-middleware";
import { formatKolkataDateTime, getKolkataDateKey } from "@/lib/date-utils";
import { AppError, getRateLimitRetryAfter } from "@/lib/errors";
import { detectImageSignature } from "@/lib/file-signature";
import { getServerEnv } from "@/lib/server-env";
import {
  coordinatorAcademicProfileSchema,
  listDutyAttendanceFilterSchema,
  markDutyAttendanceSchema,
  sendTeacherAttendanceEmailSchema,
} from "@/lib/validation/duty-attendance";

const DUTY_SELFIES_BUCKET = "duty-selfies";
const MAX_SELFIE_BYTES = 950_000;
const SIGNED_SELFIE_TTL_SEC = 900; // 15 min short-lived private view URL

export interface CoordinatorAcademicProfileDto {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  college: string;
  course: string;
  courseOther: string;
  branch: string;
  rollNo: string;
  year: string;
  semester: string;
  profileReady: boolean;
}

export interface DutyAttendanceRowDto {
  id: string;
  userId: string;
  eventId: string | null;
  eventTitle: string;
  dutyRoleLabel: string;
  fullName: string;
  email: string;
  phone: string;
  college: string;
  department: string;
  branch: string;
  rollNo: string;
  year: string;
  semester: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  locationLabel: string;
  selfieUrl: string | null;
  note: string;
  markedAt: string;
}

export interface AssignedEventOptionDto {
  id: string;
  title: string;
  slug: string;
}

export interface TeacherDispatchRowDto {
  id: string;
  teacherEmails: string[];
  teacherName: string;
  subject: string;
  recordCount: number;
  deliveryStatus: string;
  providerError: string | null;
  createdAt: string;
}

type DynTable = {
  from: (t: string) => {
    select: (cols: string) => {
      eq: (
        c: string,
        v: unknown,
      ) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null;
          error: { message: string } | null;
        }>;
        order: (
          c2: string,
          opts: { ascending: boolean },
        ) => {
          limit: (n: number) => Promise<{
            data: Record<string, unknown>[] | null;
            error: { message: string } | null;
          }>;
        };
      };
      in: (
        c: string,
        vals: unknown[],
      ) => {
        order: (
          c2: string,
          opts: { ascending: boolean },
        ) => Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>;
      };
      order: (
        c: string,
        opts: { ascending: boolean },
      ) => {
        limit: (
          n: number,
        ) => Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>;
      };
    };
    insert: (row: Record<string, unknown>) => {
      select: (cols: string) => {
        single: () => Promise<{
          data: Record<string, unknown> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
};

function asDyn(client: unknown): DynTable {
  return client as DynTable;
}

function isAdminDutyViewer(roles: readonly string[], permissions: readonly string[]): boolean {
  if (
    roles.some((r) =>
      ["super_admin", "admin", "event_manager", "team_manager", "viewer"].includes(r),
    )
  ) {
    return true;
  }
  return permissions.includes("dashboard.view") || permissions.includes("coordinators.manage");
}

function canMarkDutyAttendance(roles: readonly string[], permissions: readonly string[]): boolean {
  return (
    roles.includes("coordinator") ||
    roles.includes("admin") ||
    roles.includes("super_admin") ||
    permissions.includes("attendance.mark")
  );
}

function toAcademicProfileDto(
  row: Record<string, unknown> | null,
  fallback: {
    userId: string;
    fullName?: string;
    email?: string;
    phone?: string;
  },
): CoordinatorAcademicProfileDto {
  const course = String(row?.["course"] ?? "").trim();
  const branch = String(row?.["branch"] ?? "").trim();
  const rollNo = String(row?.["roll_no"] ?? "").trim();
  const year = String(row?.["year"] ?? "").trim();
  const semester = String(row?.["semester"] ?? "").trim();
  const fullName = String(row?.["full_name"] ?? fallback.fullName ?? "").trim();
  const college = String(row?.["college"] ?? "").trim();

  return {
    userId: fallback.userId,
    fullName,
    email: String(row?.["email"] ?? fallback.email ?? "").trim(),
    phone: String(row?.["phone"] ?? fallback.phone ?? "").trim(),
    college,
    course,
    courseOther: String(row?.["course_other"] ?? "").trim(),
    branch,
    rollNo,
    year,
    semester,
    profileReady: Boolean(
      fullName.length >= 2 &&
      college.length >= 2 &&
      course.length >= 2 &&
      rollNo.length >= 2 &&
      year.length >= 2 &&
      semester.length >= 2,
    ),
  };
}

async function signSelfiePath(
  supabaseAdmin: unknown,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return null;
  const storage = (
    supabaseAdmin as {
      storage: {
        from: (b: string) => {
          createSignedUrl: (
            p: string,
            ttl: number,
          ) => Promise<{ data: { signedUrl: string } | null; error: unknown }>;
        };
      };
    }
  ).storage;
  const { data, error } = await storage
    .from(DUTY_SELFIES_BUCKET)
    .createSignedUrl(path, SIGNED_SELFIE_TTL_SEC);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

function mapAttendanceRow(
  row: Record<string, unknown>,
  selfieUrl: string | null,
): DutyAttendanceRowDto {
  return {
    id: String(row["id"]),
    userId: String(row["user_id"]),
    eventId: row["event_id"] ? String(row["event_id"]) : null,
    eventTitle: String(row["event_title"] ?? "Registration Desk / General Duty"),
    dutyRoleLabel: String(row["duty_role_label"] ?? "Coordinator Duty"),
    fullName: String(row["full_name"] ?? ""),
    email: String(row["email"] ?? ""),
    phone: String(row["phone"] ?? ""),
    college: String(row["college"] ?? ""),
    department: String(row["department"] ?? ""),
    branch: String(row["branch"] ?? ""),
    rollNo: String(row["roll_no"] ?? ""),
    year: String(row["year"] ?? ""),
    semester: String(row["semester"] ?? ""),
    latitude: Number(row["latitude"] ?? 0),
    longitude: Number(row["longitude"] ?? 0),
    accuracyMeters: row["accuracy_meters"] == null ? null : Number(row["accuracy_meters"]),
    locationLabel: String(row["location_label"] ?? ""),
    selfieUrl,
    note: String(row["note"] ?? ""),
    markedAt: String(row["marked_at"] ?? row["created_at"] ?? ""),
  };
}

export const getMyDutyAttendanceState = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .handler(async ({ context }) => {
    if (!canMarkDutyAttendance(context.roles, context.permissions)) {
      throw new AppError("UNAUTHENTICATED", "You do not have permission for duty attendance.", 403);
    }

    const db = asDyn(context.supabaseAdmin);
    const [partRes, coordRes, myLogsRes] = await Promise.all([
      db
        .from("participants")
        .select(
          "user_id, full_name, email, phone, college, course, course_other, branch, roll_no, year, semester",
        )
        .eq("user_id", context.adminUserId)
        .maybeSingle(),
      db
        .from("coordinators")
        .select("id, full_name, email, phone, status, notes")
        .eq("user_id", context.adminUserId)
        .maybeSingle(),
      db
        .from("coordinator_duty_attendance")
        .select(
          "id, user_id, event_id, event_title, duty_role_label, full_name, email, phone, college, department, branch, roll_no, year, semester, latitude, longitude, accuracy_meters, location_label, selfie_path, note, marked_at",
        )
        .eq("user_id", context.adminUserId)
        .order("marked_at", { ascending: false })
        .limit(40),
    ]);

    const coordId = coordRes.data?.["id"] ? String(coordRes.data["id"]) : null;
    let assignedEvents: AssignedEventOptionDto[] = [];

    if (coordId) {
      const assignRes = await (
        context.supabaseAdmin as unknown as {
          from: (t: string) => {
            select: (c: string) => {
              eq: (k: string, v: string) => Promise<{ data: Array<{ event_id: string }> | null }>;
            };
          };
        }
      )
        .from("coordinator_events")
        .select("event_id")
        .eq("coordinator_id", coordId);

      const evIds = (assignRes.data ?? []).map((r) => r.event_id).filter(Boolean);
      if (evIds.length > 0) {
        const evRes = await (
          context.supabaseAdmin as unknown as {
            from: (t: string) => {
              select: (c: string) => {
                in: (
                  k: string,
                  v: string[],
                ) => {
                  order: (
                    o: string,
                    opts: { ascending: boolean },
                  ) => Promise<{
                    data: Array<{ id: string; title: string; slug: string }> | null;
                  }>;
                };
              };
            };
          }
        )
          .from("events")
          .select("id, title, slug")
          .in("id", evIds)
          .order("sort_order", { ascending: true });
        assignedEvents = (evRes.data ?? []).map((e) => ({
          id: e.id,
          title: e.title,
          slug: e.slug,
        }));
      }
    } else if (isAdminDutyViewer(context.roles, context.permissions)) {
      const evRes = await db
        .from("events")
        .select("id, title, slug")
        .order("sort_order", { ascending: true })
        .limit(40);
      assignedEvents = (evRes.data ?? []).map((e) => ({
        id: String(e["id"]),
        title: String(e["title"]),
        slug: String(e["slug"]),
      }));
    }

    const rawLogs = myLogsRes.data ?? [];
    const logs = await Promise.all(
      rawLogs.map(async (row) =>
        mapAttendanceRow(
          row,
          await signSelfiePath(context.supabaseAdmin, row["selfie_path"] as string | undefined),
        ),
      ),
    );

    const profile = toAcademicProfileDto(partRes.data, {
      userId: context.adminUserId,
      fullName: coordRes.data?.["full_name"] ? String(coordRes.data["full_name"]) : "",
      email: coordRes.data?.["email"] ? String(coordRes.data["email"]) : "",
      phone: coordRes.data?.["phone"] ? String(coordRes.data["phone"]) : "",
    });

    return {
      ok: true as const,
      migrationRequired: Boolean(myLogsRes.error?.message?.includes("does not exist")),
      profile,
      assignedEvents,
      logs,
      dutyNote: coordRes.data?.["notes"] ? String(coordRes.data["notes"]) : "",
    };
  });

export const saveCoordinatorAcademicProfile = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => coordinatorAcademicProfileSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!canMarkDutyAttendance(context.roles, context.permissions)) {
      throw new AppError("UNAUTHENTICATED", "You do not have permission for this action.", 403);
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Check your academic profile fields.",
      };
    }

    const db = asDyn(context.supabaseAdmin);
    const rateRes = await db.rpc("check_rate_limit", {
      _key: `coord_profile_save:${context.adminUserId}`,
      _max: 20,
      _window_seconds: 600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Too many profile saves. Try again in ${retryAfter}s.`,
      };
    }

    const v = data.data;
    const rpcRes = await db.rpc("save_coordinator_duty_profile", {
      _user: context.adminUserId,
      _payload: {
        fullName: v.fullName,
        mobile: v.mobile,
        college: v.college,
        course: v.course,
        courseOther: v.course === "Other" ? v.courseOther : "",
        branch: v.branch,
        rollNo: v.rollNo,
        year: v.year,
        semester: v.semester,
      },
    });

    if (rpcRes.error) {
      return {
        ok: false as const,
        message: rpcRes.error.message || "Could not save coordinator academic profile.",
      };
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "coordinator.academic_profile_updated",
        table_name: "participants",
        record_id: context.adminUserId,
        changes: {
          course: v.course,
          branch: v.branch,
          roll_no: v.rollNo,
          year: v.year,
          semester: v.semester,
        },
      });
    } catch {
      // Non-blocking audit write
    }

    return {
      ok: true as const,
      message: "Academic profile saved. You can now mark selfie & geo-tagged duty attendance.",
    };
  });

export const markCoordinatorDutyAttendance = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => markDutyAttendanceSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!canMarkDutyAttendance(context.roles, context.permissions)) {
      throw new AppError(
        "UNAUTHENTICATED",
        "You do not have permission to mark duty attendance.",
        403,
      );
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Invalid selfie or location payload.",
      };
    }

    const db = asDyn(context.supabaseAdmin);
    const rateRes = await db.rpc("check_rate_limit", {
      _key: `duty_att_mark:${context.adminUserId}`,
      _max: 15,
      _window_seconds: 3600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Rate limit reached (15 attendance marks/hour). Try again in ${retryAfter}s.`,
      };
    }

    const v = data.data;
    const isAdminViewer = isAdminDutyViewer(context.roles, context.permissions);

    const [partRes, coordRes] = await Promise.all([
      db
        .from("participants")
        .select(
          "user_id, full_name, email, phone, college, course, course_other, branch, roll_no, year, semester",
        )
        .eq("user_id", context.adminUserId)
        .maybeSingle(),
      db
        .from("coordinators")
        .select("id, full_name, email, phone, status")
        .eq("user_id", context.adminUserId)
        .maybeSingle(),
    ]);

    if (!isAdminViewer && coordRes.data && coordRes.data["status"] !== "active") {
      return {
        ok: false as const,
        message: "Your coordinator account is currently disabled.",
      };
    }

    const profile = toAcademicProfileDto(partRes.data, {
      userId: context.adminUserId,
      fullName: coordRes.data?.["full_name"] ? String(coordRes.data["full_name"]) : "",
      email: coordRes.data?.["email"] ? String(coordRes.data["email"]) : "",
      phone: coordRes.data?.["phone"] ? String(coordRes.data["phone"]) : "",
    });

    if (!profile.profileReady) {
      return {
        ok: false as const,
        message:
          "Set your Department, Roll No, Year, and Semester profile before marking attendance.",
      };
    }

    const coordId = coordRes.data?.["id"] ? String(coordRes.data["id"]) : null;
    let resolvedEventTitle = "Registration Desk / General Duty";
    if (v.eventId) {
      const evRes = await db.from("events").select("id, title").eq("id", v.eventId).maybeSingle();
      if (!evRes.data) {
        return { ok: false as const, message: "Selected event was not found." };
      }
      if (!isAdminViewer && coordId) {
        const assignRes = await (
          context.supabaseAdmin as unknown as {
            from: (t: string) => {
              select: (c: string) => {
                eq: (
                  k: string,
                  val: string,
                ) => {
                  eq: (
                    k2: string,
                    val2: string,
                  ) => {
                    maybeSingle: () => Promise<{ data: { id: string } | null }>;
                  };
                };
              };
            };
          }
        )
          .from("coordinator_events")
          .select("id")
          .eq("coordinator_id", coordId)
          .eq("event_id", v.eventId)
          .maybeSingle();

        if (!assignRes.data) {
          return {
            ok: false as const,
            message: "You can only mark attendance for your assigned events or Registration Desk.",
          };
        }
      }
      resolvedEventTitle = String(evRes.data["title"] ?? resolvedEventTitle);
    }

    // Decode & verify real image bytes before saving privately
    const commaIdx = v.selfieDataUrl.indexOf(",");
    const base64Body = commaIdx >= 0 ? v.selfieDataUrl.slice(commaIdx + 1) : "";
    const bytes = Uint8Array.from(Buffer.from(base64Body, "base64"));
    if (bytes.byteLength < 64 || bytes.byteLength > MAX_SELFIE_BYTES) {
      return {
        ok: false as const,
        message: "Captured selfie size is invalid or exceeds 950 KB.",
      };
    }
    const detectedMime = detectImageSignature(bytes);
    if (!detectedMime) {
      return {
        ok: false as const,
        message: "Selfie must be a valid JPEG, PNG, or WebP camera image.",
      };
    }

    const ext =
      detectedMime === "image/png" ? "png" : detectedMime === "image/webp" ? "webp" : "jpg";
    const dateKey = getKolkataDateKey(new Date().toISOString());
    const selfiePath = `${context.adminUserId}/${dateKey}/${crypto.randomUUID()}.${ext}`;

    const storage = context.supabaseAdmin.storage.from(DUTY_SELFIES_BUCKET);
    const upRes = await storage.upload(selfiePath, bytes, {
      contentType: detectedMime,
      upsert: false,
    });
    if (upRes.error) {
      return {
        ok: false as const,
        message: "Could not upload selfie securely. Ensure migration 0032 is applied.",
      };
    }

    const effectiveDepartment =
      profile.course === "Other" && profile.courseOther ? profile.courseOther : profile.course;

    const insertRes = await db
      .from("coordinator_duty_attendance")
      .insert({
        user_id: context.adminUserId,
        coordinator_id: coordId,
        event_id: v.eventId,
        event_title: resolvedEventTitle,
        duty_role_label: v.dutyRoleLabel || "Coordinator Duty",
        full_name: profile.fullName,
        email: profile.email,
        phone: profile.phone,
        college: profile.college,
        department: effectiveDepartment,
        branch: profile.branch,
        roll_no: profile.rollNo,
        year: profile.year,
        semester: profile.semester,
        latitude: v.latitude,
        longitude: v.longitude,
        accuracy_meters: v.accuracyMeters,
        location_label: v.locationLabel,
        selfie_path: selfiePath,
        note: v.note,
      })
      .select(
        "id, user_id, event_id, event_title, duty_role_label, full_name, email, phone, college, department, branch, roll_no, year, semester, latitude, longitude, accuracy_meters, location_label, selfie_path, note, marked_at",
      )
      .single();

    if (insertRes.error || !insertRes.data) {
      await storage.remove([selfiePath]).catch(() => {});
      return {
        ok: false as const,
        message: insertRes.error?.message ?? "Could not record duty attendance.",
      };
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "coordinator.duty_attendance_marked",
        table_name: "coordinator_duty_attendance",
        record_id: String(insertRes.data["id"]),
        changes: {
          event_title: resolvedEventTitle,
          department: effectiveDepartment,
          roll_no: profile.rollNo,
          year: profile.year,
          semester: profile.semester,
        },
      });
    } catch {
      // Non-blocking audit log
    }

    const signedUrl = await signSelfiePath(context.supabaseAdmin, selfiePath);
    return {
      ok: true as const,
      message: `Duty attendance marked at ${formatKolkataDateTime(String(insertRes.data["marked_at"]))}.`,
      record: mapAttendanceRow(insertRes.data, signedUrl),
    };
  });

export const listCoordinatorDutyAttendanceAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => listDutyAttendanceFilterSchema.safeParse(raw ?? {}))
  .handler(async ({ data, context }) => {
    if (!isAdminDutyViewer(context.roles, context.permissions)) {
      throw new AppError("UNAUTHENTICATED", "Admin permission required.", 403);
    }

    const filters = data.success
      ? data.data
      : {
          department: "all",
          branch: "all",
          year: "all",
          semester: "all",
          eventId: "all",
          dateKey: "",
          q: "",
        };

    const db = asDyn(context.supabaseAdmin);
    const [attRes, dispRes] = await Promise.all([
      db
        .from("coordinator_duty_attendance")
        .select(
          "id, user_id, event_id, event_title, duty_role_label, full_name, email, phone, college, department, branch, roll_no, year, semester, latitude, longitude, accuracy_meters, location_label, selfie_path, note, marked_at",
        )
        .order("marked_at", { ascending: false })
        .limit(400),
      db
        .from("teacher_attendance_dispatches")
        .select(
          "id, teacher_emails, teacher_name, subject, record_count, delivery_status, provider_error, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(25),
    ]);

    if (attRes.error?.message?.includes("does not exist")) {
      return {
        ok: true as const,
        migrationRequired: true,
        emailProviderConfigured: Boolean(getServerEnv("RESEND_API_KEY")),
        rows: [] as DutyAttendanceRowDto[],
        dispatches: [] as TeacherDispatchRowDto[],
        facets: {
          departments: [] as string[],
          branches: [] as string[],
          years: [] as string[],
          semesters: [] as string[],
        },
      };
    }

    const allRaw = attRes.data ?? [];
    const departmentsSet = new Set<string>();
    const branchesSet = new Set<string>();
    const yearsSet = new Set<string>();
    const semestersSet = new Set<string>();

    for (const r of allRaw) {
      if (r["department"]) departmentsSet.add(String(r["department"]));
      if (r["branch"]) branchesSet.add(String(r["branch"]));
      if (r["year"]) yearsSet.add(String(r["year"]));
      if (r["semester"]) semestersSet.add(String(r["semester"]));
    }

    const q = filters.q.toLowerCase();
    const filteredRaw = allRaw.filter((r) => {
      if (
        filters.department !== "all" &&
        String(r["department"] ?? "").toLowerCase() !== filters.department.toLowerCase()
      ) {
        return false;
      }
      if (
        filters.branch !== "all" &&
        String(r["branch"] ?? "").toLowerCase() !== filters.branch.toLowerCase()
      ) {
        return false;
      }
      if (
        filters.year !== "all" &&
        String(r["year"] ?? "").toLowerCase() !== filters.year.toLowerCase()
      ) {
        return false;
      }
      if (
        filters.semester !== "all" &&
        String(r["semester"] ?? "").toLowerCase() !== filters.semester.toLowerCase()
      ) {
        return false;
      }
      if (filters.eventId !== "all") {
        if (filters.eventId === "__general__") {
          if (r["event_id"] !== null) return false;
        } else if (String(r["event_id"] ?? "") !== filters.eventId) {
          return false;
        }
      }
      if (filters.dateKey) {
        const istDate = getKolkataDateKey(String(r["marked_at"] ?? ""));
        if (istDate !== filters.dateKey) return false;
      }
      if (q) {
        const hay = [
          r["full_name"],
          r["email"],
          r["roll_no"],
          r["department"],
          r["branch"],
          r["event_title"],
          r["note"],
        ]
          .map((x) => String(x ?? "").toLowerCase())
          .join(" ");
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const rows = await Promise.all(
      filteredRaw
        .slice(0, 200)
        .map(async (r) =>
          mapAttendanceRow(
            r,
            await signSelfiePath(context.supabaseAdmin, r["selfie_path"] as string | undefined),
          ),
        ),
    );

    const dispatches: TeacherDispatchRowDto[] = (dispRes.data ?? []).map((d) => ({
      id: String(d["id"]),
      teacherEmails: Array.isArray(d["teacher_emails"]) ? d["teacher_emails"].map(String) : [],
      teacherName: String(d["teacher_name"] ?? ""),
      subject: String(d["subject"] ?? ""),
      recordCount: Number(d["record_count"] ?? 0),
      deliveryStatus: String(d["delivery_status"] ?? "queued"),
      providerError: d["provider_error"] ? String(d["provider_error"]) : null,
      createdAt: String(d["created_at"] ?? ""),
    }));

    return {
      ok: true as const,
      migrationRequired: false,
      emailProviderConfigured: Boolean(getServerEnv("RESEND_API_KEY")),
      rows,
      dispatches,
      facets: {
        departments: Array.from(departmentsSet).sort(),
        branches: Array.from(branchesSet).sort(),
        years: Array.from(yearsSet).sort(),
        semesters: Array.from(semestersSet).sort(),
      },
    };
  });

export const sendAttendanceToTeacherAdmin = createServerFn({ method: "POST" })
  .middleware([attachAdminAuth, requireAdminAuth])
  .inputValidator((raw: unknown) => sendTeacherAttendanceEmailSchema.safeParse(raw))
  .handler(async ({ data, context }) => {
    if (!isAdminDutyViewer(context.roles, context.permissions)) {
      throw new AppError("UNAUTHENTICATED", "Admin permission required.", 403);
    }
    if (!data.success) {
      return {
        ok: false as const,
        message: data.error.issues[0]?.message ?? "Check teacher email details.",
      };
    }

    const db = asDyn(context.supabaseAdmin);
    const rateRes = await db.rpc("check_rate_limit", {
      _key: `teacher_att_email:${context.adminUserId}`,
      _max: 15,
      _window_seconds: 3600,
    });
    const retryAfter = getRateLimitRetryAfter(rateRes);
    if (retryAfter !== null) {
      return {
        ok: false as const,
        message: `Rate limit reached (15 teacher reports/hour). Try again in ${retryAfter}s.`,
      };
    }

    const v = data.data;
    const uniqueIds = Array.from(new Set(v.attendanceIds));
    const uniqueEmails = Array.from(new Set(v.teacherEmails));

    // Authoritative server lookup of attendance rows (never trust client-submitted report text)
    const rowsRes = await db
      .from("coordinator_duty_attendance")
      .select(
        "id, full_name, roll_no, department, branch, year, semester, event_title, duty_role_label, marked_at, latitude, longitude, accuracy_meters, location_label",
      )
      .in("id", uniqueIds)
      .order("marked_at", { ascending: true });

    const serverRows = rowsRes.data ?? [];
    if (rowsRes.error || serverRows.length === 0) {
      return {
        ok: false as const,
        message: "No valid attendance records matched your selection.",
      };
    }

    const { buildTeacherAttendanceEmailBodies } =
      await import("@/lib/duty-attendance-email.server");
    const emailContent = buildTeacherAttendanceEmailBodies({
      teacherName: v.teacherName,
      subject: v.subject,
      message: v.message,
      records: serverRows.map((r) => ({
        fullName: String(r["full_name"] ?? ""),
        rollNo: String(r["roll_no"] ?? ""),
        department: String(r["department"] ?? ""),
        branch: String(r["branch"] ?? ""),
        year: String(r["year"] ?? ""),
        semester: String(r["semester"] ?? ""),
        eventTitle: String(r["event_title"] ?? "Registration Desk / General Duty"),
        dutyRoleLabel: String(r["duty_role_label"] ?? "Coordinator Duty"),
        markedAt: String(r["marked_at"] ?? ""),
        latitude: Number(r["latitude"] ?? 0),
        longitude: Number(r["longitude"] ?? 0),
        accuracyMeters: r["accuracy_meters"] == null ? null : Number(r["accuracy_meters"]),
        locationLabel: String(r["location_label"] ?? ""),
      })),
    });

    const resendKey = getServerEnv("RESEND_API_KEY");
    const fromEmail =
      getServerEnv("NOTIFICATION_FROM_EMAIL") ?? "Techkriti 3.0 <noreply@kashiit.ac.in>";

    let deliveryStatus: "sent" | "queued" | "failed" = resendKey ? "sent" : "queued";
    let providerError: string | null = resendKey ? null : "RESEND_API_KEY not configured";

    if (resendKey) {
      const mailResp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: fromEmail,
          to: uniqueEmails,
          subject: v.subject,
          html: emailContent.html,
          text: emailContent.text,
        }),
      });
      if (!mailResp.ok) {
        deliveryStatus = "failed";
        providerError = `Resend HTTP ${mailResp.status}`;
      }
    }

    const dispatchRes = await db
      .from("teacher_attendance_dispatches")
      .insert({
        sent_by: context.adminUserId,
        teacher_emails: uniqueEmails,
        teacher_name: v.teacherName,
        subject: v.subject,
        message: v.message,
        filters_snapshot: v.filtersSnapshot,
        attendance_ids: serverRows.map((r) => String(r["id"])),
        record_count: serverRows.length,
        delivery_status: deliveryStatus,
        provider_error: providerError,
      })
      .select("id")
      .single();

    if (dispatchRes.error) {
      return {
        ok: false as const,
        message: dispatchRes.error.message || "Could not record teacher attendance dispatch.",
      };
    }

    for (const email of uniqueEmails) {
      try {
        await db
          .from("notifications")
          .insert({
            user_id: context.adminUserId,
            channel: "email",
            template: "teacher_attendance_report",
            to_address: email,
            payload: {
              subject: v.subject,
              recordCount: serverRows.length,
              filtersSnapshot: v.filtersSnapshot,
            },
            status:
              deliveryStatus === "sent"
                ? "sent"
                : deliveryStatus === "failed"
                  ? "failed"
                  : "queued",
            sent_at: deliveryStatus === "sent" ? new Date().toISOString() : null,
            last_error: providerError ? providerError.slice(0, 280) : null,
          })
          .select("id")
          .single();
      } catch {
        // Secondary outbox mirror must not fail primary dispatch record
      }
    }

    try {
      await context.supabaseAdmin.from("audit_logs").insert({
        actor_id: context.adminUserId,
        action: "admin.teacher_attendance_dispatched",
        table_name: "teacher_attendance_dispatches",
        record_id: String(uniqueEmails[0] ?? "teacher"),
        changes: {
          recipient_count: uniqueEmails.length,
          record_count: serverRows.length,
          delivery_status: deliveryStatus,
        },
      });
    } catch {
      // Non-blocking audit log
    }

    if (deliveryStatus === "queued") {
      return {
        ok: true as const,
        deliveryStatus,
        textPreview: emailContent.text,
        message:
          "Attendance report saved to dispatch log, but RESEND_API_KEY is not configured yet on Cloudflare Secrets. Copy/Print the report below or configure RESEND_API_KEY to deliver live emails.",
      };
    }

    if (deliveryStatus === "failed") {
      return {
        ok: false as const,
        message: `Email delivery failed (${providerError}). Verify RESEND_API_KEY / domain verification on Cloudflare.`,
      };
    }

    return {
      ok: true as const,
      deliveryStatus,
      textPreview: emailContent.text,
      message: `Attendance report for ${serverRows.length} student${serverRows.length === 1 ? "" : "s"} sent to ${uniqueEmails.join(", ")}.`,
    };
  });
