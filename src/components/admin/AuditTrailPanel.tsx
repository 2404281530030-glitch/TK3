import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { adminClient } from "@/lib/admin-client";
import { fromExtendedTable, type AdminAuditLogRow } from "@/lib/admin-extended";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Button } from "@/components/ui/button";

export function AuditTrailPanel({ refreshToken = 0 }: { refreshToken?: number }) {
  const [rows, setRows] = useState<AdminAuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: qErr } = await fromExtendedTable(adminClient as never, "audit_logs")
      .select(
        "id, created_at, actor_id, actor_email_masked, action, table_name, record_id, changes",
      )
      .in("table_name", ["events", "settings", "faqs", "event_departments"])
      .order("created_at", { ascending: false })
      .limit(20);

    if (qErr) {
      setError("Could not load audit trail entries.");
    } else {
      setRows((data ?? []) as AdminAuditLogRow[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" />
          <div>
            <h3 className="font-display text-lg font-semibold">Recent audit trail</h3>
            <p className="text-xs text-muted-foreground">
              Append-only database log (last 20 changes across settings, events, FAQs, and
              departments).
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : rows.length === 0 && !loading ? (
        <p className="text-sm text-muted-foreground">No admin changes recorded yet.</p>
      ) : (
        <div className="overflow-x-auto rounded border border-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th className="p-2.5">When (IST)</th>
                <th className="p-2.5">Actor</th>
                <th className="p-2.5">Action</th>
                <th className="p-2.5">Record</th>
                <th className="p-2.5">Diff</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const open = expandedId === row.id;
                const changedKeys = Object.keys(row.changes ?? {});
                return (
                  <tr key={row.id} className="border-t border-border align-top">
                    <td className="whitespace-nowrap p-2.5 text-muted-foreground">
                      {formatKolkataDateTime(row.created_at)}
                    </td>
                    <td className="p-2.5 font-mono">{row.actor_email_masked}</td>
                    <td className="p-2.5 font-medium text-primary">{row.action}</td>
                    <td className="p-2.5 font-mono text-muted-foreground">{row.record_id}</td>
                    <td className="p-2.5">
                      <button
                        type="button"
                        onClick={() => setExpandedId(open ? null : row.id)}
                        className="text-primary underline"
                      >
                        {open ? "Hide diff" : `${changedKeys.length} field(s)`}
                      </button>
                      {open && (
                        <pre className="mt-2 max-h-48 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-foreground">
                          {JSON.stringify(row.changes, null, 2)}
                        </pre>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
