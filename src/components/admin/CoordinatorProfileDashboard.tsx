import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarDays,
  Camera,
  CheckCircle2,
  KeyRound,
  Save,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { completeFirstLoginPasswordChange } from "@/lib/admin-ops.functions";
import {
  getMyCoordinatorDashboard,
  updateMyCoordinatorProfile,
} from "@/lib/master-modules.functions";
import { evaluatePasswordStrength, ROLE_LABELS } from "@/lib/rbac";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface MyCoordinatorProfile {
  userId: string;
  email: string;
  fullName: string;
  phone: string;
  photoUrl: string | null;
  designation: string;
  department: string;
  category: string;
  bio: string;
  linkedinUrl: string;
  instagramUrl: string;
  websiteUrl: string;
  roles: string[];
  coordinatorStatus: string | null;
  assignedEvents: Array<{ id: string; title: string; slug: string; mode?: "read" | "write" }>;
  mustChangePassword: boolean;
}

async function fileToWebpDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, 512, 512);
    return canvas.toDataURL("image/webp", 0.82);
  } finally {
    bitmap.close();
  }
}

export function CoordinatorProfileDashboard() {
  const getProfileFn = useServerFn(getMyCoordinatorDashboard);
  const updateProfileFn = useServerFn(updateMyCoordinatorProfile);
  const clearFirstLoginFn = useServerFn(completeFirstLoginPasswordChange);

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<MyCoordinatorProfile | null>(null);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [bio, setBio] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [pendingPhotoDataUrl, setPendingPhotoDataUrl] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getProfileFn();
      if (res.ok) {
        const p = res.profile;
        setProfile(p);
        setFullName(p.fullName);
        setPhone(p.phone);
        setBio(p.bio);
        setInstagramUrl(p.instagramUrl);
        setLinkedinUrl(p.linkedinUrl);
        setWebsiteUrl(p.websiteUrl);
        setPhotoPreview(p.photoUrl);
        setPendingPhotoDataUrl(null);
      }
    } catch {
      toast.error("Could not load your coordinator profile.");
    } finally {
      setLoading(false);
    }
  }, [getProfileFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePhotoSelect = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Please choose an image smaller than 8 MB.");
      return;
    }
    try {
      const webp = await fileToWebpDataUrl(file);
      setPendingPhotoDataUrl(webp);
      setPhotoPreview(webp);
    } catch {
      toast.error("Could not process image. Use PNG, JPEG, or WebP.");
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await updateProfileFn({
        data: {
          fullName: fullName.trim(),
          phone: phone.trim() || null,
          bio: bio.trim(),
          instagramUrl: instagramUrl.trim() || null,
          linkedinUrl: linkedinUrl.trim() || null,
          websiteUrl: websiteUrl.trim() || null,
          photoDataUrl: pendingPhotoDataUrl,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      await load();
    } catch {
      toast.error("Could not update your profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = evaluatePasswordStrength(newPassword);
    if (!check.meetsPolicy) {
      toast.error(
        `Password is ${check.label} — use at least 12 characters with mixed character types.`,
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setSavingPassword(true);
    try {
      const { error } = await adminClient.auth.updateUser({ password: newPassword });
      if (error) {
        toast.error(error.message);
        return;
      }
      await clearFirstLoginFn().catch(() => null);
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password updated successfully!");
      await load();
    } catch {
      toast.error("Could not change password right now.");
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Loading your coordinator dashboard…
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Assigned Role, Department & Events Card */}
      {profile && (
        <Card className="border-primary/35 bg-primary/5 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-primary" />
              My Assigned Role &amp; Responsibilities
            </CardTitle>
            <CardDescription>
              Assigned by Super Admin. Your profile edits below update the public website
              automatically.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Portal Role(s)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {profile.roles.map((r) => (
                  <Badge key={r} variant="default">
                    {ROLE_LABELS[r] ?? r}
                  </Badge>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Committee / Department &amp; Title
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary">{profile.department || "General"}</Badge>
                <Badge variant="outline">{profile.designation || "Coordinator"}</Badge>
              </div>
            </div>
            <div>
              <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <CalendarDays className="h-3.5 w-3.5" />
                Assigned Events ({profile.assignedEvents.length})
              </p>
              {profile.assignedEvents.length === 0 ? (
                <p className="mb-0 text-xs text-muted-foreground">
                  No specific events assigned yet.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {profile.assignedEvents.map((ev) => (
                    <Badge key={ev.id} variant="outline" className="text-[11px]">
                      {ev.title} · {ev.mode === "write" ? "Read & Write" : "Read Only"}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Editable Default Profile Form */}
      <form onSubmit={(e) => void saveProfile(e)}>
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <UserRound className="h-4 w-4 text-primary" />
              My Profile &amp; Public Website Card
            </CardTitle>
            <CardDescription>
              Edit your name, circular photo, mobile number, and social handles. Changes appear live
              when someone flips your card on the home page.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Photo picker */}
            <div className="flex flex-wrap items-center gap-4">
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt={fullName}
                  className="h-20 w-20 rounded-full border-2 border-primary/50 object-cover"
                />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-dashed border-primary/40 bg-primary/10 text-lg font-bold text-primary">
                  {(fullName || "TK").slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/webp,image/jpeg,image/png"
                  className="sr-only"
                  onChange={(e) => void handlePhotoSelect(e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Camera className="mr-1.5 h-4 w-4" />
                  Change Profile Photo
                </Button>
                <p className="mb-0 mt-1 text-[11px] text-muted-foreground">
                  Auto-cropped to 512×512 circular WebP (max 8 MB input).
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Full Name</Label>
                <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
              </div>
              <div>
                <Label>Login Email (read-only)</Label>
                <Input value={profile?.email ?? ""} disabled />
              </div>
              <div>
                <Label>Mobile Number</Label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 9876543210"
                />
              </div>
              <div>
                <Label>Instagram URL (https://)</Label>
                <Input
                  value={instagramUrl}
                  onChange={(e) => setInstagramUrl(e.target.value)}
                  placeholder="https://instagram.com/..."
                />
              </div>
              <div>
                <Label>LinkedIn URL (https://)</Label>
                <Input
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/..."
                />
              </div>
              <div>
                <Label>GitHub / Portfolio URL (https://)</Label>
                <Input
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://github.com/..."
                />
              </div>
              <div className="sm:col-span-2">
                <Label>Short Bio</Label>
                <Textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Branch, year, or event responsibilities"
                />
              </div>
            </div>

            <Button type="submit" disabled={savingProfile}>
              <Save className="mr-1.5 h-4 w-4" />
              {savingProfile ? "Saving…" : "Save My Details"}
            </Button>
          </CardContent>
        </Card>
      </form>

      {/* Change Password Card */}
      <form onSubmit={(e) => void handlePasswordChange(e)}>
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-primary" />
              Change My Password
            </CardTitle>
            <CardDescription>
              Use a strong password (12+ characters with uppercase, lowercase, number, and symbol).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>New Password</Label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={12}
              />
            </div>
            <div>
              <Label>Confirm New Password</Label>
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={12}
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" variant="outline" disabled={savingPassword}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                {savingPassword ? "Updating…" : "Update Password"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
