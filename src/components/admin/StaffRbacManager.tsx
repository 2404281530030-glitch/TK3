import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Plus, ShieldCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import {
  inviteStaffAdmin,
  listStaffAndInvitesAdmin,
  revokeStaffRoleAdmin,
} from "@/lib/admin-ops.functions";
import { OPERATIONAL_STAFF_ROLES } from "@/lib/validation/admin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface StaffPayload {
  staff?: Array<{ user_id: string; email_masked?: string; full_name?: string; role: string }>;
  invites?: Array<{ id: string; email: string; role: string; status: string }>;
}

const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  event_manager: "Event Manager",
  finance_admin: "Finance Admin",
  finance: "Finance",
  content_manager: "Content Manager",
  team_manager: "Team Manager",
  support_admin: "Support Admin",
  coordinator: "Coordinator",
  viewer: "Viewer (Read-only)",
};

export function StaffRbacManager({
  myRoles,
  myPermissions,
}: {
  myRoles: readonly string[];
  myPermissions: readonly string[];
}) {
  const listFn = useServerFn(listStaffAndInvitesAdmin);
  const inviteFn = useServerFn(inviteStaffAdmin);
  const revokeFn = useServerFn(revokeStaffRoleAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [staffData, setStaffData] = useState<StaffPayload | null>(null);
  const [permRows, setPermRows] = useState<Array<{ role: string; permission: string }>>([]);

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof OPERATIONAL_STAFF_ROLES)[number]>("event_manager");
  const [note, setNote] = useState("");
  const [inviting, setInviting] = useState(false);

  const canManageTeam = myPermissions.includes("team.manage");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setStaffData((res.staff as StaffPayload | null) ?? null);
      setPermRows((res.rolePermissions ?? []) as Array<{ role: string; permission: string }>);
    } catch {
      toast.error("Could not load RBAC staff list.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const matrixByRole = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of permRows) {
      const list = map.get(row.role);
      if (list) list.push(row.permission);
      else map.set(row.role, [row.permission]);
    }
    return Array.from(map.entries());
  }, [permRows]);

  const sendInvite = async () => {
    setInviting(true);
    try {
      const res = await inviteFn({ data: { email, role, note } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setEmail("");
      setNote("");
      await load();
    } catch {
      toast.error("Could not create staff invite.");
    } finally {
      setInviting(false);
    }
  };

  const revoke = async (userId: string) => {
    const res = await revokeFn({ data: { userId } });
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    await load();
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
            <p className="mb-0 font-semibold">RBAC migrations 0011–0023 pending on database</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Currently using legacy <code>admin</code> role fallback. Apply migrations{" "}
              <code>0011</code>–<code>0023</code> to activate granular roles (`event_manager`,
              `finance_admin`, `content_manager`, `team_manager`, `support_admin`).
            </p>
          </div>
        </div>
      )}

      {/* Current Session Capabilities */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="font-display flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Your Active Session Roles &amp; Backend Permissions
          </CardTitle>
          <CardDescription>
            Verified server-side via <code>X-Admin-Authorization</code> and{" "}
            <code>role_permissions</code>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {myRoles.map((r) => (
              <Badge key={r} variant="default">
                {ROLE_LABELS[r] ?? r}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {myPermissions.map((p) => (
              <Badge key={p} variant="secondary" className="font-mono text-[10px]">
                {p}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Invite Staff */}
      {canManageTeam && !migrationRequired && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">Invite Organiser / Staff</CardTitle>
            <CardDescription>
              Invited users claim their operational role on Google/organiser sign-in (`super_admin`
              remains CLI-only via <code>scripts/grant-staff.ts</code>).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <Label>Staff Email</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="lead@kashiit.ac.in"
              />
            </div>
            <div>
              <Label>Role</Label>
              <select
                value={role}
                onChange={(e) =>
                  setRole(e.target.value as (typeof OPERATIONAL_STAFF_ROLES)[number])
                }
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {OPERATIONAL_STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r] ?? r}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[160px] flex-1">
              <Label>Note (optional)</Label>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Finance lead"
              />
            </div>
            <Button type="button" onClick={() => void sendInvite()} disabled={inviting}>
              <Plus className="mr-1 h-4 w-4" />
              {inviting ? "Creating…" : "Create invite"}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Staff Members & Role Matrix */}
      {!migrationRequired && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="border-border/80 bg-card shadow-xs">
            <CardHeader>
              <CardTitle className="font-display text-base">Staff Members</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
              ) : !staffData?.staff?.length ? (
                <p className="mb-0 text-sm text-muted-foreground">No staff rows returned.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {staffData.staff.map((s) => (
                    <li
                      key={`${s.user_id}-${s.role}`}
                      className="flex items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div>
                        <p className="mb-0 font-medium">
                          {s.full_name || s.email_masked || s.user_id}
                        </p>
                        <p className="mb-0 text-xs text-muted-foreground">
                          {ROLE_LABELS[s.role] ?? s.role}
                        </p>
                      </div>
                      {canManageTeam && s.role !== "super_admin" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          onClick={() => void revoke(s.user_id)}
                        >
                          <UserX className="h-4 w-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="border-border/80 bg-card shadow-xs">
            <CardHeader>
              <CardTitle className="font-display text-base">Database Permission Matrix</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {matrixByRole.map(([roleName, perms]) => (
                <div key={roleName} className="rounded-xl border border-border p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      {ROLE_LABELS[roleName] ?? roleName}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {perms.length} perms
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {perms.map((p) => (
                      <span
                        key={p}
                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
