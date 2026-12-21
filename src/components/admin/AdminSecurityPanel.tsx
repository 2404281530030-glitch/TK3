import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, KeyRound, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { SuperAdminPasswordCard } from "@/components/admin/SuperAdminPasswordCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface TotpFactor {
  id: string;
  friendly_name?: string | null;
  status: string;
}

export function AdminSecurityPanel({
  isSuperAdmin = false,
  email = "",
  onSignedOut,
}: {
  isSuperAdmin?: boolean;
  email?: string;
  onSignedOut?: (() => Promise<void> | void) | undefined;
} = {}) {
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [aal, setAal] = useState<string>("aal1");
  const [loading, setLoading] = useState(true);

  const [enrollFactorId, setEnrollFactorId] = useState<string | null>(null);
  const [qrSvgDataUri, setQrSvgDataUri] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshMfa = useCallback(async () => {
    setLoading(true);
    try {
      const [factorsRes, aalRes] = await Promise.all([
        adminClient.auth.mfa.listFactors(),
        adminClient.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);
      setFactors((factorsRes.data?.totp ?? []) as TotpFactor[]);
      setAal(aalRes.data?.currentLevel ?? "aal1");
    } catch {
      toast.error("Could not read MFA status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMfa();
  }, [refreshMfa]);

  const startEnroll = async () => {
    setBusy(true);
    try {
      const { data, error } = await adminClient.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Techkriti Organiser Authenticator",
      });
      if (error || !data) {
        toast.error(error?.message ?? "Could not start 2FA setup.");
        return;
      }
      setEnrollFactorId(data.id);
      setQrSvgDataUri(data.totp.qr_code);
      setManualSecret(data.totp.secret);
      setTotpCode("");
    } finally {
      setBusy(false);
    }
  };

  const confirmEnroll = async () => {
    if (!enrollFactorId || totpCode.trim().length < 6) {
      toast.error("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setBusy(true);
    try {
      const challengeRes = await adminClient.auth.mfa.challenge({ factorId: enrollFactorId });
      if (challengeRes.error || !challengeRes.data) {
        toast.error(challengeRes.error?.message ?? "Could not create MFA challenge.");
        return;
      }
      const verifyRes = await adminClient.auth.mfa.verify({
        factorId: enrollFactorId,
        challengeId: challengeRes.data.id,
        code: totpCode.trim(),
      });
      if (verifyRes.error) {
        toast.error(verifyRes.error.message);
        return;
      }
      toast.success("Two-factor authentication (TOTP) enabled!");
      setEnrollFactorId(null);
      setQrSvgDataUri(null);
      setManualSecret(null);
      setTotpCode("");
      await refreshMfa();
    } finally {
      setBusy(false);
    }
  };

  const removeFactor = async (factorId: string) => {
    setBusy(true);
    try {
      const { error } = await adminClient.auth.mfa.unenroll({ factorId });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("2FA factor removed.");
      await refreshMfa();
    } finally {
      setBusy(false);
    }
  };

  const verifiedFactors = factors.filter((f) => f.status === "verified");

  return (
    <div className="space-y-6">
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="font-display flex items-center gap-2 text-base">
                <KeyRound className="h-4 w-4 text-primary" />
                Two-Factor Authentication (TOTP 2FA)
              </CardTitle>
              <CardDescription>
                Protect organiser sign-in with Google Authenticator, Authy, or 1Password
              </CardDescription>
            </div>
            <Badge variant={verifiedFactors.length > 0 ? "default" : "outline"} className="gap-1">
              {verifiedFactors.length > 0 ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  2FA Enabled ({aal})
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5 text-amber" />
                  Not Enabled
                </>
              )}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <p className="mb-0 text-sm text-muted-foreground">Checking MFA factors…</p>
          ) : verifiedFactors.length > 0 ? (
            <div className="space-y-2.5">
              {verifiedFactors.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-success" />
                    <span>{f.friendly_name || "Authenticator App"}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    className="text-destructive hover:text-destructive"
                    onClick={() => void removeFactor(f.id)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          ) : enrollFactorId && qrSvgDataUri ? (
            <div className="space-y-4 rounded-xl border border-border bg-muted/30 p-4">
              <p className="mb-0 text-sm font-medium">
                1. Scan this QR code in your authenticator app:
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <img
                  src={qrSvgDataUri}
                  alt="TOTP QR code"
                  className="h-40 w-40 rounded-xl border border-border bg-white p-2"
                />
                {manualSecret && (
                  <div className="max-w-xs space-y-1 text-xs">
                    <p className="mb-0 text-muted-foreground">Or enter setup key manually:</p>
                    <code className="block break-all rounded bg-background p-2 font-mono text-[11px]">
                      {manualSecret}
                    </code>
                  </div>
                )}
              </div>
              <div className="max-w-xs space-y-2">
                <Label htmlFor="mfa-verify-code">2. Enter 6-digit verification code</Label>
                <div className="flex gap-2">
                  <Input
                    id="mfa-verify-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="font-mono"
                  />
                  <Button type="button" disabled={busy} onClick={() => void confirmEnroll()}>
                    Verify
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <Button type="button" disabled={busy} onClick={() => void startEnroll()}>
              Set up TOTP 2FA
            </Button>
          )}
        </CardContent>
      </Card>
      {isSuperAdmin && <SuperAdminPasswordCard email={email} onSignedOut={onSignedOut} />}
    </div>
  );
}
