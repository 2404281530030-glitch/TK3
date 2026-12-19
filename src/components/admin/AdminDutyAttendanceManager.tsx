import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Camera,
  CheckSquare,
  Download,
  ExternalLink,
  Mail,
  MapPin,
  Search,
  Send,
  Square,
} from "lucide-react";
import { toast } from "sonner";
import { ACADEMIC_YEAR_OPTIONS, COURSE_OPTIONS, SEMESTER_OPTIONS } from "@/config/profile-options";
import type { AdminEventMetaRecord } from "@/lib/admin-analytics";
import { downloadCsv } from "@/lib/csv";
import { formatKolkataDateTime, getKolkataDateKey } from "@/lib/date-utils";
import {
  listCoordinatorDutyAttendanceAdmin,
  sendAttendanceToTeacherAdmin,
  type DutyAttendanceRowDto,
  type TeacherDispatchRowDto,
} from "@/lib/duty-attendance.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function AdminDutyAttendanceManager({
  eventsMeta = [],
}: {
  eventsMeta?: readonly AdminEventMetaRecord[];
}) {
  const listFn = useServerFn(listCoordinatorDutyAttendanceAdmin);
  const sendEmailFn = useServerFn(sendAttendanceToTeacherAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [emailProviderConfigured, setEmailProviderConfigured] = useState(false);
  const [rows, setRows] = useState<DutyAttendanceRowDto[]>([]);
  const [dispatches, setDispatches] = useState<TeacherDispatchRowDto[]>([]);
  const [facets, setFacets] = useState<{
    departments: string[];
    branches: string[];
    years: string[];
    semesters: string[];
  }>({ departments: [], branches: [], years: [], semesters: [] });

  // Filters
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState("all");
  const [branch, setBranch] = useState("all");
  const [year, setYear] = useState("all");
  const [semester, setSemester] = useState("all");
  const [eventId, setEventId] = useState("all");
  const [dateKey, setDateKey] = useState("");

  // Selection & preview
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewRow, setPreviewRow] = useState<DutyAttendanceRowDto | null>(null);

  // Teacher email form
  const [teacherEmailsRaw, setTeacherEmailsRaw] = useState("");
  const [teacherName, setTeacherName] = useState("");
  const [emailSubject, setEmailSubject] = useState(
    `Techkriti 3.0 Coordinator Duty Attendance Report (${getKolkataDateKey(new Date().toISOString())})`,
  );
  const [emailMessage, setEmailMessage] = useState(
    "The following students served on official Techkriti 3.0 organising/coordinator duty with live geo-tagged selfie and timestamp verification. Kindly grant duty attendance for their missed classes.",
  );
  const [sendingEmail, setSendingEmail] = useState(false);
  const [lastPreviewText, setLastPreviewText] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn({
        data: { department, branch, year, semester, eventId, dateKey, q },
      });
      setMigrationRequired(res.migrationRequired);
      setEmailProviderConfigured(res.emailProviderConfigured);
      setRows(res.rows);
      setDispatches(res.dispatches);
      setFacets(res.facets);
      setSelectedIds(res.rows.map((r) => r.id));
    } catch {
      toast.error("Could not load coordinator duty attendance.");
    } finally {
      setLoading(false);
    }
  }, [listFn, department, branch, year, semester, eventId, dateKey, q]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedRows = useMemo(
    () => rows.filter((r) => selectedSet.has(r.id)),
    [rows, selectedSet],
  );

  const departmentChoices = useMemo(
    () => Array.from(new Set([...COURSE_OPTIONS, ...facets.departments])),
    [facets.departments],
  );
  const yearChoices = useMemo(
    () => Array.from(new Set([...ACADEMIC_YEAR_OPTIONS, ...facets.years])),
    [facets.years],
  );
  const semesterChoices = useMemo(
    () => Array.from(new Set([...SEMESTER_OPTIONS, ...facets.semesters])),
    [facets.semesters],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === rows.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(rows.map((r) => r.id));
    }
  };

  const exportCsv = () => {
    const target = selectedRows.length > 0 ? selectedRows : rows;
    downloadCsv(
      `techkriti-duty-attendance-${Date.now()}.csv`,
      target.map((r) => ({
        Name: r.fullName,
        Email: r.email,
        Phone: r.phone,
        RollNo: r.rollNo,
        Department: r.department,
        Branch: r.branch,
        Year: r.year,
        Semester: r.semester,
        College: r.college,
        EventOrDuty: r.eventTitle,
        DutyRole: r.dutyRoleLabel,
        MarkedAtIST: formatKolkataDateTime(r.markedAt),
        Latitude: r.latitude,
        Longitude: r.longitude,
        AccuracyMeters: r.accuracyMeters ?? "",
        LocationLabel: r.locationLabel,
        MapLink: `https://www.google.com/maps?q=${r.latitude},${r.longitude}`,
        Note: r.note,
      })),
    );
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = teacherEmailsRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (emails.length === 0) {
      toast.error("Enter at least one teacher email address.");
      return;
    }
    if (selectedRows.length === 0) {
      toast.error("Select at least one attendance entry from the table below.");
      return;
    }

    setSendingEmail(true);
    try {
      const res = await sendEmailFn({
        data: {
          teacherEmails: emails,
          teacherName,
          subject: emailSubject,
          message: emailMessage,
          attendanceIds: selectedRows.map((r) => r.id),
          filtersSnapshot: {
            department,
            branch,
            year,
            semester,
            eventId,
            dateKey: dateKey || "all",
          },
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      if (res.textPreview) {
        setLastPreviewText(res.textPreview);
      }
      await load();
    } catch {
      toast.error("Could not send attendance email right now.");
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <div
          role="alert"
          className="rounded-xl border border-amber/40 bg-amber/10 p-4 text-xs text-foreground"
        >
          Database migration <code>0032_academic_profile_and_duty_attendance.sql</code> is required
          before duty attendance data can be listed.
        </div>
      )}

      {/* Filter Bar */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="font-display text-base">
            Filter Coordinator &amp; Team Duty Attendance
          </CardTitle>
          <CardDescription>
            Filter by Department, Branch, Year, Semester, Event, or Date to review selfie + GPS
            entries and dispatch attendance reports to department teachers.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name, roll no, email, branch, note…"
                className="pl-9"
              />
            </div>
            <select
              aria-label="Filter by department"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Departments</option>
              {departmentChoices.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by branch"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Branches</option>
              {facets.branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by academic year"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Years</option>
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by semester"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Semesters</option>
              {semesterChoices.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by event"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Events &amp; Registration Desk</option>
              <option value="__general__">Registration Desk / General Duty</option>
              {eventsMeta.map((ev) =>
                ev.id ? (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ) : null,
              )}
            </select>
            <Input
              aria-label="Filter by IST date"
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span>
              Matching entries: <strong className="text-foreground">{rows.length}</strong> ·
              Selected for email: <strong className="text-foreground">{selectedRows.length}</strong>
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={toggleSelectAll}
                disabled={rows.length === 0}
              >
                {selectedIds.length === rows.length && rows.length > 0
                  ? "Unselect all"
                  : "Select all filtered"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={exportCsv}
                disabled={rows.length === 0}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
              {(q ||
                department !== "all" ||
                branch !== "all" ||
                year !== "all" ||
                semester !== "all" ||
                eventId !== "all" ||
                dateKey) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setQ("");
                    setDepartment("all");
                    setBranch("all");
                    setYear("all");
                    setSemester("all");
                    setEventId("all");
                    setDateKey("");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Send Attendance Email to Teacher */}
      <Card className="border-primary/25 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-primary" />
              Send Attendance Email to Teacher / HoD
            </span>
            <Badge
              variant={emailProviderConfigured ? "default" : "outline"}
              className="text-[10px]"
            >
              {emailProviderConfigured ? "Resend Email Live" : "Email Queue / Copy Mode"}
            </Badge>
          </CardTitle>
          <CardDescription>
            Write the teacher&apos;s email ID and message below. All selected students&apos; Roll
            Numbers, Department, Branch, Year, Semester, IST timestamps, and GPS map pins are
            included automatically from verified DB records.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSendEmail} className="space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="teacher-emails">
                  Teacher Email ID(s) * (comma-separated for multiple)
                </Label>
                <Input
                  id="teacher-emails"
                  required
                  value={teacherEmailsRaw}
                  onChange={(e) => setTeacherEmailsRaw(e.target.value)}
                  placeholder="teacher@kashiit.ac.in, hod.cse@kashiit.ac.in"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="teacher-name">Teacher Name (optional)</Label>
                <Input
                  id="teacher-name"
                  value={teacherName}
                  onChange={(e) => setTeacherName(e.target.value)}
                  placeholder="e.g. Prof. R. K. Verma"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="teacher-subject">Email Subject *</Label>
              <Input
                id="teacher-subject"
                required
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="teacher-message">Message to Teacher *</Label>
              <Textarea
                id="teacher-message"
                rows={3}
                required
                value={emailMessage}
                onChange={(e) => setEmailMessage(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={sendingEmail || selectedRows.length === 0}>
                <Send className="mr-1.5 h-4 w-4" />
                {sendingEmail
                  ? "Sending Report…"
                  : `Send Attendance Email (${selectedRows.length} selected)`}
              </Button>
              {lastPreviewText && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await window.navigator.clipboard.writeText(lastPreviewText);
                      toast.success("Formatted duty letter copied to clipboard.");
                    } catch {
                      toast.error("Could not copy report text.");
                    }
                  }}
                >
                  Copy Plain-Text Report
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Attendance Records Table */}
      <Card className="overflow-hidden border-border/80 bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                <th className="w-10 p-3">
                  <button
                    type="button"
                    aria-label="Toggle select all"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center"
                  >
                    {selectedIds.length === rows.length && rows.length > 0 ? (
                      <CheckSquare className="h-4 w-4 text-primary" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                </th>
                <th className="p-3">Selfie</th>
                <th className="p-3">Coordinator &amp; Roll No</th>
                <th className="p-3">Dept · Branch · Year · Sem</th>
                <th className="p-3">Event / Duty</th>
                <th className="p-3">IST Time &amp; Geo-Tag</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">
                    Loading duty attendance…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-muted-foreground">
                    <Camera className="mx-auto mb-2 h-7 w-7 opacity-50" />
                    No duty attendance records match the current filters.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isSelected = selectedSet.has(row.id);
                  return (
                    <tr key={row.id} className="border-b border-border/60 hover:bg-muted/35">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(row.id)}
                          aria-label={`Select ${row.fullName}`}
                        />
                      </td>
                      <td className="p-3">
                        {row.selfieUrl ? (
                          <button
                            type="button"
                            onClick={() => setPreviewRow(row)}
                            className="overflow-hidden rounded-lg border border-border transition-opacity hover:opacity-85"
                          >
                            <img
                              src={row.selfieUrl}
                              alt={`${row.fullName} selfie`}
                              className="h-12 w-12 object-cover"
                            />
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="font-medium">{row.fullName}</div>
                        <div className="font-mono text-xs text-primary">Roll: {row.rollNo}</div>
                        <div className="text-xs text-muted-foreground">{row.email}</div>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant="secondary">{row.department}</Badge>
                          {row.branch && <Badge variant="outline">{row.branch}</Badge>}
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          {row.year} · {row.semester}
                        </div>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="font-medium">{row.eventTitle}</div>
                        <div className="text-muted-foreground">{row.dutyRoleLabel}</div>
                        {row.note && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">{row.note}</div>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        <div className="font-medium">{formatKolkataDateTime(row.markedAt)}</div>
                        <a
                          href={`https://www.google.com/maps?q=${row.latitude},${row.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-flex items-center gap-1 text-primary underline"
                        >
                          <MapPin className="h-3 w-3" />
                          {row.locationLabel ||
                            `${row.latitude.toFixed(4)}, ${row.longitude.toFixed(4)}`}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Dispatch History */}
      {dispatches.length > 0 && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">
              Recent Teacher Email Dispatches ({dispatches.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border text-xs">
            {dispatches.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="mb-0 font-medium text-foreground">{d.subject}</p>
                  <p className="mb-0 text-muted-foreground">
                    To: {d.teacherEmails.join(", ")} · {d.recordCount} student(s) ·{" "}
                    {formatKolkataDateTime(d.createdAt)}
                  </p>
                </div>
                <Badge
                  variant={d.deliveryStatus === "sent" ? "default" : "outline"}
                  className="capitalize"
                >
                  {d.deliveryStatus}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Selfie Full Preview Modal */}
      {previewRow && (
        <Dialog open onOpenChange={(o) => !o && setPreviewRow(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{previewRow.fullName}</DialogTitle>
              <DialogDescription>
                Roll: {previewRow.rollNo} · {previewRow.department}
                {previewRow.branch ? ` (${previewRow.branch})` : ""} · {previewRow.year} /{" "}
                {previewRow.semester}
              </DialogDescription>
            </DialogHeader>
            {previewRow.selfieUrl && (
              <img
                src={previewRow.selfieUrl}
                alt={`${previewRow.fullName} selfie verification`}
                className="w-full rounded-xl border border-border object-cover"
              />
            )}
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="mb-0">
                <strong className="text-foreground">Event / Duty:</strong> {previewRow.eventTitle}
              </p>
              <p className="mb-0">
                <strong className="text-foreground">Timestamp:</strong>{" "}
                {formatKolkataDateTime(previewRow.markedAt)}
              </p>
              <p className="mb-0">
                <strong className="text-foreground">Coordinates:</strong>{" "}
                {previewRow.latitude.toFixed(6)}, {previewRow.longitude.toFixed(6)}
                {previewRow.accuracyMeters != null ? ` (±${previewRow.accuracyMeters}m)` : ""}
              </p>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
