import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { MigrationSetupBanner } from "@/components/admin/MigrationSetupBanner";
import { SuperAdminPasswordCard } from "@/components/admin/SuperAdminPasswordCard";
import type { AdminEventMetaRecord } from "@/lib/admin-analytics";
import {
  createCoordinatorAccountAdmin,
  inviteStaffAdmin,
  listStaffAndInvitesAdmin,
  removeStaffOrCoordinatorAdmin,
  resetStaffPasswordAdmin,
  toggleCoordinatorStatusAdmin,
} from "@/lib/admin-ops.functions";
import { formatKolkataDateTime } from "@/lib/date-utils";
import {
  ACTIVE_PANEL_ROLES,
  ACTIVE_PANEL_ROLE_GROUPS,
  canCallerManageRole,
  evaluatePasswordStrength,
  resolveStaffRolePreset,
  ROLE_LABELS,
  STAFF_ROLE_PRESET_GROUPS,
  type SelectableStaffRole,
  type StaffRolePresetKey,
} from "@/lib/rbac";
import { OPERATIONAL_STAFF_ROLES } from "@/lib/validation/admin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  CoordinatorAssignmentDialog,
  type CoordinatorAssignmentTarget,
} from "@/components/admin/CoordinatorAssignmentDialog";

interface StaffMemberRow {
  userId: string;
  role: string;
  roles?: string[];
  email: string;
  fullName: string;
  phone?: string | null;
  note?: string;
  lastSignInAt: string | null;
  coordinatorStatus: string | null;
}

interface CoordinatorRow {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  publicContactPhone?: string | null;
  showContactToEntered?: boolean;
  status: string;
  userId: string | null;
  activatedAt: string | null;
  notes: string;
  eventIds: string[];
  canScanEventIds?: string[];
  canSeeContactEventIds?: string[];
  canHandleSupport?: boolean;
}

interface StaffInviteRow {
  id: string;
  email: string;
  role: string;
  status: string;
  note: string;
}

interface StaffPayload {
  members?: StaffMemberRow[];
  coordinators?: CoordinatorRow[];
  invites?: StaffInviteRow[];
}

function generateStrongPassword(length = 14): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "@#$%&*!";
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      const val = buf[0] ?? 0;
      return pool[val % pool.length] ?? pool[0] ?? "X";
    }
    return pool[Math.floor(Math.random() * pool.length)] ?? pool[0]!;
  };

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  return chars.sort(() => Math.random() - 0.5).join("");
}

