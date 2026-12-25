import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { deleteTeamMemberAdmin } from "@/lib/admin-ops.functions";
import {
  getCoordinatorAccessAdmin,
  listUnifiedDirectoryAdmin,
  saveCoordinatorAccessAdmin,
  saveUnifiedMemberAdmin,
  setStaffTempPasswordAdmin,
  type UnifiedStaffDirectoryEntry,
} from "@/lib/master-modules.functions";
import {
  ALL_GRANULAR_PERMISSION_KEYS,
  evaluatePasswordStrength,
  GRANULAR_PERMISSION_GROUPS,
  ROLE_LABELS,
} from "@/lib/rbac";
import { TEAM_MEMBER_SECTIONS, type TeamMemberCategory } from "@/lib/types/events";
import { PublicAssetUploader } from "@/components/admin/PublicAssetUploader";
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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const COMMITTEE_OPTIONS = [
  "Hospitality",
  "PR and Marketing",
  "Registration",
  "Logistics and Ambience",
  "Creative and Cultural",
  "Tech and Support Team",
  "Organizing Members",
  "Event Leadership",
  "Institutional Leadership",
  "Academic Leadership",
  "Faculty",
];

function generateStrongTempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const syms = "@#$!";
  const all = upper + lower + digits + syms;
  const pick = (pool: string) => pool[Math.floor(Math.random() * pool.length)] ?? "A";
  const chars = [pick(upper), pick(lower), pick(digits), pick(syms)];
  for (let i = 0; i < 10; i++) chars.push(pick(all));
  return chars.sort(() => Math.random() - 0.5).join("");
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!first) return "TK";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${last?.[0] ?? ""}`.toUpperCase();
}

export function UnifiedStaffDirectory({ isSuperAdmin = false }: { isSuperAdmin?: boolean }) {
  const listFn = useServerFn(listUnifiedDirectoryAdmin);
  const saveFn = useServerFn(saveUnifiedMemberAdmin);
  const setPwdFn = useServerFn(setStaffTempPasswordAdmin);
  const deleteTmFn = useServerFn(deleteTeamMemberAdmin);
  const getAccessFn = useServerFn(getCoordinatorAccessAdmin);
  const saveAccessFn = useServerFn(saveCoordinatorAccessAdmin);

  const [entries, setEntries] = useState<UnifiedStaffDirectoryEntry[]>([]);
  const [events, setEvents] = useState<Array<{ id: string; slug: string; title: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState("all");

  // Edit / Create modal
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<UnifiedStaffDirectoryEntry | null>(null);
  const [fName, setFName] = useState("");
  const [fEmail, setFEmail] = useState("");
  const [fPhone, setFPhone] = useState("");
  const [fCategory, setFCategory] = useState<TeamMemberCategory>("coordinator");
  const [fDesignation, setFDesignation] = useState("Member");
  const [fDepartment, setFDepartment] = useState("Hospitality");
  const [fBio, setFBio] = useState("");
  const [fPhotoUrl, setFPhotoUrl] = useState<string | null>(null);
  const [fInstagram, setFInstagram] = useState("");
  const [fLinkedin, setFLinkedin] = useState("");
  const [fWebsite, setFWebsite] = useState("");
  const [fSortOrder, setFSortOrder] = useState(100);
  const [fIsActive, setFIsActive] = useState(true);
  const [fAssignedEvents, setFAssignedEvents] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Set / Reset Temp Password modal
  const [pwdTarget, setPwdTarget] = useState<UnifiedStaffDirectoryEntry | null>(null);
  const [pwdEmail, setPwdEmail] = useState("");
  const [pwdValue, setPwdValue] = useState("");
  const [pwdRole, setPwdRole] = useState<"coordinator" | "admin" | "super_admin">("coordinator");
  const [pwdBusy, setPwdBusy] = useState(false);
  const [issuedCreds, setIssuedCreds] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<UnifiedStaffDirectoryEntry | null>(null);

  // Granular Access & Event Read/Write modal
  const [accessTarget, setAccessTarget] = useState<UnifiedStaffDirectoryEntry | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessSaving, setAccessSaving] = useState(false);
  const [basePerms, setBasePerms] = useState<string[]>([]);
  const [permGrants, setPermGrants] = useState<string[]>([]);
  const [permRevokes, setPermRevokes] = useState<string[]>([]);
  const [eventAccess, setEventAccess] = useState<Record<string, "read" | "write">>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      if (res.ok) {
        setEntries(res.entries);
        setEvents(res.events);
      }
    } catch {
      toast.error("Could not load unified staff & coordinators directory.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (
        filterMode === "leadership" &&
        !["director", "dean", "faculty_head"].includes(e.category)
      ) {
        return false;
      }
      if (filterMode === "event_head" && e.category !== "event_head") return false;
      if (filterMode === "organising_member" && e.category !== "organising_member") return false;
      if (filterMode === "has_login" && !e.hasLogin) return false;
      if (filterMode === "no_login" && e.hasLogin) return false;
      if (
        filterMode.startsWith("dept:") &&
        e.department.trim().toLowerCase() !== filterMode.slice(5).toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.phone.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.designation.toLowerCase().includes(q)
      );
    });
  }, [entries, search, filterMode]);

  const openNew = () => {
    setEditing(null);
    setFName("");
    setFEmail("");
    setFPhone("");
    setFCategory("coordinator");
    setFDesignation("Member");
    setFDepartment("Hospitality");
    setFBio("");
    setFPhotoUrl(null);
    setFInstagram("");
    setFLinkedin("");
    setFWebsite("");
    setFSortOrder(100);
    setFIsActive(true);
    setFAssignedEvents([]);
    setEditOpen(true);
  };

  const openEdit = (row: UnifiedStaffDirectoryEntry) => {
    setEditing(row);
    setFName(row.name);
    setFEmail(row.email);
    setFPhone(row.phone);
    setFCategory(row.category);
    setFDesignation(row.designation);
    setFDepartment(row.department);
    setFBio(row.bio);
    setFPhotoUrl(row.photoUrl);
    setFInstagram(row.instagramUrl);
    setFLinkedin(row.linkedinUrl);
    setFWebsite(row.websiteUrl);
    setFSortOrder(row.sortOrder);
    setFIsActive(row.isActive);
    setFAssignedEvents(row.assignedEventIds);
    setEditOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveFn({
        data: {
          teamMemberId: editing?.teamMemberId ?? null,
          coordinatorId: editing?.coordinatorId ?? null,
          userId: editing?.userId ?? null,
          name: fName,
          email: fEmail || undefined,
          phone: fPhone || undefined,
          photoUrl: fPhotoUrl,
          category: fCategory,
          designation: fDesignation,
          department: fDepartment,
          bio: fBio,
          instagramUrl: fInstagram || null,
          linkedinUrl: fLinkedin || null,
          websiteUrl: fWebsite || null,
          sortOrder: fSortOrder,
          isActive: fIsActive,
          assignedEventIds: fAssignedEvents,
          syncCoordinator: true,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setEditOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save member.");
    } finally {
      setSaving(false);
    }
  };

  const openPasswordModal = (row: UnifiedStaffDirectoryEntry) => {
    setPwdTarget(row);
    setPwdEmail(row.email || "");
    setPwdValue(generateStrongTempPassword());
    setPwdRole(
      row.rbacRoles.includes("super_admin")
        ? "super_admin"
        : row.rbacRoles.includes("admin")
          ? "admin"
          : "coordinator",
    );
    setIssuedCreds(null);
    setCopiedCreds(false);
  };

  const handleSetTempPassword = async () => {
    if (!pwdTarget) return;
    if (!pwdEmail.trim()) {
      toast.error("Enter an email address for login.");
      return;
    }
    const check = evaluatePasswordStrength(pwdValue);
    if (!check.meetsPolicy) {
      toast.error(
        `Password is ${check.label} — use at least 12 characters with mixed character types.`,
      );
      return;
    }
    setPwdBusy(true);
    try {
      const res = await setPwdFn({
        data: {
          email: pwdEmail.trim(),
          fullName: pwdTarget.name,
          password: pwdValue,
          role: pwdRole,
          teamMemberId: pwdTarget.teamMemberId,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setIssuedCreds({
        name: pwdTarget.name,
        email: pwdEmail.trim().toLowerCase(),
        password: pwdValue,
      });
      await load();
    } catch {
      toast.error("Could not set temporary password.");
    } finally {
      setPwdBusy(false);
    }
  };

  const openAccessModal = async (row: UnifiedStaffDirectoryEntry) => {
    if (!row.userId) {
      toast.error("Create a login account for this coordinator first (click Create Login).");
      return;
    }
    setAccessTarget(row);
    setAccessLoading(true);
    try {
      const res = await getAccessFn({ data: { userId: row.userId } });
      if (!res.ok) {
        toast.error(res.message);
        setAccessTarget(null);
        return;
      }
      setBasePerms(res.basePermissions);
      setPermGrants(res.permGrants);
      setPermRevokes(res.permRevokes);
      setEventAccess(res.eventAccess);
    } catch {
      toast.error("Could not load coordinator permissions.");
      setAccessTarget(null);
    } finally {
      setAccessLoading(false);
    }
  };

  const isPermEffective = (key: string) => {
    if (permRevokes.includes(key)) return false;
    return basePerms.includes(key) || permGrants.includes(key);
  };

  const toggleGranularPerm = (key: string) => {
    const currentlyOn = isPermEffective(key);
    const inBase = basePerms.includes(key);
    if (currentlyOn) {
      // Turn OFF
      setPermGrants((g) => g.filter((x) => x !== key));
      if (inBase) {
        setPermRevokes((r) => (r.includes(key) ? r : [...r, key]));
      }
    } else {
      // Turn ON
      setPermRevokes((r) => r.filter((x) => x !== key));
      if (!inBase) {
        setPermGrants((g) => (g.includes(key) ? g : [...g, key]));
      }
    }
  };

  const handleSaveAccess = async () => {
    if (!accessTarget?.userId) return;
    setAccessSaving(true);
    try {
      const res = await saveAccessFn({
        data: {
          userId: accessTarget.userId,
          coordinatorId: accessTarget.coordinatorId,
          permGrants,
          permRevokes,
          eventAccess,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setAccessTarget(null);
      await load();
    } catch {
      toast.error("Could not save coordinator permissions.");
    } finally {
      setAccessSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.teamMemberId) {
      const res = await deleteTmFn({ data: { id: deleteTarget.teamMemberId } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
    }
    setDeleteTarget(null);
    await load();
  };

  const toggleEvent = (eid: string) => {
    setFAssignedEvents((prev) =>
      prev.includes(eid) ? prev.filter((id) => id !== eid) : [...prev, eid],
    );
  };

  const copyCreds = async () => {
    if (!issuedCreds) return;
    await navigator.clipboard.writeText(
      `Techkriti 3.0 Coordinator Login\nName: ${issuedCreds.name}\nEmail: ${issuedCreds.email}\nTemporary Password: ${issuedCreds.password}\nPortal: ${window.location.origin}/admin`,
    );
    setCopiedCreds(true);
    toast.success("Credentials copied to clipboard.");
  };

  const stats = useMemo(() => {
    const total = entries.length;
    const withLogin = entries.filter((e) => e.hasLogin).length;
    const withPhoto = entries.filter((e) => Boolean(e.photoUrl)).length;
    return { total, withLogin, withPhoto };
  }, [entries]);

  return (
    <div className="space-y-6">
      {/* Header & Security Note */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" />
              All Staff &amp; Coordinators Directory ({filtered.length} / {stats.total})
            </CardTitle>
            <CardDescription>
              Single source of truth for all non-participant users, leadership, organising members
              &amp; coordinators. Any edit here updates the public website and coordinator
              dashboards automatically.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{stats.withLogin} Active Logins</Badge>
            <Badge variant="outline">{stats.withPhoto} Photos</Badge>
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={cn("mr-1 h-3.5 w-3.5", loading && "animate-spin")} />
              Refresh
            </Button>
            {isSuperAdmin && (
              <Button size="sm" onClick={openNew}>
                <UserPlus className="mr-1 h-4 w-4" />
                Add Coordinator / Staff
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <span>
              <strong>Password Security:</strong> Supabase Auth hashes all passwords one-way, so
              existing passwords cannot be read back in plaintext. Super Admin can click{" "}
              <strong>Set / Reset Password</strong> on any row to assign a new one-time temporary
              password and copy it immediately.
            </span>
          </div>

          {/* Search & Quick Filters */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: "all", label: "All" },
                { key: "leadership", label: "Leadership" },
                { key: "event_head", label: "Event Heads" },
                { key: "organising_member", label: "Organizing" },
                { key: "dept:Hospitality", label: "Hospitality" },
                { key: "dept:PR and Marketing", label: "PR & Marketing" },
                { key: "dept:Registration", label: "Registration" },
                { key: "dept:Logistics and Ambience", label: "Logistics" },
                { key: "dept:Creative and Cultural", label: "Creative" },
                { key: "dept:Tech and Support Team", label: "Tech & Support" },
                { key: "has_login", label: "Has Login" },
                { key: "no_login", label: "No Login Yet" },
              ].map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setFilterMode(pill.key)}
                  className={cn(
                    "cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    filterMode === pill.key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:border-primary/40",
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="relative w-full lg:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, phone, dept…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          {/* Unified List Table */}
          {loading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Loading directory…</p>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No staff or coordinators match your filter.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="p-3">Member</th>
                    <th className="p-3">Committee / Dept</th>
                    <th className="p-3">Website Role</th>
                    <th className="p-3">Contact</th>
                    <th className="p-3">Portal Login &amp; RBAC</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => (
                    <tr
                      key={row.key}
                      className="border-b border-border/50 transition-colors last:border-b-0 hover:bg-muted/30"
                    >
                      <td className="p-3">
                        <div className="flex items-center gap-3">
                          {row.photoUrl ? (
                            <img
                              src={row.photoUrl}
                              alt={row.name}
                              className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-border"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-bold text-primary">
                              {getInitials(row.name)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="mb-0 truncate text-sm font-semibold">{row.name}</p>
                            <Badge
                              variant={row.isActive ? "secondary" : "outline"}
                              className="mt-0.5 text-[10px]"
                            >
                              {row.isActive ? "Live on site" : "Hidden"}
                            </Badge>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="font-medium">{row.department || "—"}</span>
                        {row.assignedEventIds.length > 0 && (
                          <p className="mb-0 text-[11px] text-muted-foreground">
                            {row.assignedEventIds.length} event
                            {row.assignedEventIds.length === 1 ? "" : "s"} assigned
                          </p>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className="text-[11px]">
                          {row.designation || row.category}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <p className="mb-0 truncate text-xs">{row.email || "No email"}</p>
                        <p className="mb-0 text-[11px] text-muted-foreground">
                          {row.phone || "No phone"}
                        </p>
                      </td>
                      <td className="p-3">
                        {row.hasLogin ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="default" className="text-[10px]">
                              <ShieldCheck className="mr-1 h-2.5 w-2.5" />
                              Active
                            </Badge>
                            {row.rbacRoles.map((r) => (
                              <Badge key={r} variant="secondary" className="text-[10px]">
                                {ROLE_LABELS[r] ?? r}
                              </Badge>
                            ))}
                            {row.mustChangePassword && (
                              <Badge variant="outline" className="text-[10px] text-amber">
                                Temp Pwd
                              </Badge>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Not provisioned</span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        {isSuperAdmin && (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => openEdit(row)}
                            >
                              <Pencil className="mr-1 h-3 w-3" />
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => void openAccessModal(row)}
                              title="Grant/revoke Super Admin powers and per-event Read/Write access"
                            >
                              <Shield className="mr-1 h-3 w-3 text-primary" />
                              Powers
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => openPasswordModal(row)}
                              title="Set or reset temporary login password"
                            >
                              <KeyRound className="mr-1 h-3 w-3" />
                              {row.hasLogin ? "Reset Pwd" : "Create Login"}
                            </Button>
                            {row.teamMemberId && (
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-destructive hover:text-destructive"
                                onClick={() => setDeleteTarget(row)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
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

      {/* Unified Edit / Create Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Add New Coordinator / Staff"}
            </DialogTitle>
            <DialogDescription>
              Updates sync across the main website (`#organisers`), committee filters, and
              coordinator dashboards.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>Full Name</Label>
              <Input value={fName} onChange={(e) => setFName(e.target.value)} />
            </div>
            <div>
              <Label>Section / Tier</Label>
              <select
                value={fCategory}
                onChange={(e) => setFCategory(e.target.value as TeamMemberCategory)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {TEAM_MEMBER_SECTIONS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.number}. {s.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Committee / Department (e.g. Hospitality)</Label>
              <Input
                list="tk-unified-depts"
                value={fDepartment}
                onChange={(e) => setFDepartment(e.target.value)}
                placeholder="Hospitality"
              />
              <datalist id="tk-unified-depts">
                {COMMITTEE_OPTIONS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
            <div>
              <Label>Role / Designation</Label>
              <Input
                value={fDesignation}
                onChange={(e) => setFDesignation(e.target.value)}
                placeholder="Team Lead / Member / Event Head"
              />
            </div>
            <div>
              <Label>Sort Order</Label>
              <Input
                type="number"
                value={fSortOrder}
                onChange={(e) => setFSortOrder(Number(e.target.value) || 0)}
              />
            </div>
            <div>
              <Label>Email (links coordinator dashboard)</Label>
              <Input
                type="email"
                value={fEmail}
                onChange={(e) => setFEmail(e.target.value)}
                placeholder="name@kashiit.ac.in"
              />
            </div>
            <div>
              <Label>Mobile Number</Label>
              <Input
                value={fPhone}
                onChange={(e) => setFPhone(e.target.value)}
                placeholder="+91 9876543210"
              />
            </div>
            <div>
              <Label>Instagram URL (https://)</Label>
              <Input value={fInstagram} onChange={(e) => setFInstagram(e.target.value)} />
            </div>
            <div>
              <Label>LinkedIn URL (https://)</Label>
              <Input value={fLinkedin} onChange={(e) => setFLinkedin(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <Label>GitHub / Website URL (https://)</Label>
              <Input value={fWebsite} onChange={(e) => setFWebsite(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <Label>Short Bio / Duties</Label>
              <Textarea rows={2} value={fBio} onChange={(e) => setFBio(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <PublicAssetUploader
                folder="site"
                label="Profile Photo (512×512 circular)"
                targetWidth={512}
                targetHeight={512}
                value={fPhotoUrl}
                onChange={setFPhotoUrl}
              />
            </div>

            {events.length > 0 && (
              <div className="sm:col-span-2">
                <Label>Assigned Events (for Coordinator Portal &amp; QR Desk)</Label>
                <div className="mt-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border p-2.5">
                  {events.map((ev) => {
                    const selected = fAssignedEvents.includes(ev.id);
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => toggleEvent(ev.id)}
                        className={cn(
                          "cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground",
                        )}
                      >
                        {ev.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 sm:col-span-2">
              <Switch checked={fIsActive} onCheckedChange={setFIsActive} id="uni-active" />
              <Label htmlFor="uni-active">Visible on public website</Label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              {saving ? "Saving…" : "Save & Sync Everywhere"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Set / Reset Temporary Password Modal */}
      <Dialog open={Boolean(pwdTarget)} onOpenChange={(o) => !o && setPwdTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Temporary Login Password</DialogTitle>
            <DialogDescription>
              {pwdTarget?.name} — assigns a one-time temporary password (min 12 chars) and sets{" "}
              <code>must_change_password</code>.
            </DialogDescription>
          </DialogHeader>

          {issuedCreds ? (
            <div className="space-y-3 rounded-xl border border-success/40 bg-success/10 p-4 text-xs">
              <p className="mb-0 font-semibold text-success">
                Login ready! Copy and share this temporary password once:
              </p>
              <div className="space-y-1 font-mono">
                <p className="mb-0">Email: {issuedCreds.email}</p>
                <p className="mb-0">Temp Password: {issuedCreds.password}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void copyCreds()}>
                {copiedCreds ? (
                  <Check className="mr-1 h-3.5 w-3.5" />
                ) : (
                  <Copy className="mr-1 h-3.5 w-3.5" />
                )}
                {copiedCreds ? "Copied" : "Copy Credentials"}
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <Label>Login Email</Label>
                <Input
                  type="email"
                  value={pwdEmail}
                  onChange={(e) => setPwdEmail(e.target.value)}
                  placeholder="coordinator@kashiit.ac.in"
                />
              </div>
              <div>
                <Label>Portal Role</Label>
                <select
                  value={pwdRole}
                  onChange={(e) =>
                    setPwdRole(e.target.value as "coordinator" | "admin" | "super_admin")
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="coordinator">Coordinator</option>
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label>Temporary Password (min 12 chars)</Label>
                  <button
                    type="button"
                    onClick={() => setPwdValue(generateStrongTempPassword())}
                    className="cursor-pointer text-xs text-primary hover:underline"
                  >
                    Regenerate
                  </button>
                </div>
                <Input
                  value={pwdValue}
                  onChange={(e) => setPwdValue(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setPwdTarget(null)}>
              Close
            </Button>
            {!issuedCreds && (
              <Button onClick={() => void handleSetTempPassword()} disabled={pwdBusy}>
                {pwdBusy ? "Setting…" : "Set Password"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Granular Powers & Per-Event Read/Write Modal */}
      <Dialog open={Boolean(accessTarget)} onOpenChange={(o) => !o && setAccessTarget(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary" />
              Powers &amp; Event Access — {accessTarget?.name}
            </DialogTitle>
            <DialogDescription>
              Grant or revoke any individual Super Admin power and assign per-event Read or Read
              &amp; Write access. Takes effect immediately.
            </DialogDescription>
          </DialogHeader>

          {accessLoading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Loading current powers…
            </p>
          ) : (
            <div className="space-y-6">
              {/* Quick Power Presets */}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPermRevokes([]);
                    setPermGrants(
                      ALL_GRANULAR_PERMISSION_KEYS.filter((k) => !basePerms.includes(k)),
                    );
                  }}
                >
                  Grant All Super Admin Powers
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPermGrants([]);
                    setPermRevokes([]);
                  }}
                >
                  Reset to Role Defaults
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  onClick={() => {
                    setPermGrants([]);
                    setPermRevokes([...basePerms]);
                  }}
                >
                  Revoke All Powers
                </Button>
              </div>

              {/* Per-Event Read / Write Table */}
              {events.length > 0 && (
                <div className="space-y-2">
                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Per-Event Access (None / Read Only / Read &amp; Write)
                  </Label>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-border">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-muted/90 text-left uppercase tracking-wider text-muted-foreground">
                        <tr className="border-b border-border">
                          <th className="p-2.5">Event</th>
                          <th className="p-2.5 text-right">Access Mode</th>
                        </tr>
                      </thead>
                      <tbody>
                        {events.map((ev) => {
                          const mode = eventAccess[ev.id] ?? "none";
                          return (
                            <tr key={ev.id} className="border-b border-border/50 last:border-b-0">
                              <td className="p-2.5 font-medium">{ev.title}</td>
                              <td className="p-2.5 text-right">
                                <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
                                  {(
                                    [
                                      { k: "none", label: "None" },
                                      { k: "read", label: "Read" },
                                      { k: "write", label: "Read & Write" },
                                    ] as const
                                  ).map((opt) => (
                                    <button
                                      key={opt.k}
                                      type="button"
                                      onClick={() => {
                                        setEventAccess((prev) => {
                                          const next = { ...prev };
                                          if (opt.k === "none") delete next[ev.id];
                                          else next[ev.id] = opt.k;
                                          return next;
                                        });
                                      }}
                                      className={cn(
                                        "cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                                        mode === opt.k
                                          ? opt.k === "write"
                                            ? "bg-primary text-primary-foreground"
                                            : opt.k === "read"
                                              ? "bg-amber-500 text-slate-950"
                                              : "bg-background text-foreground shadow-xs"
                                          : "text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Grouped Super Admin Powers */}
              <div className="space-y-4">
                {GRANULAR_PERMISSION_GROUPS.map((grp) => (
                  <div key={grp.group} className="rounded-xl border border-border p-3.5">
                    <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-primary">
                      {grp.group}
                    </p>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {grp.items.map((item) => {
                        const effective = isPermEffective(item.key);
                        const isCustomGranted = !basePerms.includes(item.key) && effective;
                        const isCustomRevoked = basePerms.includes(item.key) && !effective;
                        return (
                          <div
                            key={item.key}
                            className="flex items-start justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold">{item.label}</span>
                                {isCustomGranted && (
                                  <Badge variant="default" className="text-[9px]">
                                    +Granted
                                  </Badge>
                                )}
                                {isCustomRevoked && (
                                  <Badge variant="destructive" className="text-[9px]">
                                    -Revoked
                                  </Badge>
                                )}
                              </div>
                              <p className="mb-0 mt-0.5 text-[11px] text-muted-foreground">
                                {item.description}
                              </p>
                            </div>
                            <Switch
                              checked={effective}
                              onCheckedChange={() => toggleGranularPerm(item.key)}
                              aria-label={item.label}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setAccessTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleSaveAccess()}
              disabled={accessLoading || accessSaving}
            >
              {accessSaving ? "Saving…" : "Save Powers & Event Access"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the member from the public website directory.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
