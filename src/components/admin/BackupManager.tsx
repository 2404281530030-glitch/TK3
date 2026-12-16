import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  createEncryptedBackupAdmin,
  listBackupsAdmin,
  verifyEncryptedBackupAdmin,
} from "@/lib/admin-ops.functions";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface BackupLogRow {
  id: string;
  started_at: string;
  status: string;
  provider: string;
  storage_key: string | null;
  size_bytes: number | null;
  sha256_checksum: string | null;
}

export function BackupManager() {
  const listFn = useServerFn(listBackupsAdmin);
  const createFn = useServerFn(createEncryptedBackupAdmin);
  const verifyFn = useServerFn(verifyEncryptedBackupAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [r2Configured, setR2Configured] = useState(false);
  const [encConfigured, setEncConfigured] = useState(false);
  const [logs, setLogs] = useState<BackupLogRow[]>([]);

  const [passphrase, setPassphrase] = useState("");
  const [creating, setCreating] = useState(false);

  const [verifyPassphrase, setVerifyPassphrase] = useState("");
  const [verifyFileText, setVerifyFileText] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    exportedAt: string;
    sha256Checksum: string;
    counts: Record<string, number>;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setR2Configured(res.r2Configured);
      setEncConfigured(res.encryptionKeyConfigured);
      setLogs((res.logs ?? []) as unknown as BackupLogRow[]);
    } catch {
      toast.error("Could not load backup logs.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownloadBackup = async () => {
    if (!encConfigured && passphrase.trim().length < 16) {
      toast.error("Enter a 16+ character encryption passphrase.");
      return;
    }
    setCreating(true);
    try {
      const res = await createFn({
        data: passphrase.trim().length >= 16 ? { passphrase: passphrase.trim() } : {},
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }

      const blob = new Blob([res.envelopeJson], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);

      toast.success(`Encrypted backup downloaded (${res.filename})`);
      await load();
    } catch {
      toast.error("Could not create encrypted backup.");
    } finally {
      setCreating(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyFileText(await file.text());
    setVerifyResult(null);
  };

  const handleVerifyRestore = async () => {
    if (!verifyFileText || verifyPassphrase.trim().length < 16) {
      toast.error("Select a .tk3bak file and enter its passphrase.");
      return;
    }
    setVerifying(true);
    try {
      const res = await verifyFn({
        data: { envelopeJson: verifyFileText, passphrase: verifyPassphrase.trim() },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setVerifyResult({
        exportedAt: res.exportedAt,
        sha256Checksum: res.sha256Checksum,
        counts: res.counts,
      });
      toast.success("Backup decrypted & SHA-256 verified successfully!");
    } catch {
      toast.error("Could not verify backup file.");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
          <div>
            <p className="mb-0 font-semibold">Database migration 0024 required</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Apply <code>0024_team_sponsors_coupons_backups.sql</code> to persist backup audit
              logs.
            </p>
          </div>
        </div>
      )}

      {/* Infrastructure Status */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <Database className="h-4 w-4 text-primary" />
            Database &amp; Off-Site Backup Posture
          </CardTitle>
          <CardDescription>
            Primary DB: <strong>Supabase Hosted PostgreSQL</strong> · Zero DB credentials exposed to
            browser
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Badge variant="default" className="gap-1">
            <Lock className="h-3 w-3" />
            AES-256-GCM + SHA-256
          </Badge>
          <Badge variant={r2Configured ? "default" : "outline"}>
            {r2Configured
              ? "Cloudflare R2 Remote Bucket Connected"
              : "R2 Remote Secrets Pending (Local Encrypted Export Active)"}
          </Badge>
          <Badge variant={encConfigured ? "secondary" : "outline"}>
            {encConfigured ? "BACKUP_ENCRYPTION_KEY Configured" : "Manual Passphrase Required"}
          </Badge>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Create Encrypted Snapshot */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">Create Encrypted Backup</CardTitle>
            <CardDescription>
              Exports operational tables encrypted with AES-256-GCM (<code>.tk3bak</code>)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Encryption Passphrase (16+ chars)</Label>
              <Input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={
                  encConfigured ? "Optional (server key configured)" : "Enter strong 16+ char key"
                }
              />
            </div>
            <Button
              type="button"
              disabled={creating}
              onClick={() => void handleDownloadBackup()}
              className="gap-2"
            >
              {creating ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {creating ? "Encrypting…" : "Generate & Download .tk3bak"}
            </Button>
          </CardContent>
        </Card>

        {/* Test Recovery / Integrity Drill */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-success" />
              Verify Backup Restoration Integrity
            </CardTitle>
            <CardDescription>
              Test-decrypt any <code>.tk3bak</code> file and confirm SHA-256 checksum &amp; row
              counts
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Select .tk3bak File</Label>
              <Input type="file" accept=".tk3bak,.json" onChange={(e) => void handleFilePick(e)} />
            </div>
            <div>
              <Label>Backup Passphrase</Label>
              <Input
                type="password"
                value={verifyPassphrase}
                onChange={(e) => setVerifyPassphrase(e.target.value)}
                placeholder="Enter passphrase used to encrypt this snapshot"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={verifying}
              onClick={() => void handleVerifyRestore()}
            >
              {verifying ? "Verifying…" : "Test Decrypt & Verify"}
            </Button>

            {verifyResult && (
              <div className="rounded-xl border border-success/40 bg-success/10 p-3 text-xs">
                <p className="mb-1 flex items-center gap-1.5 font-semibold text-success">
                  <CheckCircle2 className="h-4 w-4" />
                  Integrity Verified ({formatKolkataDateTime(verifyResult.exportedAt)})
                </p>
                <p className="mb-1 truncate font-mono text-[11px] text-muted-foreground">
                  SHA-256: {verifyResult.sha256Checksum}
                </p>
                <p className="mb-0 text-muted-foreground">
                  Tables:{" "}
                  {Object.entries(verifyResult.counts)
                    .map(([k, v]) => `${k} (${v})`)
                    .join(", ")}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Backup Audit Log */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display text-base">Backup Run History</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
          ) : logs.length === 0 ? (
            <p className="mb-0 text-sm text-muted-foreground">No backup logs recorded yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/60 uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-2.5">Timestamp (IST)</th>
                    <th className="p-2.5">Provider</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5">Size</th>
                    <th className="p-2.5">SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={row.id} className="border-t border-border/60">
                      <td className="p-2.5">{formatKolkataDateTime(row.started_at)}</td>
                      <td className="p-2.5">{row.provider}</td>
                      <td className="p-2.5 capitalize">{row.status}</td>
                      <td className="p-2.5 font-mono">
                        {row.size_bytes ? `${Math.round(row.size_bytes / 1024)} KB` : "—"}
                      </td>
                      <td className="p-2.5 font-mono">
                        {row.sha256_checksum ? `${row.sha256_checksum.slice(0, 12)}…` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