export function StaffRbacManager({
  myRoles,
  myPermissions,
  myEmail = "",
  onSignedOut,
  events = [],
}: {
  myRoles: readonly string[];
  myPermissions: readonly string[];
  myEmail?: string;
  onSignedOut?: () => Promise<void> | void;
  events?: readonly AdminEventMetaRecord[];
}) {
  const listFn = useServerFn(listStaffAndInvitesAdmin);
  const createAccountFn = useServerFn(createCoordinatorAccountAdmin);
  const resetPasswordFn = useServerFn(resetStaffPasswordAdmin);
  const toggleCoordFn = useServerFn(toggleCoordinatorStatusAdmin);
  const inviteFn = useServerFn(inviteStaffAdmin);
  const removeFn = useServerFn(removeStaffOrCoordinatorAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [staffData, setStaffData] = useState<StaffPayload | null>(null);
  const [permRows, setPermRows] = useState<Array<{ role: string; permission: string }>>([]);

  // Direct account creator state (Email ID + Password)
  const [accFullName, setAccFullName] = useState("");
  const [accEmail, setAccEmail] = useState("");
  const [accPassword, setAccPassword] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [accPhone, setAccPhone] = useState("");
  const [accPreset, setAccPreset] = useState<StaffRolePresetKey | "">("");
  const [accRole, setAccRole] = useState<SelectableStaffRole | "">("");
  const [accEventIds, setAccEventIds] = useState<string[]>([]);
  const [accCanHandleSupport, setAccCanHandleSupport] = useState(false);
  const [accVerifierEnabled, setAccVerifierEnabled] = useState(false);
  const [accIdentityVerified, setAccIdentityVerified] = useState(false);
  const [accCanSeeContact, setAccCanSeeContact] = useState(false);
  const [accPublicPhone, setAccPublicPhone] = useState("");
  const [eventSearch, setEventSearch] = useState("");
  const [assignTarget, setAssignTarget] = useState<CoordinatorAssignmentTarget | null>(null);
  const [disableTarget, setDisableTarget] = useState<CoordinatorRow | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{
    userId?: string | null;
    coordinatorId?: string | null;
    label: string;
    email: string;
    kind: "admin" | "coordinator";
  } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [accNote, setAccNote] = useState("");
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [lastCreatedCreds, setLastCreatedCreds] = useState<{
    email: string;
    password: string;
    role: string;
    roleLabel: string;
    preset: StaffRolePresetKey | "";
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Reset password dialog state
  const [resetTarget, setResetTarget] = useState<{ userId: string; email: string } | null>(null);
  const [resetNewPass, setResetNewPass] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  // Legacy email invite state
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof OPERATIONAL_STAFF_ROLES)[number] | "">("");
  const [note, setNote] = useState("");
  const [inviting, setInviting] = useState(false);

  const canManageTeam = myPermissions.includes("team.manage");
  const canCreateCoordinators = canManageTeam || myPermissions.includes("coordinators.manage");
  const passwordStrength = useMemo(() => evaluatePasswordStrength(accPassword), [accPassword]);
  const allowedRoleGroups = useMemo(
    () =>
      ACTIVE_PANEL_ROLE_GROUPS.map((g) => ({
        group: g.group,
        options: g.options.filter((opt) => canCallerManageRole(myRoles, opt.value)),
      })).filter((g) => g.options.length > 0),
    [myRoles],
  );
  const allowedPresetRoleGroups = useMemo(
    () =>
      STAFF_ROLE_PRESET_GROUPS.map((g) => ({
        group: g.group,
        options: g.options.filter((opt) => canCallerManageRole(myRoles, opt.backendRole)),
      })).filter((g) => g.options.length > 0),
    [myRoles],
  );
  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) => ev.title.toLowerCase().includes(q) || ev.slug.toLowerCase().includes(q),
    );
  }, [events, eventSearch]);

  const eventTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ev of events) {
      if (ev.id) map.set(ev.id, ev.title);
    }
    return map;
  }, [events]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setStaffData((res.staff as StaffPayload | null) ?? null);
      setPermRows((res.rolePermissions ?? []) as Array<{ role: string; permission: string }>);
    } catch {
      toast.error("Could not load RBAC staff & coordinator list.");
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

  const toggleEventSelection = (eventId: string) => {
    setAccEventIds((prev) =>
      prev.includes(eventId) ? prev.filter((id) => id !== eventId) : [...prev, eventId],
    );
  };

  const selectAllEvents = () => {
    setAccEventIds(events.map((ev) => ev.id).filter((id): id is string => Boolean(id)));
  };

  const clearSelectedEvents = () => {
    setAccEventIds([]);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accRole || !accPreset) {
      toast.error("Please select a role first.");
      return;
    }
    if (accRole === "coordinator" && accEventIds.length === 0 && !accCanHandleSupport) {
      toast.error(
        accPreset === "event_coordinator"
          ? "Select at least one event below to assign this Event Coordinator."
          : "Select at least one event or enable Support Desk access for a Coordinator.",
      );
      return;
    }
    if (accRole === "coordinator" && accVerifierEnabled && !accIdentityVerified) {
      toast.error("Confirm identity verification before enabling Entry Verifier.");
      return;
    }
    setCreatingAccount(true);
    try {
      const submittedEmail = accEmail.trim().toLowerCase();
      const submittedPassword = accPassword;
      const submittedRole = accRole;
      const submittedPreset = accPreset;
      const presetMeta = resolveStaffRolePreset(submittedPreset);
      const res = await createAccountFn({
        data: {
          fullName: accFullName,
          email: submittedEmail,
          password: submittedPassword,
          phone: accPhone,
          role: submittedRole,
          eventIds: submittedRole === "coordinator" ? accEventIds : [],
          canHandleSupport: submittedRole === "coordinator" ? accCanHandleSupport : false,
          enableEntryVerifier: submittedRole === "coordinator" ? accVerifierEnabled : false,
          identityVerified: submittedRole === "coordinator" ? accIdentityVerified : false,
          canSeeContact: submittedRole === "coordinator" ? accCanSeeContact : false,
          publicContactPhone: submittedRole === "coordinator" ? accPublicPhone : "",
          note: accNote,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setLastCreatedCreds({
        email: submittedEmail,
        password: submittedPassword,
        role: submittedRole,
        roleLabel: presetMeta?.label ?? ROLE_LABELS[submittedRole] ?? submittedRole,
        preset: submittedPreset,
      });
      setCopiedCreds(false);
      setAccFullName("");
      setAccEmail("");
      setAccPassword("");
      setAccPhone("");
      setAccPreset("");
      setAccRole("");
      setAccEventIds([]);
      setAccCanHandleSupport(false);
      setAccVerifierEnabled(false);
      setAccIdentityVerified(false);
      setAccCanSeeContact(false);
      setAccPublicPhone("");
      setEventSearch("");
      setAccNote("");
      await load();
    } catch {
      toast.error("Could not create coordinator/staff login account.");
    } finally {
      setCreatingAccount(false);
    }
  };

  const copyCreatedCredentials = async () => {
    if (!lastCreatedCreds) return;
    const text = `Techkriti 3.0 (${lastCreatedCreds.roleLabel || ROLE_LABELS[lastCreatedCreds.role] || lastCreatedCreds.role})\nLogin URL: ${window.location.origin}/admin\nEmail ID: ${lastCreatedCreds.email}\nPassword: ${lastCreatedCreds.password}`;
    try {
      await window.navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      toast.success("Login credentials copied to clipboard");
    } catch {
      toast.error("Could not copy automatically. Copy from the box above.");
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      const res = await resetPasswordFn({
        data: { userId: resetTarget.userId, password: resetNewPass },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(`Password updated for ${resetTarget.email}`);
      setResetTarget(null);
      setResetNewPass("");
    } catch {
      toast.error("Could not update password.");
    } finally {
      setResetBusy(false);
    }
  };

  const handleToggleCoordinator = async (coord: CoordinatorRow) => {
    const nextStatus = coord.status === "active" ? "disabled" : "active";
    const res = await toggleCoordFn({
      data: { coordinatorId: coord.id, status: nextStatus },
    });
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    await load();
  };

  const sendInvite = async () => {
    if (!role) {
      toast.error("Select a role first.");
      return;
    }
    setInviting(true);
    try {
      const res = await inviteFn({ data: { email, role, note } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setEmail("");
      setRole("");
      setNote("");
      await load();
    } catch {
      toast.error("Could not create staff invite.");
    } finally {
      setInviting(false);
    }
  };

  const handlePermanentRemove = async () => {
    if (!removeTarget || removing) return;
    setRemoving(true);
    try {
      const res = await removeFn({
        data: {
          userId: removeTarget.userId ?? undefined,
          coordinatorId: removeTarget.coordinatorId ?? undefined,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setRemoveTarget(null);
      await load();
    } catch {
      toast.error("Could not remove account permanently.");
    } finally {
      setRemoving(false);
    }
  };

  const coordinators = staffData?.coordinators ?? [];
  const members = staffData?.members ?? [];
  const adminMembers = members.filter((m) => m.role !== "coordinator");
  const isSuperAdmin = myRoles.includes("super_admin");
  const normalizedMyEmail = myEmail.trim().toLowerCase();

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <MigrationSetupBanner
          migrationFile="0013_staff_coordinators_and_access.sql"
          featureSummary="activate granular RBAC roles and coordinator accounts"
        />
      )}

      {/* Direct Coordinator / Staff Login Account Creator */}
      {canCreateCoordinators && !migrationRequired && (
        <Card className="border-primary/25 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <UserPlus className="h-4 w-4 text-primary" />
              Add Coordinator / Team Member (Email ID &amp; Password)
            </CardTitle>
            <CardDescription>
              Creates an immediately usable email + password login. Coordinators &amp; admins can
              sign in directly from <code>/admin</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleCreateAccount} autoComplete="off" className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-name">Full Name</Label>
                  <Input
                    id="coord-acc-name"
                    name="staff_member_full_name"
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    required
                    value={accFullName}
                    onChange={(e) => setAccFullName(e.target.value)}
                    placeholder="e.g. Raushan Kumar"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-email">Login Email ID</Label>
                  <Input
                    id="coord-acc-email"
                    name="staff_member_contact_email"
                    type="email"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    required
                    value={accEmail}
                    onChange={(e) => setAccEmail(e.target.value)}
                    placeholder="coordinator@kashiit.ac.in"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-password">Temporary Password (min 12 chars)</Label>
                  <div className="flex gap-1.5">
                    <div className="relative flex-1">
                      <Input
                        id="coord-acc-password"
                        name="staff_member_temp_secret"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        required
                        minLength={12}
                        value={accPassword}
                        onChange={(e) => setAccPassword(e.target.value)}
                        placeholder="Min 12 characters"
                        className="pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setAccPassword(generateStrongPassword());
                        setShowPassword(true);
                      }}
                      className="shrink-0"
                    >
                      <RefreshCw className="mr-1 h-3.5 w-3.5" />
                      Generate
                    </Button>
                  </div>
                  {accPassword.length > 0 && (
                    <div className="space-y-1 pt-0.5">
                      <div className="grid grid-cols-4 gap-1">
                        {[1, 2, 3, 4].map((step) => (
                          <div
                            key={step}
                            className={`h-1 rounded-full ${
                              passwordStrength.score >= step
                                ? passwordStrength.score >= 3
                                  ? "bg-success"
                                  : "bg-amber"
                                : "bg-muted"
                            }`}
                          />
                        ))}
                      </div>
                      <p className="mb-0 text-[11px] text-muted-foreground">
                        Strength: <strong>{passwordStrength.label}</strong> · User must change
                        password on first sign-in.
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-role">Role</Label>
                  <select
                    id="coord-acc-role"
                    required
                    value={accPreset}
                    onChange={(e) => {
                      const nextPreset = e.target.value as StaffRolePresetKey | "";
                      setAccPreset(nextPreset);
                      const meta = nextPreset ? resolveStaffRolePreset(nextPreset) : null;
                      setAccRole(meta?.backendRole ?? "");
                      if (meta?.selectAllEventsByDefault) {
                        setAccEventIds(
                          events.map((ev) => ev.id).filter((id): id is string => Boolean(id)),
                        );
                        setAccCanHandleSupport(false);
                        setAccVerifierEnabled(true);
                        setAccIdentityVerified(true);
                        setAccCanSeeContact(true);
                      } else if (meta?.preset === "event_coordinator") {
                        setAccEventIds([]);
                        setAccCanHandleSupport(false);
                        setAccVerifierEnabled(false);
                        setAccIdentityVerified(false);
                        setAccCanSeeContact(true);
                      } else if (meta?.preset === "support_coordinator") {
                        setAccEventIds([]);
                        setAccCanHandleSupport(true);
                        setAccVerifierEnabled(false);
                        setAccIdentityVerified(false);
                        setAccCanSeeContact(true);
                      } else {
                        setAccEventIds([]);
                        setAccCanHandleSupport(false);
                        setAccVerifierEnabled(false);
                        setAccIdentityVerified(false);
                        setAccCanSeeContact(false);
                      }
                    }}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Select a role...</option>
                    {allowedPresetRoleGroups.map((grp) => (
                      <optgroup key={grp.group} label={grp.group}>
                        {grp.options.map((opt) => (
                          <option key={opt.preset} value={opt.preset}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-phone">Mobile Number (optional)</Label>
                  <Input
                    id="coord-acc-phone"
                    value={accPhone}
                    onChange={(e) => setAccPhone(e.target.value)}
                    placeholder="9876543210"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="coord-acc-note">Committee / Note (optional)</Label>
                  <Input
                    id="coord-acc-note"
                    value={accNote}
                    onChange={(e) => setAccNote(e.target.value)}
                    placeholder="e.g. Robotics / Hackathon"
                  />
                </div>
              </div>

              {accRole === "coordinator" && (
                <div className="space-y-2 rounded-xl border border-primary/30 bg-muted/30 p-3">
                  {accPreset === "support_coordinator" && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-foreground">
                      <strong>Support Coordinator:</strong> Handles all student queries assigned to
                      them from <strong>Control Room → Support</strong>, plus{" "}
                      <strong>Duty Attendance</strong>. Event selection below is optional.
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">
                      {accPreset === "event_coordinator"
                        ? `Select Event(s) to Assign (required — ${accEventIds.length} selected)`
                        : accCanHandleSupport
                          ? `Assign Events (optional for Support — ${accEventIds.length} selected)`
                          : `Assign Events (required — ${accEventIds.length} selected)`}
                    </Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {events.length > 0 && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={selectAllEvents}
                          >
                            Select all
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-[11px]"
                            onClick={clearSelectedEvents}
                          >
                            Clear
                          </Button>
                        </>
                      )}
                      {events.length > 6 && (
                        <Input
                          value={eventSearch}
                          onChange={(e) => setEventSearch(e.target.value)}
                          placeholder="Filter events…"
                          className="h-7 w-44 text-xs"
                        />
                      )}
                    </div>
                  </div>
                  {events.length === 0 ? (
                    <p className="mb-0 text-xs text-amber">
                      No events found yet. Create an event first before assigning a coordinator.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {filteredEvents.map((ev) => {
                        if (!ev.id) return null;
                        const checked = accEventIds.includes(ev.id);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => toggleEventSelection(ev.id as string)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                              checked
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-background text-foreground hover:border-primary/40"
                            }`}
                          >
                            {ev.title}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid gap-3 border-t border-border/60 pt-3 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="coord-acc-pub-phone" className="text-xs">
                        Public Contact Phone (shown to entered students)
                      </Label>
                      <Input
                        id="coord-acc-pub-phone"
                        value={accPublicPhone}
                        onChange={(e) => setAccPublicPhone(e.target.value)}
                        placeholder="Optional 10-digit mobile"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">
                          Support Coordinator (ticket desk)
                        </span>
                        <Switch
                          checked={accCanHandleSupport}
                          onCheckedChange={setAccCanHandleSupport}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">Entry verifier (gate duty)</span>
                        <Switch
                          checked={accVerifierEnabled}
                          onCheckedChange={setAccVerifierEnabled}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          Can see participant mobile
                        </span>
                        <Switch checked={accCanSeeContact} onCheckedChange={setAccCanSeeContact} />
                      </div>
                    </div>
                  </div>
                  {accVerifierEnabled && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2 text-xs">
                      <input
                        type="checkbox"
                        checked={accIdentityVerified}
                        onChange={(e) => setAccIdentityVerified(e.target.checked)}
                      />
                      <span>I have verified this person&apos;s identity for gate QR scanning.</span>
                    </label>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={
                    creatingAccount ||
                    !accRole ||
                    accPassword.length < 12 ||
                    (accRole === "coordinator" &&
                      ((!accCanHandleSupport && accEventIds.length === 0) ||
                        (accVerifierEnabled && !accIdentityVerified)))
                  }
                >
                  <Plus className="mr-1.5 h-4 w-4" />
                  {creatingAccount ? "Creating account…" : "Create Login Account"}
                </Button>
              </div>
            </form>

            {lastCreatedCreds && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/40 bg-success/10 p-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <p className="mb-0 font-semibold text-foreground">
                    {lastCreatedCreds.roleLabel} account ready (shown once) — share these temporary
                    login details safely:
                  </p>
                  <p className="mb-0 font-mono text-muted-foreground">
                    ID: <strong className="text-foreground">{lastCreatedCreds.email}</strong> ·
                    Password:{" "}
                    <strong className="text-foreground">{lastCreatedCreds.password}</strong>
                  </p>
                  <p className="mb-0 text-[11px] text-muted-foreground">
                    {lastCreatedCreds.preset === "support_coordinator"
                      ? "Sign-in at /admin opens Support Desk & Duty Attendance. Assign student queries from Admin -> Support."
                      : "On sign-in at /admin, coordinators also see Duty Attendance (profile setup + live selfie & geo-tag)."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={copyCreatedCredentials}
                  >
                    {copiedCreds ? (
                      <Check className="mr-1 h-3.5 w-3.5" />
                    ) : (
                      <Copy className="mr-1 h-3.5 w-3.5" />
                    )}
                    {copiedCreds ? "Copied" : "Copy details"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setLastCreatedCreds(null)}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Assigned Admins & Staff Directory */}
      {!migrationRequired && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center justify-between text-base">
              <span>Assigned Admins &amp; Staff ({adminMembers.length})</span>
            </CardTitle>
            <CardDescription>
              All assigned Admin, Super Admin, and staff accounts with their login activity and
              management actions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
            ) : adminMembers.length === 0 ? (
              <p className="mb-0 text-sm text-muted-foreground">No admin accounts assigned yet.</p>
            ) : (
              <div className="divide-y divide-border">
                {adminMembers.map((m) => {
                  const roleList = m.roles && m.roles.length > 0 ? m.roles : [m.role];
                  const isSelf =
                    normalizedMyEmail !== "" && m.email.trim().toLowerCase() === normalizedMyEmail;
                  const canManageTarget =
                    !isSelf &&
                    m.role !== "super_admin" &&
                    (canManageTeam || canCreateCoordinators) &&
                    canCallerManageRole(myRoles, m.role);

                  return (
                    <div
                      key={m.userId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{m.fullName || m.email || m.userId}</span>
                          {roleList.map((r) => (
                            <Badge
                              key={r}
                              variant={r === "super_admin" ? "default" : "secondary"}
                              className="text-[10px]"
                            >
                              {ROLE_LABELS[r] ?? r}
                            </Badge>
                          ))}
                          {isSelf && (
                            <Badge variant="outline" className="text-[10px]">
                              You
                            </Badge>
                          )}
                        </div>
                        <p className="mb-0 text-xs text-muted-foreground">
                          {m.email || m.userId}
                          {m.phone ? ` · ${m.phone}` : ""}
                          {m.note ? ` · ${m.note}` : ""}
                          {m.lastSignInAt
                            ? ` · Last login: ${formatKolkataDateTime(m.lastSignInAt)}`
                            : " · Never signed in"}
                        </p>
                      </div>
                      {canManageTarget && (
                        <div className="flex flex-wrap items-center gap-2">
                          {m.email && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setResetTarget({ userId: m.userId, email: m.email });
                                setResetNewPass("");
                              }}
                            >
                              <KeyRound className="mr-1 h-3.5 w-3.5" />
                              Reset password
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() =>
                              setRemoveTarget({
                                userId: m.userId,
                                label: m.fullName || m.email || "Admin",
                                email: m.email || m.userId,
                                kind: "admin",
                              })
                            }
                          >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            Remove
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Coordinators Directory */}
      {!migrationRequired && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center justify-between text-base">
              <span>Coordinators ({coordinators.length})</span>
            </CardTitle>
            <CardDescription>
              Manage active/disabled status and password resets for event coordinators.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
            ) : coordinators.length === 0 ? (
              <p className="mb-0 text-sm text-muted-foreground">
                No coordinators created yet. Use the form above to add coordinator IDs &amp;
                passwords.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {coordinators.map((coord) => (
                  <div
                    key={coord.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{coord.fullName}</span>
                        <Badge
                          variant={coord.status === "active" ? "default" : "outline"}
                          className="text-[10px] capitalize"
                        >
                          {coord.status}
                        </Badge>
                        {coord.canHandleSupport && (
                          <Badge variant="secondary" className="text-[10px]">
                            Support Coordinator
                          </Badge>
                        )}
                        {coord.eventIds.length > 0 && (
                          <Badge variant="outline" className="text-[10px]">
                            {coord.eventIds.length < events.length
                              ? `Event Coordinator (${coord.eventIds.length})`
                              : "Registration Coordinator"}
                          </Badge>
                        )}
                      </div>
                      <p className="mb-0 text-xs text-muted-foreground">
                        {coord.email}
                        {coord.phone ? ` · ${coord.phone}` : ""}
                        {coord.notes ? ` · ${coord.notes}` : ""}
                      </p>
                      {coord.canHandleSupport && coord.eventIds.length === 0 && (
                        <p className="mb-0 text-[11px] text-muted-foreground">
                          Handles student queries assigned in Support + Duty Attendance.
                        </p>
                      )}
                      {coord.eventIds.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {coord.eventIds.map((eid) => (
                            <Badge key={eid} variant="secondary" className="text-[10px]">
                              {eventTitleById.get(eid) ?? eid.slice(0, 8)}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    {canCreateCoordinators && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setAssignTarget(coord)}
                        >
                          Edit events / desk
                        </Button>
                        {coord.userId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setResetTarget({
                                userId: coord.userId as string,
                                email: coord.email,
                              });
                              setResetNewPass("");
                            }}
                          >
                            <KeyRound className="mr-1 h-3.5 w-3.5" />
                            Reset password
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={coord.status === "active" ? "outline" : "default"}
                          onClick={() => {
                            if (coord.status === "active") {
                              setDisableTarget(coord);
                            } else {
                              void handleToggleCoordinator(coord);
                            }
                          }}
                        >
                          {coord.status === "active" ? (
                            <>
                              <UserX className="mr-1 h-3.5 w-3.5 text-destructive" />
                              Disable
                            </>
                          ) : (
                            <>
                              <UserCheck className="mr-1 h-3.5 w-3.5" />
                              Enable
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() =>
                            setRemoveTarget({
                              userId: coord.userId,
                              coordinatorId: coord.id,
                              label: coord.fullName,
                              email: coord.email,
                              kind: "coordinator",
                            })
                          }
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" />
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Super Admin Password Rotation & Global Device Logout */}
      {isSuperAdmin && !migrationRequired && (
        <SuperAdminPasswordCard email={myEmail} onSignedOut={onSignedOut} />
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
            <CardTitle className="font-display text-base">
              Invite Organiser / Staff (Pre-approve Email)
            </CardTitle>
            <CardDescription>
              Pre-approves an email so they receive their role automatically after signing in
              (`super_admin` remains CLI-only).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <Label>Staff Email</Label>
              <Input
                name="staff_invite_contact_email"
                type="email"
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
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
                  setRole(e.target.value as (typeof OPERATIONAL_STAFF_ROLES)[number] | "")
                }
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Select a role...</option>
                {allowedRoleGroups
                  .map((grp) => ({
                    ...grp,
                    options: grp.options.filter((o) =>
                      (OPERATIONAL_STAFF_ROLES as readonly string[]).includes(o.value),
                    ),
                  }))
                  .filter((grp) => grp.options.length > 0)
                  .map((grp) => (
                    <optgroup key={grp.group} label={grp.group}>
                      {grp.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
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
            <Button type="button" onClick={() => void sendInvite()} disabled={inviting || !role}>
              <Plus className="mr-1 h-4 w-4" />
              {inviting ? "Creating…" : "Create invite"}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Database Permission Matrix */}
      {!migrationRequired && (
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">Database Permission Matrix</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {matrixByRole
              .filter(([roleName]) => ACTIVE_PANEL_ROLES.has(roleName))
              .map(([roleName, perms]) => (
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
      )}

      {/* Password Reset Dialog */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(open) => !open && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset Password</DialogTitle>
            <DialogDescription>
              Set a new login password for {resetTarget?.email}. They can sign in immediately with
              the new password.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} autoComplete="off" className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="reset-staff-pass">Temporary Password (min 12 characters)</Label>
              <div className="flex gap-2">
                <Input
                  id="reset-staff-pass"
                  name="staff_reset_temp_secret"
                  type="text"
                  autoComplete="new-password"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  minLength={12}
                  value={resetNewPass}
                  onChange={(e) => setResetNewPass(e.target.value)}
                  placeholder="Min 12 characters"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setResetNewPass(generateStrongPassword())}
                >
                  Generate
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={resetBusy || resetNewPass.length < 12}>
                {resetBusy ? "Saving…" : "Update Password"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {/* Edit Coordinator Events & Desk Dialog */}
      <CoordinatorAssignmentDialog
        target={assignTarget}
        events={events}
        onClose={() => setAssignTarget(null)}
        onSaved={() => void load()}
      />

      {/* Confirm Disable Coordinator */}
      <AlertDialog
        open={Boolean(disableTarget)}
        onOpenChange={(open) => !open && setDisableTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable coordinator access?</AlertDialogTitle>
            <AlertDialogDescription>
              {disableTarget?.fullName} ({disableTarget?.email}) will immediately lose access to
              event portals and entry QR scanning on their very next request.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (disableTarget) {
                  void handleToggleCoordinator(disableTarget);
                  setDisableTarget(null);
                }
              }}
            >
              Disable coordinator
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Permanent Remove (Coordinator or Admin) */}
      <AlertDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => !open && !removing && setRemoveTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Permanently remove {removeTarget?.kind === "admin" ? "admin" : "coordinator"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{removeTarget?.label}</strong> ({removeTarget?.email}
              ) from {removeTarget?.kind === "admin" ? "admin staff access" : "Coordinators"},
              deletes their staff/event assignments, and logs out all active sessions on every
              device. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={removing}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void handlePermanentRemove();
              }}
            >
              {removing ? "Removing…" : "Remove permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
