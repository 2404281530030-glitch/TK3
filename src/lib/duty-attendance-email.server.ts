import { formatKolkataDateTime } from "@/lib/date-utils";

export interface TeacherEmailAttendanceRecord {
  fullName: string;
  rollNo: string;
  department: string;
  branch: string;
  year: string;
  semester: string;
  eventTitle: string;
  dutyRoleLabel: string;
  markedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  locationLabel: string;
}

export function escapeEmailHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildGoogleMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildTeacherAttendanceEmailBodies(params: {
  teacherName: string;
  subject: string;
  message: string;
  records: readonly TeacherEmailAttendanceRecord[];
}): { html: string; text: string } {
  const greeting = params.teacherName.trim()
    ? `Respected ${params.teacherName.trim()},`
    : "Respected Sir / Ma'am,";

  const rowsHtml = params.records
    .map((r, idx) => {
      const deptBranch = r.branch ? `${r.department} (${r.branch})` : r.department;
      const yearSem = [r.year, r.semester].filter(Boolean).join(" / ");
      const timeIst = formatKolkataDateTime(r.markedAt);
      const mapUrl = buildGoogleMapsPinUrl(r.latitude, r.longitude);
      const coords = `${r.latitude.toFixed(5)}, ${r.longitude.toFixed(5)}${
        r.accuracyMeters != null ? ` (±${Math.round(r.accuracyMeters)}m)` : ""
      }`;
      const locDisplay = r.locationLabel ? `${r.locationLabel} (${coords})` : coords;

      return `
        <tr>
          <td style="padding:8px;border:1px solid #d4d4d8;">${idx + 1}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;font-weight:600;">${escapeEmailHtml(r.fullName)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;font-family:monospace;">${escapeEmailHtml(r.rollNo)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;">${escapeEmailHtml(deptBranch)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;">${escapeEmailHtml(yearSem)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;">${escapeEmailHtml(r.eventTitle)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;">${escapeEmailHtml(timeIst)}</td>
          <td style="padding:8px;border:1px solid #d4d4d8;">
            <a href="${escapeEmailHtml(mapUrl)}" target="_blank" rel="noreferrer">${escapeEmailHtml(locDisplay)}</a>
          </td>
        </tr>
      `.trim();
    })
    .join("");

  const safeParagraphs = params.message
    .trim()
    .split(/\r?\n+/)
    .map((line) => `<p style="margin:0 0 10px 0;line-height:1.5;">${escapeEmailHtml(line)}</p>`)
    .join("");

  const html = `
<!DOCTYPE html>
<html lang="en">
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;background:#ffffff;padding:16px;">
    <div style="max-width:860px;margin:0 auto;">
      <p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#0284c7;font-weight:700;margin:0 0 6px 0;">
        Techkriti 3.0 · Kashi Institute of Technology
      </p>
      <h2 style="margin:0 0 14px 0;font-size:18px;color:#09090b;">${escapeEmailHtml(params.subject)}</h2>
      <p style="margin:0 0 10px 0;">${escapeEmailHtml(greeting)}</p>
      ${safeParagraphs}
      <p style="margin:14px 0 8px 0;font-size:13px;color:#3f3f46;">
        Verified coordinator/volunteer duty attendance records (${params.records.length}):
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;text-align:left;">
        <thead>
          <tr style="background:#f4f4f5;">
            <th style="padding:8px;border:1px solid #d4d4d8;">#</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Student Name</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Roll No</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Department / Branch</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Year / Sem</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Event / Duty</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Marked Time (IST)</th>
            <th style="padding:8px;border:1px solid #d4d4d8;">Geo-Tag Location</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <p style="margin:16px 0 0 0;font-size:12px;color:#52525b;">
        Issued via Techkriti 3.0 Organising Committee Admin Console (live camera selfie &amp; GPS verification on record).
      </p>
    </div>
  </body>
</html>
  `.trim();

  const textRows = params.records
    .map((r, idx) => {
      const deptBranch = r.branch ? `${r.department} (${r.branch})` : r.department;
      const yearSem = [r.year, r.semester].filter(Boolean).join(" / ");
      const timeIst = formatKolkataDateTime(r.markedAt);
      const mapUrl = buildGoogleMapsPinUrl(r.latitude, r.longitude);
      return `${idx + 1}. ${r.fullName} | Roll: ${r.rollNo} | ${deptBranch} | ${yearSem} | ${r.eventTitle} | ${timeIst} | Map: ${mapUrl}`;
    })
    .join("\n");

  const text = [
    "Techkriti 3.0 — Kashi Institute of Technology",
    params.subject,
    "",
    greeting,
    params.message.trim(),
    "",
    `Verified Duty Attendance Records (${params.records.length}):`,
    textRows,
    "",
    "Issued via Techkriti 3.0 Organising Committee Admin Console.",
  ].join("\n");

  return { html, text };
}
