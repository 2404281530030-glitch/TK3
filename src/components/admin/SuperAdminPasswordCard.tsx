import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { changeSuperAdminPasswordAdmin } from "@/lib/admin-ops.functions";
import { evaluatePasswordStrength } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SuperAdminPasswordCard({
  email,
  onSignedOut,
}: {
  email: string;
  onSignedOut?: (() => Promise<void> | void) | undefined;
}) {
  const changePwFn = useServerFn(changeSuperAdminPasswordAdmin);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const strength = evaluatePasswordStrength(newPassword);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword.length < 12) {
      setError("New password must be at least 12 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("New password must be different from your current password.");
      return;
    }

    setBusy(true);
    try {
      const res = await changePwFn({
        data: { currentPassword, newPassword, confirmPassword },
      });
      if (!res.ok) {
        setError(res.message);
        toast.error(res.message);
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success(res.message);

      if (onSignedOut) {
        await onSignedOut();
      } else {
        await adminClient.auth.signOut();
      }
    } catch {
      const msg = "Could not update Super Admin password. Please try again.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-primary/25 bg-card shadow-xs">
      <CardHeader>
        <CardTitle className="font-display flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4 text-primary" />
          Super Admin Password &amp; Global Device Logout
        </CardTitle>
        <CardDescription>
          Update the login password for <strong>{email || "Super Admin"}</strong>. Saving a new
          password immediately signs out all logged-in browsers and devices.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} autoComplete="off" className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="sa-current-password">Current Password</Label>
              <div className="relative">
                <Input
                  id="sa-current-password"
                  name="sa_current_secret"
                  type={showCurrent ? "text" : "password"}
                  autoComplete="current-password"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((s) => !s)}
                  aria-label={showCurrent ? "Hide current password" : "Show current password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sa-new-password">New Password (min 12 chars)</Label>
              <div className="relative">
                <Input
                  id="sa-new-password"
                  name="sa_new_secret"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  minLength={12}
                  maxLength={72}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 12 characters"
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((s) => !s)}
                  aria-label={showNew ? "Hide new password" : "Show new password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {newPassword.length > 0 && (
                <p className="mb-0 text-[11px] text-muted-foreground">
                  Strength: <strong>{strength.label}</strong>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sa-confirm-password">Confirm New Password</Label>
              <Input
                id="sa-confirm-password"
                name="sa_confirm_secret"
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                required
                minLength={12}
                maxLength={72}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="mb-0 text-xs text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="mb-0 flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              All active sessions on every device will be revoked immediately after saving.
            </p>
            <Button
              type="submit"
              disabled={
                busy ||
                !currentPassword ||
                newPassword.length < 12 ||
                confirmPassword !== newPassword
              }
            >
              <KeyRound className="mr-1.5 h-4 w-4" />
              {busy ? "Updating & Logging Out…" : "Change Password & Logout All Devices"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
