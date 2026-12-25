import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Award, Camera, Lock, Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import {
  deleteSponsorAdmin,
  deleteTeamMemberAdmin,
  listTeamAndSponsorsAdmin,
  upsertSponsorAdmin,
  upsertTeamMemberAdmin,
} from "@/lib/admin-ops.functions";
import { TEAM_MEMBER_SECTIONS, type TeamMemberCategory } from "@/lib/types/events";
import { SPONSOR_CATEGORIES } from "@/lib/validation/admin";
import { MigrationSetupBanner } from "@/components/admin/MigrationSetupBanner";
import { PublicAssetUploader } from "@/components/admin/PublicAssetUploader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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
import { cn } from "@/lib/utils";

interface TeamMemberRow {
  id: string;
  name: string;
  designation: string;
  department: string;
  category: TeamMemberCategory;
  bio: string;
  photo_url: string | null;
  email: string | null;
  phone: string | null;
  social: { linkedin?: string; instagram?: string; website?: string };
  sort_order: number;
  is_active: boolean;
}

interface SponsorRow {
  id: string;
  name: string;
  category: (typeof SPONSOR_CATEGORIES)[number];
  logo_url: string | null;
  website_url: string | null;
  sort_order: number;
  is_active: boolean;
}

const SUGGESTED_DEPARTMENTS = [
  "Hospitality",
  "PR and Marketing",
  "Registration",
  "Logistics and Ambience",
  "Creative and Cultural",
  "Tech and Support Team",
  "24-Hour Hackathon",
  "Tech Exhibition",
  "Gaming Arena",
  "Web Sprint",
  "Debugging Contest",
  "Startup Expo",
  "Discipline",
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!first) return "TK";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${last?.[0] ?? ""}`.toUpperCase();
}

export function TeamSponsorsManager({ isSuperAdmin = false }: { isSuperAdmin?: boolean }) {
  const listFn = useServerFn(listTeamAndSponsorsAdmin);
  const upsertMemberFn = useServerFn(upsertTeamMemberAdmin);
  const deleteMemberFn = useServerFn(deleteTeamMemberAdmin);
  const upsertSponsorFn = useServerFn(upsertSponsorAdmin);
  const deleteSponsorFn = useServerFn(deleteSponsorAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [serverCanManageTeam, setServerCanManageTeam] = useState(isSuperAdmin);
  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [sponsors, setSponsors] = useState<SponsorRow[]>([]);

  const [activeTierFilter, setActiveTierFilter] = useState<"all" | TeamMemberCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [memberDialogOpen, setMemberDialogOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMemberRow | null>(null);
  const [mName, setMName] = useState("");
  const [mCategory, setMCategory] = useState<TeamMemberCategory>("coordinator");
  const [mDesignation, setMDesignation] = useState("");
  const [mDepartment, setMDepartment] = useState("");
  const [mBio, setMBio] = useState("");
  const [mPhotoUrl, setMPhotoUrl] = useState<string | null>(null);
  const [mEmail, setMEmail] = useState("");
  const [mPhone, setMPhone] = useState("");
  const [mInstagram, setMInstagram] = useState("");
  const [mLinkedin, setMLinkedin] = useState("");
  const [mWebsite, setMWebsite] = useState("");
  const [mSort, setMSort] = useState(100);
  const [mActive, setMActive] = useState(true);
  const [savingMember, setSavingMember] = useState(false);

  const [sponsorDialogOpen, setSponsorDialogOpen] = useState(false);
  const [editingSponsor, setEditingSponsor] = useState<SponsorRow | null>(null);
  const [sName, setSName] = useState("");
  const [sCategory, setSCategory] = useState<(typeof SPONSOR_CATEGORIES)[number]>("Partner");
  const [sLogoUrl, setSLogoUrl] = useState<string | null>(null);
  const [sWebsiteUrl, setSWebsiteUrl] = useState("");
  const [sSort, setSSort] = useState(100);
  const [sActive, setSActive] = useState(true);
  const [savingSponsor, setSavingSponsor] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    kind: "member" | "sponsor";
    id: string;
    name: string;
  } | null>(null);

  const canEditTeam = isSuperAdmin && serverCanManageTeam;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setServerCanManageTeam(
        typeof res.canManageTeam === "boolean" ? res.canManageTeam : isSuperAdmin,
      );
      setMembers(
        ((res.teamMembers ?? []) as unknown as TeamMemberRow[]).map((m) => ({
          ...m,
          category: m.category || "organising_member",
        })),
      );
      setSponsors((res.sponsors ?? []) as unknown as SponsorRow[]);
    } catch {
      toast.error("Could not load Team & Sponsors CMS.");
    } finally {
      setLoading(false);
    }
  }, [listFn, isSuperAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const knownDepartments = useMemo(() => {
    const set = new Set<string>(SUGGESTED_DEPARTMENTS);
    for (const m of members) {
      if (m.category === "coordinator" && m.department.trim()) {
        set.add(m.department.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [members]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (activeTierFilter !== "all" && m.category !== activeTierFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.designation.toLowerCase().includes(q) ||
        m.department.toLowerCase().includes(q) ||
        m.bio.toLowerCase().includes(q)
      );
    });
  }, [members, activeTierFilter, searchQuery]);

  const membersByCategory = useMemo(() => {
    const map: Record<TeamMemberCategory, TeamMemberRow[]> = {
      director: [],
      dean: [],
      faculty_head: [],
      event_head: [],
      organising_member: [],
      coordinator: [],
    };
    for (const m of filteredMembers) {
      const cat = m.category in map ? m.category : "organising_member";
      map[cat].push(m);
    }
    return map;
  }, [filteredMembers]);

  const coordinatorDepts = useMemo(() => {
    const map = new Map<string, TeamMemberRow[]>();
    for (const c of membersByCategory.coordinator) {
      const dept = c.department.trim() || "General Coordinators";
      const list = map.get(dept) ?? [];
      list.push(c);
      map.set(dept, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [membersByCategory.coordinator]);

  const openNewMember = (defaultCategory: TeamMemberCategory = "coordinator", defaultDept = "") => {
    if (!canEditTeam) return;
    setEditingMember(null);
    setMCategory(defaultCategory);
    setMName("");
    setMDesignation(
      defaultCategory === "director"
        ? "Institutional Leadership"
        : defaultCategory === "dean"
          ? "Academic Leadership"
          : defaultCategory === "faculty_head"
            ? "Faculty Leadership"
            : defaultCategory === "event_head"
              ? "Event Head"
              : defaultCategory === "organising_member"
                ? "Organising Member"
                : "Event Coordinator",
    );
    setMDepartment(
      defaultDept ||
        (defaultCategory === "director" || defaultCategory === "dean"
          ? "Administration"
          : defaultCategory === "faculty_head"
            ? "Faculty"
            : ""),
    );
    setMBio("");
    setMPhotoUrl(null);
    setMEmail("");
    setMPhone("");
    setMInstagram("");
    setMLinkedin("");
    setMWebsite("");
    const sameCat = members.filter((m) => m.category === defaultCategory);
    setMSort((sameCat[sameCat.length - 1]?.sort_order ?? 0) + 10);
    setMActive(true);
    setMemberDialogOpen(true);
  };

  const openEditMember = (row: TeamMemberRow) => {
    if (!canEditTeam) return;
    setEditingMember(row);
    setMCategory(row.category || "organising_member");
    setMName(row.name);
    setMDesignation(row.designation);
    setMDepartment(row.department);
    setMBio(row.bio);
    setMPhotoUrl(row.photo_url);
    setMEmail(row.email ?? "");
    setMPhone(row.phone ?? "");
    setMInstagram(row.social?.instagram ?? "");
    setMLinkedin(row.social?.linkedin ?? "");
    setMWebsite(row.social?.website ?? "");
    setMSort(row.sort_order);
    setMActive(row.is_active);
    setMemberDialogOpen(true);
  };

  const saveMember = async () => {
    setSavingMember(true);
    try {
      const res = await upsertMemberFn({
        data: {
          ...(editingMember ? { id: editingMember.id } : {}),
          name: mName,
          category: mCategory,
          designation: mDesignation,
          department: mDepartment,
          bio: mBio,
          photoUrl: mPhotoUrl,
          email: mEmail || null,
          phone: mPhone || null,
          instagramUrl: mInstagram || null,
          linkedinUrl: mLinkedin || null,
          websiteUrl: mWebsite || null,
          sortOrder: mSort,
          isActive: mActive,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setMemberDialogOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save team member.");
    } finally {
      setSavingMember(false);
    }
  };

  const openNewSponsor = () => {
    setEditingSponsor(null);
    setSName("");
    setSCategory("Partner");
    setSLogoUrl(null);
    setSWebsiteUrl("");
    setSSort((sponsors[sponsors.length - 1]?.sort_order ?? 0) + 10);
    setSActive(true);
    setSponsorDialogOpen(true);
  };

  const openEditSponsor = (row: SponsorRow) => {
    setEditingSponsor(row);
    setSName(row.name);
    setSCategory(row.category);
    setSLogoUrl(row.logo_url);
    setSWebsiteUrl(row.website_url ?? "");
    setSSort(row.sort_order);
    setSActive(row.is_active);
    setSponsorDialogOpen(true);
  };

  const saveSponsor = async () => {
    setSavingSponsor(true);
    try {
      const res = await upsertSponsorFn({
        data: {
          ...(editingSponsor ? { id: editingSponsor.id } : {}),
          name: sName,
          category: sCategory,
          logoUrl: sLogoUrl,
          websiteUrl: sWebsiteUrl || null,
          sortOrder: sSort,
          isActive: sActive,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setSponsorDialogOpen(false);
      await load();
    } catch {
      toast.error("Could not save sponsor.");
    } finally {
      setSavingSponsor(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res =
        deleteTarget.kind === "member"
          ? await deleteMemberFn({ data: { id: deleteTarget.id } })
          : await deleteSponsorFn({ data: { id: deleteTarget.id } });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setDeleteTarget(null);
      await load();
    } catch {
      toast.error("Delete failed.");
    }
  };

  const renderMemberCard = (m: TeamMemberRow) => (
    <div
      key={m.id}
      className="flex items-start justify-between gap-3 rounded-xl border border-border bg-background/40 p-4 transition-colors hover:border-primary/40"
    >
      <div className="flex min-w-0 items-start gap-3">
        <button
          type="button"
          onClick={() => openEditMember(m)}
          disabled={!canEditTeam}
          title={canEditTeam ? "Change photo & edit details" : undefined}
          className={cn(
            "group relative h-12 w-12 shrink-0 overflow-hidden rounded-full ring-1 ring-border",
            canEditTeam && "cursor-pointer hover:ring-primary",
          )}
        >
          {m.photo_url ? (
            <img src={m.photo_url} alt={m.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-primary/12 text-xs font-bold text-primary">
              {getInitials(m.name)}
            </div>
          )}
          {canEditTeam && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
              <Camera className="h-4 w-4 text-white" />
            </span>
          )}
        </button>
        <div className="min-w-0">
          <p className="mb-0 truncate text-sm font-semibold">{m.name}</p>
          <p className="mb-0 truncate text-xs text-muted-foreground">
            {m.designation}
            {m.department ? ` · ${m.department}` : ""}
          </p>
          {m.bio && (
            <p className="mb-0 mt-1 line-clamp-2 text-[11px] text-muted-foreground/90">{m.bio}</p>
          )}
          <div className="mt-1.5 flex items-center gap-1.5">
            <Badge variant={m.is_active ? "secondary" : "outline"} className="text-[10px]">
              {m.is_active ? "Visible" : "Hidden"}
            </Badge>
            <span className="font-mono text-[10px] text-muted-foreground">#{m.sort_order}</span>
          </div>
        </div>
      </div>
      {canEditTeam && (
        <div className="flex shrink-0 gap-1">
          <Button
            size="icon"
            variant="ghost"
            title="Edit name & photo"
            onClick={() => openEditMember(m)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            title="Delete member"
            className="text-destructive hover:text-destructive"
            onClick={() => setDeleteTarget({ kind: "member", id: m.id, name: m.name })}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-8">
      {migrationRequired && (
        <MigrationSetupBanner
          migrationFile="0039_team_member_categories.sql"
          featureSummary="activate 6-tier Leadership & Coordinators CMS"
        />
      )}

      {!canEditTeam && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Read-only view: Only <strong>Super Admin</strong> can add, edit, change photos, or
            delete leadership and coordinator profiles.
          </span>
        </div>
      )}

      {/* 6-Tier Leadership & Coordinators CMS */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="space-y-4">
          <div className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="font-display flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-primary" />
                Leadership &amp; Coordinators CMS ({members.length})
              </CardTitle>
              <CardDescription>
                Manage 01 Director, 02 Dean, 03 Faculty Head, 04 Event Heads, 05 Organising Members
                &amp; 06 Department-wise Coordinators shown on the home page.
              </CardDescription>
            </div>
            {canEditTeam && (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  openNewMember(activeTierFilter === "all" ? "coordinator" : activeTierFilter)
                }
                disabled={migrationRequired}
              >
                <Plus className="mr-1 h-4 w-4" />
                Add member
              </Button>
            )}
          </div>

          {/* Tier Filter Pills & Search */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTierFilter("all")}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  activeTierFilter === "all"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:border-primary/40",
                )}
              >
                All ({members.length})
              </button>
              {TEAM_MEMBER_SECTIONS.map((sec) => {
                const count = members.filter((m) => m.category === sec.key).length;
                return (
                  <button
                    key={sec.key}
                    type="button"
                    onClick={() => setActiveTierFilter(sec.key)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      activeTierFilter === sec.key
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:border-primary/40",
                    )}
                  >
                    {sec.number}. {sec.title} ({count})
                  </button>
                );
              })}
            </div>
            <div className="relative w-full lg:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, dept, event…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-8">
          {loading ? (
            <p className="mb-0 py-6 text-center text-sm text-muted-foreground">Loading team…</p>
          ) : (
            TEAM_MEMBER_SECTIONS.filter(
              (sec) => activeTierFilter === "all" || activeTierFilter === sec.key,
            ).map((sec) => {
              const items = membersByCategory[sec.key];

              if (sec.key === "coordinator") {
                return (
                  <div key={sec.key} className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                      <div>
                        <h3 className="font-display text-sm font-bold">
                          {sec.number}. {sec.title} ({items.length})
                        </h3>
                        <p className="text-xs text-muted-foreground">{sec.subtitle}</p>
                      </div>
                      {canEditTeam && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openNewMember("coordinator")}
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          Add to new / existing dept
                        </Button>
                      )}
                    </div>

                    {coordinatorDepts.length === 0 ? (
                      <p className="py-4 text-center text-xs text-muted-foreground">
                        No coordinators match the current filter.
                      </p>
                    ) : (
                      <div className="space-y-5">
                        {coordinatorDepts.map(([deptName, deptMembers]) => (
                          <div
                            key={deptName}
                            className="rounded-xl border border-border/70 bg-muted/20 p-4"
                          >
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-display text-sm font-semibold">
                                  {deptName}
                                </span>
                                <Badge variant="secondary" className="text-[10px]">
                                  {deptMembers.length}
                                </Badge>
                              </div>
                              {canEditTeam && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs"
                                  onClick={() => openNewMember("coordinator", deptName)}
                                >
                                  <Plus className="mr-1 h-3 w-3" />
                                  Add to {deptName}
                                </Button>
                              )}
                            </div>
                            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                              {deptMembers.map(renderMemberCard)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div key={sec.key} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div>
                      <h3 className="font-display text-sm font-bold">
                        {sec.number}. {sec.title} ({items.length})
                      </h3>
                      <p className="text-xs text-muted-foreground">{sec.subtitle}</p>
                    </div>
                    {canEditTeam && (
                      <Button size="sm" variant="outline" onClick={() => openNewMember(sec.key)}>
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        Add {sec.singleton ? sec.title : sec.title.replace(/s$/, "")}
                      </Button>
                    )}
                  </div>

                  {items.length === 0 ? (
                    <p className="py-3 text-xs text-muted-foreground">
                      No entries yet in {sec.title}.{" "}
                      {canEditTeam ? "Click Add above to create one." : ""}
                    </p>
                  ) : (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {items.map(renderMemberCard)}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Sponsors Section */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Award className="h-4 w-4 text-amber" />
              Sponsors &amp; Partners ({sponsors.length})
            </CardTitle>
            <CardDescription>Title, Platinum, Gold, Silver and Community partners</CardDescription>
          </div>
          <Button type="button" size="sm" onClick={openNewSponsor} disabled={migrationRequired}>
            <Plus className="mr-1 h-4 w-4" />
            Add sponsor
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="mb-0 py-6 text-center text-sm text-muted-foreground">Loading sponsors…</p>
          ) : sponsors.length === 0 ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">
              No sponsors added yet.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {sponsors.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border p-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {s.logo_url ? (
                      <img
                        src={s.logo_url}
                        alt={s.name}
                        className="h-11 w-14 shrink-0 rounded-lg border border-border bg-white object-contain p-1"
                      />
                    ) : (
                      <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-bold">
                        LOGO
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="mb-0 truncate text-sm font-semibold">{s.name}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <Badge variant="secondary" className="text-[10px]">
                          {s.category}
                        </Badge>
                        <Badge
                          variant={s.is_active ? "outline" : "secondary"}
                          className="text-[10px]"
                        >
                          {s.is_active ? "Active" : "Hidden"}
                        </Badge>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEditSponsor(s)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTarget({ kind: "sponsor", id: s.id, name: s.name })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Member Modal */}
      <Dialog open={memberDialogOpen} onOpenChange={setMemberDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingMember ? "Edit profile & photo" : "Add new member"}</DialogTitle>
            <DialogDescription>
              Updates appear immediately in the home page Leadership &amp; Organising Team section.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Section / Tier</Label>
              <select
                value={mCategory}
                onChange={(e) => setMCategory(e.target.value as TeamMemberCategory)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {TEAM_MEMBER_SECTIONS.map((sec) => (
                  <option key={sec.key} value={sec.key}>
                    {sec.number}. {sec.title} — {sec.subtitle}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Full name</Label>
              <Input
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                placeholder="e.g. Dr. Rajesh Kumar"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Role / Designation</Label>
                <Input
                  value={mDesignation}
                  onChange={(e) => setMDesignation(e.target.value)}
                  placeholder="Director / Event Coordinator"
                />
              </div>
              <div>
                <Label>Department (type new or pick)</Label>
                <Input
                  list="tk-dept-options"
                  value={mDepartment}
                  onChange={(e) => setMDepartment(e.target.value)}
                  placeholder="e.g. Electrical, Civil, CSE"
                />
                <datalist id="tk-dept-options">
                  {knownDepartments.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
            </div>
            <div>
              <Label>Assigned Event / Short Bio (optional)</Label>
              <Textarea
                rows={2}
                value={mBio}
                onChange={(e) => setMBio(e.target.value)}
                placeholder="e.g. CircuitIQ (Day 1 · 11:00 AM–12:30 PM)"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Mobile number (shown on card flip)</Label>
                <Input
                  value={mPhone}
                  onChange={(e) => setMPhone(e.target.value)}
                  placeholder="+91 9876543210"
                />
              </div>
              <div>
                <Label>Email (shown on card flip)</Label>
                <Input
                  type="email"
                  value={mEmail}
                  onChange={(e) => setMEmail(e.target.value)}
                  placeholder="name@kashiit.ac.in"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Instagram URL (optional https://)</Label>
                <Input
                  value={mInstagram}
                  onChange={(e) => setMInstagram(e.target.value)}
                  placeholder="https://instagram.com/..."
                />
              </div>
              <div>
                <Label>LinkedIn URL (optional https://)</Label>
                <Input
                  value={mLinkedin}
                  onChange={(e) => setMLinkedin(e.target.value)}
                  placeholder="https://linkedin.com/in/..."
                />
              </div>
            </div>
            <div>
              <Label>GitHub / Portfolio URL (optional https://)</Label>
              <Input
                value={mWebsite}
                onChange={(e) => setMWebsite(e.target.value)}
                placeholder="https://github.com/..."
              />
            </div>
            <PublicAssetUploader
              folder="site"
              label="Profile photo (square portrait)"
              helper="Uploaded as optimized 512×512 WebP (EXIF stripped, max 1.5 MB)."
              targetWidth={512}
              targetHeight={512}
              value={mPhotoUrl}
              onChange={setMPhotoUrl}
            />
            <div className="grid grid-cols-2 items-center gap-3">
              <div>
                <Label>Sort order</Label>
                <Input
                  type="number"
                  value={mSort}
                  onChange={(e) => setMSort(Number(e.target.value) || 0)}
                />
              </div>
              <div className="flex items-center gap-2 pt-5">
                <Switch checked={mActive} onCheckedChange={setMActive} id="member-active" />
                <Label htmlFor="member-active">Visible on site</Label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setMemberDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void saveMember()} disabled={savingMember}>
              {savingMember ? "Saving…" : "Save member"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sponsor Modal */}
      <Dialog open={sponsorDialogOpen} onOpenChange={setSponsorDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingSponsor ? "Edit sponsor" : "Add sponsor"}</DialogTitle>
            <DialogDescription>Manage sponsor tier, logo, and website link.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Sponsor name</Label>
              <Input value={sName} onChange={(e) => setSName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Tier / Category</Label>
                <select
                  value={sCategory}
                  onChange={(e) =>
                    setSCategory(e.target.value as (typeof SPONSOR_CATEGORIES)[number])
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {SPONSOR_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Sort order</Label>
                <Input
                  type="number"
                  value={sSort}
                  onChange={(e) => setSSort(Number(e.target.value) || 0)}
                />
              </div>
            </div>
            <div>
              <Label>Website URL (optional https://)</Label>
              <Input
                value={sWebsiteUrl}
                onChange={(e) => setSWebsiteUrl(e.target.value)}
                placeholder="https://example.com"
              />
            </div>
            <PublicAssetUploader
              folder="site"
              label="Sponsor logo"
              value={sLogoUrl}
              onChange={setSLogoUrl}
            />
            <div className="flex items-center gap-2">
              <Switch checked={sActive} onCheckedChange={setSActive} id="sponsor-active" />
              <Label htmlFor="sponsor-active">Visible on site</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSponsorDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void saveSponsor()} disabled={savingSponsor}>
              {savingSponsor ? "Saving…" : "Save sponsor"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the {deleteTarget?.kind} entry from the CMS.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
