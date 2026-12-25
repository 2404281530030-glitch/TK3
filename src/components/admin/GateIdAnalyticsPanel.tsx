import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CheckCircle2, CreditCard, IdCard, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { getGateAnalyticsAdmin, issuePhysicalIdAdmin } from "@/lib/master-modules.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface GateAnalyticsData {
  summary: {
    totalScans: number;
    uniqueArrivals: number;
    paidParticipants: number;
    notYetArrived: number;
    idsIssued: number;
    pendingIds: number;
  };
  gateBreakdown: Array<{ gate: string; count: number }>;
  collegeBreakdown: Array<{ college: string; count: number }>;
  recentScans: Array<{
    id: string;
    participantCode: string;
    fullName: string;
    college: string;
    gateName: string;
    method: string;
    enteredAt: string | null;
    idCardIssued: boolean;
    idCardIssuedAt: string | null;
  }>;
}

const COLORS = ["#0ea5e9", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899"];

export function GateIdAnalyticsPanel() {
  const analyticsFn = useServerFn(getGateAnalyticsAdmin);
  const issueFn = useServerFn(issuePhysicalIdAdmin);

  const [data, setData] = useState<GateAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [participantCode, setParticipantCode] = useState("");
  const [gateName, setGateName] = useState("Main Gate");
  const [issuing, setIssuing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await analyticsFn();
      if (res.ok) {
        setData({
          summary: res.summary,
          gateBreakdown: res.gateBreakdown,
          collegeBreakdown: res.collegeBreakdown,
          recentScans: res.recentScans,
        });
      }
    } catch {
      toast.error("Could not load gate & ID card analytics.");
    } finally {
      setLoading(false);
    }
  }, [analyticsFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleIssueId = async () => {
    if (!participantCode.trim()) {
      toast.error("Enter a participant ID / code.");
      return;
    }
    setIssuing(true);
    try {
      const res = await issueFn({
        data: { participantCode: participantCode.trim(), gateName: gateName.trim() || "Main Gate" },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setParticipantCode("");
      await load();
    } catch {
      toast.error("Could not issue physical ID card.");
    } finally {
      setIssuing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Manual Physical ID Issuance Desk */}
      <Card className="border-primary/30 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <IdCard className="h-4 w-4 text-primary" />
              Physical ID Card Issuance Desk
            </CardTitle>
            <CardDescription>
              Log physical ID handover separately from QR check-in. Prevents duplicate ID issuance
              automatically.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={`mr-1 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <Label htmlFor="issue-pid">Participant ID / Code</Label>
            <Input
              id="issue-pid"
              value={participantCode}
              onChange={(e) => setParticipantCode(e.target.value)}
              placeholder="e.g. TK3-0042"
            />
          </div>
          <div className="w-44">
            <Label htmlFor="issue-gate">Gate / Desk</Label>
            <Input
              id="issue-gate"
              value={gateName}
              onChange={(e) => setGateName(e.target.value)}
              placeholder="Main Gate"
            />
          </div>
          <Button type="button" onClick={() => void handleIssueId()} disabled={issuing}>
            <CheckCircle2 className="mr-1.5 h-4 w-4" />
            {issuing ? "Issuing…" : "Physical ID Card Issued"}
          </Button>
        </CardContent>
      </Card>

      {/* KPI Cards */}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Card className="border-border/80">
              <CardContent className="p-4">
                <p className="mb-0 text-xs uppercase tracking-wider text-muted-foreground">
                  Unique Arrivals
                </p>
                <p className="font-display mb-0 mt-1 text-2xl font-bold">
                  {data.summary.uniqueArrivals}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  {data.summary.totalScans} total scans
                </p>
              </CardContent>
            </Card>
            <Card className="border-border/80">
              <CardContent className="p-4">
                <p className="mb-0 text-xs uppercase tracking-wider text-muted-foreground">
                  Not Yet Arrived
                </p>
                <p className="font-display mb-0 mt-1 text-2xl font-bold text-amber">
                  {data.summary.notYetArrived}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">
                  of {data.summary.paidParticipants} paid passes
                </p>
              </CardContent>
            </Card>
            <Card className="border-border/80">
              <CardContent className="p-4">
                <p className="mb-0 text-xs uppercase tracking-wider text-muted-foreground">
                  Physical IDs Issued
                </p>
                <p className="font-display mb-0 mt-1 text-2xl font-bold text-success">
                  {data.summary.idsIssued}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">Duplicate-protected</p>
              </CardContent>
            </Card>
            <Card className="border-border/80">
              <CardContent className="p-4">
                <p className="mb-0 text-xs uppercase tracking-wider text-muted-foreground">
                  IDs Pending
                </p>
                <p className="font-display mb-0 mt-1 text-2xl font-bold">
                  {data.summary.pendingIds}
                </p>
                <p className="mb-0 text-xs text-muted-foreground">Checked in, no ID yet</p>
              </CardContent>
            </Card>
          </div>

          {/* Gate & College Breakdown Charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Gate-Wise Scans
                </CardTitle>
              </CardHeader>
              <CardContent className="h-56">
                {data.gateBreakdown.length === 0 ? (
                  <p className="py-16 text-center text-xs text-muted-foreground">No scans yet.</p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.gateBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="gate" fontSize={11} />
                      <YAxis allowDecimals={false} fontSize={11} />
                      <Tooltip />
                      <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                        {data.gateBreakdown.map((g, i) => (
                          <Cell key={g.gate} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-display flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-success" />
                  College-Wise Arrivals
                </CardTitle>
              </CardHeader>
              <CardContent className="h-56">
                {data.collegeBreakdown.length === 0 ? (
                  <p className="py-16 text-center text-xs text-muted-foreground">
                    No arrivals yet.
                  </p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.collegeBreakdown} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} fontSize={10} />
                      <YAxis type="category" dataKey="college" width={110} fontSize={10} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#10b981" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Recent Scans Log */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="font-display flex items-center gap-2 text-base">
                <CreditCard className="h-4 w-4 text-primary" />
                Recent Gate Check-Ins &amp; ID Issuance
              </CardTitle>
              <CardDescription>Last 30 verified gate entries with timestamps</CardDescription>
            </CardHeader>
            <CardContent>
              {data.recentScans.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No gate entries recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-left uppercase tracking-wider text-muted-foreground">
                      <tr className="border-b border-border">
                        <th className="p-2.5">ID</th>
                        <th className="p-2.5">Participant</th>
                        <th className="p-2.5">Gate</th>
                        <th className="p-2.5">Check-In</th>
                        <th className="p-2.5 text-right">Physical ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentScans.map((row) => (
                        <tr key={row.id} className="border-b border-border/50 last:border-b-0">
                          <td className="p-2.5 font-mono">{row.participantCode}</td>
                          <td className="p-2.5">
                            <p className="mb-0 font-semibold">{row.fullName}</p>
                            <p className="mb-0 text-[11px] text-muted-foreground">{row.college}</p>
                          </td>
                          <td className="p-2.5">{row.gateName}</td>
                          <td className="p-2.5 text-muted-foreground">
                            {row.enteredAt ? formatKolkataDateTime(row.enteredAt) : "—"}
                          </td>
                          <td className="p-2.5 text-right">
                            {row.idCardIssued ? (
                              <Badge variant="default" className="text-[10px]">
                                Issued
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px]">
                                Pending
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
