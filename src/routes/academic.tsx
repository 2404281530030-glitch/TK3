import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, GraduationCap, Lock, ShieldCheck } from "lucide-react";
import { downloadCsv } from "@/lib/csv";
import { getScopedAcademicData } from "@/lib/master-modules.functions";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const Route = createFileRoute("/academic")({
  ssr: false,
  component: AcademicPanelPage,
});

function AcademicPanelPage() {
  const fetchFn = useServerFn(getScopedAcademicData);
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<{
    scope: {
      displayName: string;
      maxRecords: number | null;
      allowedEvents: string[];
      allowedColleges: string[];
      allowedDepartments: string[];
      allowedFields: string[];
      canExport: boolean;
      canViewAggregates: boolean;
    };
    records: Array<Record<string, string | number | string[]>>;
    scopedSummary: {
      count: number;
      collegeBreakdown: Array<{ name: string; count: number }>;
      branchBreakdown: Array<{ name: string; count: number }>;
    };
    overallAggregate: { totalPortalParticipants: number; totalPortalPaid: number } | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        setSignedIn(false);
        return;
      }
      setSignedIn(true);
      const res = await fetchFn();
      if (!res.ok) {
        setErrorMsg(res.message);
        setData(null);
        return;
      }
      setData({
        scope: res.scope,
        records: res.records,
        scopedSummary: res.scopedSummary,
        overallAggregate: res.overallAggregate,
      });
    } catch {
      setErrorMsg("Could not verify academic access right now.");
    } finally {
      setLoading(false);
    }
  }, [fetchFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportScopedCsv = () => {
    if (!data || !data.scope.canExport) return;
    downloadCsv(
      `techkriti-academic-scoped-${Date.now()}.csv`,
      data.records.map((r) => {
        const flat: Record<string, string | number> = {};
        for (const f of data.scope.allowedFields) {
          const val = r[f];
          flat[f] = Array.isArray(val) ? val.join("; ") : (val ?? "");
        }
        return flat;
      }),
    );
  };

  return (
    <main className="mx-auto min-h-[75vh] max-w-6xl px-5 py-16">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="section-eyebrow flex items-center gap-1.5">
            <GraduationCap className="h-3.5 w-3.5" />
            Read-Only Scoped View
          </p>
          <h1 className="font-display text-3xl font-bold">Academic Panel</h1>
        </div>
        {data?.scope.canExport && (
          <Button variant="outline" onClick={exportScopedCsv}>
            <Download className="mr-1.5 h-4 w-4" />
            Export Authorized CSV
          </Button>
        )}
      </div>

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Verifying academic authorization…
          </CardContent>
        </Card>
      ) : !signedIn ? (
        <Card className="mx-auto max-w-md border-primary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Lock className="h-5 w-5 text-primary" />
              Sign in required
            </CardTitle>
            <CardDescription>
              Sign in with your authorized faculty / academic email to access your scoped read-only
              analytics view.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <Link to="/auth">Sign in</Link>
            </Button>
          </CardContent>
        </Card>
      ) : errorMsg || !data ? (
        <Card className="border-destructive/40">
          <CardContent className="py-10 text-center">
            <p className="text-sm font-medium text-destructive">{errorMsg ?? "Access denied."}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              Ask the Techकृति 3.0 Super Admin to grant an active Academic Panel scope to your email.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Scope indicator banner */}
          <Card className="border-primary/35 bg-primary/5">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-primary" />
                <div>
                  <p className="mb-0 text-sm font-semibold">
                    {data.scope.displayName} — Scoped Statistics
                  </p>
                  <p className="mb-0 text-xs text-muted-foreground">
                    Showing {data.scopedSummary.count} authorized record
                    {data.scopedSummary.count === 1 ? "" : "s"}
                    {data.scope.maxRecords !== null ? ` (capped at ${data.scope.maxRecords})` : ""}.
                    Restricted fields are excluded server-side.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">Read-only</Badge>
                <Badge variant="outline">{data.scope.allowedFields.length} fields</Badge>
              </div>
            </CardContent>
          </Card>

          {/* Optional overall aggregates ONLY if granted */}
          {data.overallAggregate && (
            <div className="grid grid-cols-2 gap-4 sm:max-w-md">
              <Card>
                <CardContent className="p-4">
                  <p className="mb-0 text-xs text-muted-foreground">Total Portal Students</p>
                  <p className="font-display mb-0 mt-1 text-2xl font-bold">
                    {data.overallAggregate.totalPortalParticipants}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="mb-0 text-xs text-muted-foreground">Total Paid Passes</p>
                  <p className="font-display mb-0 mt-1 text-2xl font-bold text-success">
                    {data.overallAggregate.totalPortalPaid}
                  </p>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Scoped Charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-display text-base">Scoped College Breakdown</CardTitle>
              </CardHeader>
              <CardContent className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.scopedSummary.collegeBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} fontSize={10} />
                    <YAxis type="category" dataKey="name" width={110} fontSize={10} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#0ea5e9" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-display text-base">Scoped Branch Breakdown</CardTitle>
              </CardHeader>
              <CardContent className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.scopedSummary.branchBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} fontSize={10} />
                    <YAxis type="category" dataKey="name" width={110} fontSize={10} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#10b981" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          {/* Authorized Records Table */}
          <Card>
            <CardHeader>
              <CardTitle className="font-display text-base">
                Authorized Participants ({data.records.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    {data.scope.allowedFields.map((f) => (
                      <th key={f} className="p-2.5">
                        {f.replace("_", " ")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.records.map((rec, idx) => (
                    <tr key={idx} className="border-b border-border/50 last:border-b-0">
                      {data.scope.allowedFields.map((f) => {
                        const val = rec[f];
                        return (
                          <td key={f} className="p-2.5">
                            {Array.isArray(val) ? val.join(", ") : String(val ?? "—")}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </main>
  );
}
