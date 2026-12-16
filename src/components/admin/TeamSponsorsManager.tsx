import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Award, Pencil, Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import {
  deleteSponsorAdmin,
  deleteTeamMemberAdmin,
  listTeamAndSponsorsAdmin,
  upsertSponsorAdmin,
  upsertTeamMemberAdmin,
} from "@/lib/admin-ops.functions";
import { SPONSOR_CATEGORIES } from "@/lib/validation/admin";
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

interface TeamMemberRow {
  id: string;
  name: string;
  designation: string;
  department: string;
  bio: string;
  photo_url: string | null;
  social: { linkedin?: string };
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

export function TeamSponsorsManager() {
  const listFn = useServerFn(listTeamAndSponsorsAdmin);
  const upsertMemberFn = useServerFn(upsertTeamMemberAdmin);
  const deleteMemberFn = useServerFn(deleteTeamMemberAdmin);
  const upsertSponsorFn = useServerFn(upsertSponsorAdmin);
  const deleteSponsorFn = useServerFn(deleteSponsorAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [sponsors, setSponsors] = useState<SponsorRow[]>([]);

  const [memberDialogOpen, setMemberDialogOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMemberRow | null>(null);
  const [mName, setMName] = useState("");
  const [mDesignation, setMDesignation] = useState("");
  const [mDepartment, setMDepartment] = useState("");
  const [mBio, setMBio] = useState("");
  const [mPhotoUrl, setMPhotoUrl] = useState<string | null>(null);
  const [mLinkedin, setMLinkedin] = useState("");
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setMembers((res.teamMembers ?? []) as unknown as TeamMemberRow[]);
      setSponsors((res.sponsors ?? []) as unknown as SponsorRow[]);
    } catch {
      toast.error("Could not load Team & Sponsors CMS.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const openNewMember = () => {
    setEditingMember(null);
    setMName("");
    setMDesignation("");
    setMDepartment("");
    setMBio("");
    setMPhotoUrl(null);
    setMLinkedin("");
    setMSort((members[members.length - 1]?.sort_order ?? 0) + 10);
    setMActive(true);
    setMemberDialogOpen(true);
  };

  const openEditMember = (row: TeamMemberRow) => {
    setEditingMember(row);
    setMName(row.name);
    setMDesignation(row.designation);
    setMDepartment(row.department);
    setMBio(row.bio);
    setMPhotoUrl(row.photo_url);
    setMLinkedin(row.social?.linkedin ?? "");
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
          designation: mDesignation,
          department: mDepartment,
          bio: mBio,
          photoUrl: mPhotoUrl,
          linkedinUrl: mLinkedin || null,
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
    } catch {
      toast.error("Could not save team member.");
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

  return (
    <div className="space-y-8">
      {migrationRequired && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm text-foreground"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
          <div>
            <p className="mb-0 font-semibold">Database migration 0024 required</p>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Apply <code>0024_team_sponsors_coupons_backups.sql</code> to your target Supabase
              database to activate Team &amp; Sponsors persistence.
            </p>
          </div>
        </div>
      )}

      {/* Organizing Team Section */}
      <Card className="border-border/80 bg-card shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" />
              Organising Team CMS ({members.length})
            </CardTitle>
            <CardDescription>Faculty leads, conveners and student coordinators</CardDescription>
          </div>
          <Button type="button" size="sm" onClick={openNewMember} disabled={migrationRequired}>
            <Plus className="mr-1 h-4 w-4" />
            Add member
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="mb-0 py-6 text-center text-sm text-muted-foreground">Loading team…</p>
          ) : members.length === 0 ? (
            <p className="mb-0 py-8 text-center text-sm text-muted-foreground">
              No team members added yet.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border p-4"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    {m.photo_url ? (
                      <img
                        src={m.photo_url}
                        alt={m.name}
                        className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-border"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-bold text-primary">
                        {m.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="mb-0 truncate text-sm font-semibold">{m.name}</p>
                      <p className="mb-0 truncate text-xs text-muted-foreground">
                        {m.designation}
                        {m.department ? ` · ${m.department}` : ""}
                      </p>
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <Badge
                          variant={m.is_active ? "secondary" : "outline"}
                          className="text-[10px]"
                        >
                          {m.is_active ? "Visible" : "Hidden"}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          #{m.sort_order}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEditMember(m)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTarget({ kind: "member", id: m.id, name: m.name })}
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
            <DialogTitle>{editingMember ? "Edit team member" : "Add team member"}</DialogTitle>
            <DialogDescription>Shown on public committee section when active.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Full name</Label>
              <Input value={mName} onChange={(e) => setMName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Designation</Label>
                <Input
                  value={mDesignation}
                  onChange={(e) => setMDesignation(e.target.value)}
                  placeholder="Convener / Lead"
                />
              </div>
              <div>
                <Label>Department</Label>
                <Input value={mDepartment} onChange={(e) => setMDepartment(e.target.value)} />
              </div>
            </div>
            <div>
              <Label>Short bio (optional)</Label>
              <Textarea rows={2} value={mBio} onChange={(e) => setMBio(e.target.value)} />
            </div>
            <div>
              <Label>LinkedIn URL (optional https://)</Label>
              <Input
                value={mLinkedin}
                onChange={(e) => setMLinkedin(e.target.value)}
                placeholder="https://linkedin.com/in/..."
              />
            </div>
            <PublicAssetUploader
              folder="site"
              label="Member photo"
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
