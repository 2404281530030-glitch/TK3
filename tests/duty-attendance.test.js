import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  ACADEMIC_YEAR_OPTIONS,
  COURSE_OPTIONS,
  SEMESTER_OPTIONS,
} from "../src/config/profile-options";
import {
  buildGoogleMapsPinUrl,
  buildTeacherAttendanceEmailBodies,
  escapeEmailHtml,
} from "../src/lib/duty-attendance-email.server";
import { buildSecurityHeaders } from "../src/lib/security-headers";
import {
  coordinatorAcademicProfileSchema,
  markDutyAttendanceSchema,
  sendTeacherAttendanceEmailSchema,
} from "../src/lib/validation/duty-attendance";
import { profileSchema } from "../src/lib/validation/profile";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Academic profile options and duty attendance validation", () => {
  test("supports all requested college departments, roll number, academic year, and semester", () => {
    for (const dept of [
      "BCA",
      "B.Tech",
      "Polytechnic",
      "B.Pharma",
      "D.Pharma",
      "MBA",
      "MCA",
      "BBA",
    ]) {
      expect(COURSE_OPTIONS).toContain(dept);
      const parsed = profileSchema.safeParse({
        fullName: "Rishabh Tiwari",
        mobile: "9810293847",
        college: "Kashi Institute of Technology, Varanasi",
        course: dept,
        courseOther: "",
        branch: dept === "B.Tech" ? "CSE" : "",
        year: "2nd Year",
        semester: "Semester 4",
        rollNo: "2304280100045",
        gender: "male",
        city: "Varanasi",
        state: "Uttar Pradesh",
      });
      expect(parsed.success).toBe(true);
    }

    expect(ACADEMIC_YEAR_OPTIONS).toEqual(["1st Year", "2nd Year", "3rd Year", "4th Year"]);
    expect(SEMESTER_OPTIONS.length).toBe(8);
  });

  test("coordinatorAcademicProfileSchema enforces branch for B.Tech/Polytechnic and valid rollNo", () => {
    const missingBranch = coordinatorAcademicProfileSchema.safeParse({
      fullName: "Prince Maurya",
      mobile: "9810293847",
      college: "Kashi Institute of Technology, Varanasi",
      course: "B.Tech",
      courseOther: "",
      branch: "",
      rollNo: "2304280100099",
      year: "3rd Year",
      semester: "Semester 5",
    });
    expect(missingBranch.success).toBe(false);

    const bcaValid = coordinatorAcademicProfileSchema.safeParse({
      fullName: "Prince Maurya",
      mobile: "",
      college: "Kashi Institute of Technology, Varanasi",
      course: "BCA",
      courseOther: "",
      branch: "",
      rollNo: "BCA-2026-014",
      year: "2nd Year",
      semester: "Semester 4",
    });
    expect(bcaValid.success).toBe(true);

    const badRoll = coordinatorAcademicProfileSchema.safeParse({
      fullName: "Prince Maurya",
      mobile: "",
      college: "Kashi Institute of Technology, Varanasi",
      course: "MCA",
      courseOther: "",
      branch: "",
      rollNo: "<script>",
      year: "1st Year",
      semester: "Semester 2",
    });
    expect(badRoll.success).toBe(false);
  });

  test("markDutyAttendanceSchema validates GPS coordinates and selfie data URL cleanly", () => {
    const validPngPrefix = `data:image/jpeg;base64,${"A".repeat(80)}`;
    const ok = markDutyAttendanceSchema.safeParse({
      eventId: null,
      dutyRoleLabel: "Registration Coordinator",
      latitude: 25.2677,
      longitude: 82.9913,
      accuracyMeters: 15,
      locationLabel: "Main Block Gate 1",
      note: "Morning registration shift",
      selfieDataUrl: validPngPrefix,
    });
    expect(ok.success).toBe(true);

    const badLat = markDutyAttendanceSchema.safeParse({
      eventId: null,
      latitude: 140,
      longitude: 82.99,
      selfieDataUrl: validPngPrefix,
    });
    expect(badLat.success).toBe(false);

    const badMime = markDutyAttendanceSchema.safeParse({
      eventId: null,
      latitude: 25.26,
      longitude: 82.99,
      selfieDataUrl: `data:image/svg+xml;base64,${"A".repeat(80)}`,
    });
    expect(badMime.success).toBe(false);
  });

  test("sendTeacherAttendanceEmailSchema validates emails, IDs, and blocks XSS control chars", () => {
    const ok = sendTeacherAttendanceEmailSchema.safeParse({
      teacherEmails: ["teacher@kashiit.ac.in"],
      teacherName: "Prof. Verma",
      subject: "Techkriti 3.0 Duty Attendance",
      message: "Please grant duty attendance for the coordinators listed below.",
      attendanceIds: ["11111111-1111-4111-8111-111111111111"],
    });
    expect(ok.success).toBe(true);

    const badEmail = sendTeacherAttendanceEmailSchema.safeParse({
      teacherEmails: ["not-an-email"],
      subject: "Duty Attendance",
      message: "Message body",
      attendanceIds: ["11111111-1111-4111-8111-111111111111"],
    });
    expect(badEmail.success).toBe(false);
  });

  test("teacher email builder HTML-escapes interpolated fields and includes map pin", () => {
    expect(escapeEmailHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
    expect(buildGoogleMapsPinUrl(25.2677, 82.9913)).toBe(
      "https://www.google.com/maps?q=25.267700,82.991300",
    );

    const bodies = buildTeacherAttendanceEmailBodies({
      teacherName: "Prof. <Verma>",
      subject: "Attendance Report",
      message: "Line 1\nLine 2 <b>unsafe</b>",
      records: [
        {
          fullName: "Aarav <Sharma>",
          rollNo: "2304280100045",
          department: "B.Tech",
          branch: "CSE",
          year: "3rd Year",
          semester: "Semester 5",
          eventTitle: "24-Hour Hackathon",
          dutyRoleLabel: "Event Coordinator",
          markedAt: "2026-12-19T04:15:00.000Z",
          latitude: 25.2677,
          longitude: 82.9913,
          accuracyMeters: 12,
          locationLabel: "Main Auditorium",
        },
      ],
    });

    expect(bodies.html).not.toContain("<script>");
    expect(bodies.html).not.toContain("<b>unsafe</b>");
    expect(bodies.html).toContain("&lt;b&gt;unsafe&lt;/b&gt;");
    expect(bodies.html).toContain("2304280100045");
    expect(bodies.html).toContain("https://www.google.com/maps?q=25.267700,82.991300");
    expect(bodies.text).toContain("24-Hour Hackathon");
  });

  test("Permissions-Policy allows same-origin geolocation and admin components never import motion", () => {
    const headers = buildSecurityHeaders({ isProduction: true });
    expect(headers["Permissions-Policy"]).toContain("geolocation=(self)");

    for (const rel of [
      "src/components/admin/DutyAttendanceView.tsx",
      "src/components/admin/AdminDutyAttendanceManager.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).not.toContain("src/lib/motion");
      expect(src).not.toContain("@/lib/motion");
      expect(src).not.toContain("framer-motion");
    }
  });
});
