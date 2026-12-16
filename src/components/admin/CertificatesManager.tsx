import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Award, ExternalLink, Plus, ShieldX } from "lucide-react";
import { toast } from "sonner";
import {
  issueCertificatesAdmin,
  listCertificatesAdmin,
  revokeCertificateAdmin,
} from "@/lib/admin-ops.functions";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { QrCodeSvg } from "@/components/dashboard/QrCodeSvg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CertificateRow {
  id: string;
  serial_no: string;
  verify_code: string;
  user_id: string;
  event_id: string;
  kind: string;
  status: string;
  issued_at: string;
  revoked_reason: string | null;
}

export function CertificatesManager({
  events,
}: {
  events: ReadonlyArray<{ id?: string; slug: string; title: string }>;
}) {
  const listFn = useServerFn(listCertificatesAdmin);
  const issueFn = useServerFn(issueCertificatesAdmin);
  const revokeFn = useServerFn(revokeCertificateAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [rows, setRows] = useState<CertificateRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [kind, setKind] = useState<"participation" | "merit" | "winner">("participation");
  const [issuing, setIssuing] = useState(false);
  const [previewCert, setPreviewCert] = useState<CertificateRow | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<CertificateRow | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setRows((res.certificates ?? []) as unknown as CertificateRow[]);
    } catch {
      toast.error("Could not load certificates.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const eventsWithIds = events.filter((e): e is { id: string; slug: string; title: string } =>
    Boolean(e.id),
  );

  const issueForEvent = async () => {
    const targetId = selectedEventId || eventsWithIds[0]?.id;
    if (!targetId) {
      toast.error("Select an event first.");
      return;
    }
    setIssuing(true);
    try {
      const res = await issueFn({ data: { eventId: targetId, kind } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      await load();
    } catch {
      toast.error("Could not issue certificates.");
    } finally {
      setIssuing(false);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    const res = await revokeFn({
      data: { certificateId: revokeTarget.id, reason: revokeReason },
    });
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    setRevokeTarget(null);
    setRevokeReason("");
    await load();
  };

  return (
    <div className="space-y-5">
      {migrationRequired && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
          <div>
            <p className="mb-0 font-semibold">Database migration 0019 required</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Apply <code>0019_results_and_certificates.sql</code> to enable serial certificate
              issuance and public QR verification.
            </p>
          </div>
        </div>
      )}

      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <Award className="h-4 w-4 text-primary" />
            Issue &amp; Manage Certificates ({rows.length})
          </CardTitle>
          <CardDescription>
            Generates unique serial numbers &amp; QR verification codes checked on{" "}
            <a href="/verify-certificate" className="underline">
              /verify-certificate
            </a>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/30 p-4">
            <div className="min-w-[200px] flex-1">
              <Label>Target Event</Label>
              <select
                value={selectedEventId || eventsWithIds[0]?.id || ""}
                onChange={(e) => setSelectedEventId(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {eventsWithIds.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Certificate Kind</Label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as "participation" | "merit" | "winner")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="participation">Participation</option>
                <option value="merit">Merit</option>
                <option value="winner">Winner</option>
              </select>
            </div>
            <Button
              type="button"
              onClick={() => void issueForEvent()}
              disabled={migrationRequired || issuing || eventsWithIds.length === 0}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" />
              {issuing ? "Issuing…" : "Issue eligible"}
            </Button>
          </div>

          {loading ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">
              Loading certificates…
            </p>
          ) : rows.length === 0 ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">
              No certificates issued yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/60 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-3">Serial</th>
                    <th className="p-3">Kind</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Issued At</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="border-t border-border/60">
                      <td className="p-3 font-mono text-xs">{c.serial_no}</td>
                      <td className="p-3 capitalize">{c.kind}</td>
                      <td className="p-3">
                        <Badge variant={c.status === "issued" ? "default" : "outline"}>
                          {c.status}
                        </Badge>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        {formatKolkataDateTime(c.issued_at)}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex gap-1">
                          <Button size="sm" variant="outline" onClick={() => setPreviewCert(c)}>
                            QR Verify
                          </Button>
                          {c.status === "issued" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => setRevokeTarget(c)}
                            >
                              <ShieldX className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {previewCert && (
        <Dialog open onOpenChange={(o) => !o && setPreviewCert(null)}>
          <DialogContent className="max-w-sm text-center">
            <DialogHeader>
              <DialogTitle>Certificate QR Verification</DialogTitle>
              <DialogDescription className="font-mono text-xs">
                Serial: {previewCert.serial_no}
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-center py-2">
              <QrCodeSvg
                value={`${typeof window !== "undefined" ? window.location.origin : ""}/verify-certificate?code=${encodeURIComponent(previewCert.verify_code)}`}
                label={`Verify certificate ${previewCert.serial_no}`}
                size={180}
              />
            </div>
            <p className="mb-0 font-mono text-xs text-muted-foreground">
              Verify code: {previewCert.verify_code}
            </p>
            <DialogFooter className="justify-center sm:justify-center">
              <Button asChild variant="outline" size="sm">
                <a
                  href={`/verify-certificate?code=${encodeURIComponent(previewCert.verify_code)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open public verifier <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                </a>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {revokeTarget && (
        <Dialog open onOpenChange={(o) => !o && setRevokeTarget(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Revoke {revokeTarget.serial_no}?</DialogTitle>
              <DialogDescription>
                Public verification will mark this certificate as revoked immediately.
              </DialogDescription>
            </DialogHeader>
            <div>
              <Label>Revocation reason</Label>
              <Input
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Issued to wrong event / duplicate entry"
              />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRevokeTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => void confirmRevoke()}>
                Confirm revoke
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
