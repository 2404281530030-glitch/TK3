import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  exportMyEventParticipants,
  getEventPortal,
  getEventPortalStats,
  getMyPortalEvents,
} from "@/lib/entry-qr.functions";
import { HackathonTeamsPanel } from "@/components/admin/HackathonTeamsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface PortalEvent {
  eventId: string;
  slug: string;
  title: string;
  status: string;
  startsAt: string | null;
  venue: string | null;
  canScanEntry: boolean;
  canSeeContact: boolean;
}

interface PortalParticipant {
  registration_id: string;
  user_id: string;
  participant_code: string;
  full_name: string;
  college: string;
  branch: string;
  year: string;
  payment_status: string;
  phone: string | null;
  email: string | null;
  team_name: string | null;
  entry_id: string | null;
  entered_at: string | null;
  id_card_issued: boolean | null;
  entry_method: string | null;
  scanned_by_name: string | null;
}

type PortalStatusTab = "registered" | "entered" | "not_entered";

export function EventPortalView({ onOpenScanner }: { onOpenScanner?: (() => void) | undefined }) {
  const listEventsFn = useServerFn(getMyPortalEvents);
  const fetchPortalFn = useServerFn(getEventPortal);
  const fetchStatsFn = useServerFn(getEventPortalStats);
  const exportFn = useServerFn(exportMyEventParticipants);

  const [eventsLoading, setEventsLoading] = useState(true);
  const [events, setEvents] = useState<PortalEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [portalViewTab, setPortalViewTab] = useState<"roster" | "hackathon_teams">("roster");

  const [statusTab, setStatusTab] = useState<PortalStatusTab>("registered");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [items, setItems] = useState<PortalParticipant[]>([]);
  const [total, setTotal] = useState(0);
  const [canSeeContact, setCanSeeContact] = useState(false);
  const [stats, setStats] = useState({ registered: 0, entered: 0, notEntered: 0 });
  const [exporting, setExporting] = useState(false);

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const res = await listEventsFn();
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setEvents(res.events);
      setSelectedEventId((prev) => prev || res.events[0]?.eventId || "");
    } catch {
      toast.error("Could not load assigned events.");
    } finally {
      setEventsLoading(false);
    }
  }, [listEventsFn]);

  const loadPortalData = useCallback(async () => {
    if (!selectedEventId) return;
    setRowsLoading(true);
    try {
      const [portalRes, statsRes] = await Promise.all([
        fetchPortalFn({
          data: {
            eventId: selectedEventId,
            status: statusTab,
            search,
            page,
            pageSize: 25,
          },
        }),
        fetchStatsFn({ data: { eventId: selectedEventId } }),
      ]);
      if (portalRes.ok && portalRes.portal) {
        setItems(portalRes.portal.items);
        setTotal(portalRes.portal.total);
        setCanSeeContact(portalRes.portal.canSeeContact);
      }
      if (statsRes.ok && statsRes.stats) {
        setStats(statsRes.stats);
      }
    } catch {
      toast.error("Could not refresh event portal.");
    } finally {
      setRowsLoading(false);
    }
  }, [fetchPortalFn, fetchStatsFn, selectedEventId, statusTab, search, page]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    setPage(1);
  }, [selectedEventId, statusTab, search]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  // Auto-refresh every 20 seconds ONLY while tab is visible
  useEffect(() => {
    if (!selectedEventId || typeof document === "undefined") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadPortalData();
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [selectedEventId, loadPortalData]);

  const handleExport = async () => {
    if (!selectedEventId) return;
    setExporting(true);
    try {
      const res = await exportFn({ data: { eventId: selectedEventId } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Roster exported.");
    } catch {
      toast.error("Could not export roster.");
    } finally {
      setExporting(false);
    }
  };

  const selectedEvent = events.find((e) => e.eventId === selectedEventId) ?? null;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  if (eventsLoading) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        Loading your event portals…
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <Card className="border-border/80 bg-card shadow-xs">
        <CardContent className="p-8 text-center">
          <CalendarDays className="mx-auto mb-2 h-8 w-8 text-muted-foreground/60" />
          <p className="mb-0 font-medium">No events assigned yet</p>
          <p className="mb-0 mt-1 text-xs text-muted-foreground">
            Ask an administrator to assign your coordinator account to one or more events.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* My Events Selector */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((ev) => {
          const active = ev.eventId === selectedEventId;
          return (
            <button
              key={ev.eventId}
              type="button"
              onClick={() => setSelectedEventId(ev.eventId)}
              className={`rounded-2xl border p-4 text-left transition-colors ${
                active
                  ? "border-primary bg-primary/10 shadow-xs"
                  : "border-border bg-card hover:border-primary/40"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-display mb-0 font-bold text-foreground">{ev.title}</p>
                <Badge variant={ev.canScanEntry ? "default" : "outline"} className="text-[10px]">
                  {ev.canScanEntry ? "Desk Verifier" : "Coordinator"}
                </Badge>
              </div>
              <p className="mb-0 mt-1 text-xs text-muted-foreground">
                {ev.venue || "KIT Varanasi"}
                {ev.startsAt ? ` · ${formatKolkataDateTime(ev.startsAt)}` : ""}
              </p>
            </button>
          );
        })}
      </div>

      {/* Event Stats & Actions */}
      {selectedEvent && (
        <>
          {selectedEvent.slug === "hackathon" && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={portalViewTab === "roster" ? "default" : "outline"}
                onClick={() => setPortalViewTab("roster")}
              >
                Participant Roster &amp; Entry
              </Button>
              <Button
                type="button"
                size="sm"
                variant={portalViewTab === "hackathon_teams" ? "default" : "outline"}
                onClick={() => setPortalViewTab("hackathon_teams")}
              >
                Hackathon Teams (Read-Only)
              </Button>
            </div>
          )}

          {selectedEvent.slug === "hackathon" && portalViewTab === "hackathon_teams" ? (
            <HackathonTeamsPanel mode="readonly" />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Card className="border-border/80 bg-card shadow-xs">
                  <CardContent className="p-4">
                    <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                      Registered (Paid)
                    </p>
                    <p className="font-display mb-0 mt-1 text-2xl font-bold tabular-nums">
                      {stats.registered}
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-border/80 bg-card shadow-xs">
                  <CardContent className="p-4">
                    <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                      Entered
                    </p>
                    <p className="font-display mb-0 mt-1 text-2xl font-bold text-success tabular-nums">
                      {stats.entered}
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-border/80 bg-card shadow-xs">
                  <CardContent className="p-4">
                    <p className="mb-0 text-[11px] uppercase tracking-wider text-muted-foreground">
                      Not Yet Entered
                    </p>
                    <p className="font-display mb-0 mt-1 text-2xl font-bold text-amber tabular-nums">
                      {stats.notEntered}
                    </p>
                  </CardContent>
                </Card>
              </div>

              <Card className="border-border/80 bg-card shadow-xs">
                <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="font-display text-base">
                      {selectedEvent.title} Portal
                    </CardTitle>
                    <CardDescription>
                      Paid &amp; confirmed participants · auto-refreshes every 20s while visible
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedEvent.canScanEntry && onOpenScanner && (
                      <Button type="button" size="sm" onClick={onOpenScanner}>
                        Open QR Scanner
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void loadPortalData()}
                      disabled={rowsLoading}
                    >
                      <RefreshCw
                        className={`mr-1 h-3.5 w-3.5 ${rowsLoading ? "animate-spin" : ""}`}
                      />
                      Refresh
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleExport()}
                      disabled={exporting || stats.registered === 0}
                    >
                      <Download className="mr-1 h-3.5 w-3.5" />
                      {exporting ? "Exporting…" : "Export CSV"}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Tabs & Search */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { key: "registered", label: `Registered (${stats.registered})` },
                          { key: "entered", label: `Entered (${stats.entered})` },
                          { key: "not_entered", label: `Not Entered (${stats.notEntered})` },
                        ] as const
                      ).map((t) => (
                        <Button
                          key={t.key}
                          type="button"
                          size="sm"
                          variant={statusTab === t.key ? "default" : "outline"}
                          onClick={() => setStatusTab(t.key)}
                        >
                          {t.label}
                        </Button>
                      ))}
                    </div>
                    <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search name, code, college…"
                        className="h-9 pl-8 text-xs"
                      />
                    </div>
                  </div>

                  {/* Roster Table */}
                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
                        <tr className="border-b border-border">
                          <th className="p-3">Code</th>
                          <th className="p-3">Participant</th>
                          <th className="p-3">College &amp; Branch</th>
                          <th className="p-3">Team</th>
                          <th className="p-3">Entry Status</th>
                          {canSeeContact && <th className="p-3">Contact</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((row) => (
                          <tr
                            key={row.registration_id}
                            className="border-b border-border/60 last:border-b-0"
                          >
                            <td className="p-3 font-mono text-xs font-medium">
                              {row.participant_code}
                            </td>
                            <td className="p-3 font-medium">{row.full_name}</td>
                            <td className="p-3 text-xs">
                              <div
                                className="max-w-[200px] truncate font-medium"
                                title={row.college}
                              >
                                {row.college || "—"}
                              </div>
                              <div className="text-muted-foreground">
                                {[row.branch, row.year].filter(Boolean).join(" · ") || "—"}
                              </div>
                            </td>
                            <td className="p-3 text-xs">{row.team_name || "Solo"}</td>
                            <td className="p-3 text-xs">
                              {row.entry_id ? (
                                <div className="space-y-0.5">
                                  <Badge variant="default" className="gap-1 bg-success text-white">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Entered
                                  </Badge>
                                  <p className="mb-0 text-[11px] text-muted-foreground">
                                    {row.entered_at ? formatKolkataDateTime(row.entered_at) : ""} ·{" "}
                                    {row.scanned_by_name}
                                  </p>
                                </div>
                              ) : (
                                <Badge variant="outline" className="gap-1 text-muted-foreground">
                                  <Clock className="h-3 w-3" />
                                  Pending
                                </Badge>
                              )}
                            </td>
                            {canSeeContact && (
                              <td className="p-3 text-xs text-muted-foreground">
                                <div>{row.phone || "—"}</div>
                                <div className="truncate max-w-[160px]">{row.email || ""}</div>
                              </td>
                            )}
                          </tr>
                        ))}
                        {items.length === 0 && (
                          <tr>
                            <td
                              colSpan={canSeeContact ? 6 : 5}
                              className="p-8 text-center text-sm text-muted-foreground"
                            >
                              <Users className="mx-auto mb-1.5 h-6 w-6 opacity-50" />
                              No participants match this view yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {total} participants · Page {page} of {totalPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => p - 1)}
                      >
                        Previous
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
