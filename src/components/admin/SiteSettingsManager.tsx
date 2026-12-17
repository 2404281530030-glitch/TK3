import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { invalidatePublicCatalogAdmin } from "@/lib/admin.functions";
import {
  ADMIN_SETTINGS_COLUMNS,
  fromExtendedTable,
  mapAdminDbError,
  type AdminSettingsRow,
} from "@/lib/admin-extended";
import { fromKolkataDateTimeLocalInput, toKolkataDateTimeLocalInput } from "@/lib/date-utils";
import { siteSettingsFormSchema } from "@/lib/validation/event";
import { PublicAssetUploader } from "@/components/admin/PublicAssetUploader";
import { FaqManager } from "@/components/admin/FaqManager";
import { AuditTrailPanel } from "@/components/admin/AuditTrailPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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

interface SettingsDraft {
  eventName: string;
  eventEdition: number;
  tagline: string;
  heroEyebrow: string;
  collegeName: string;
  collegeShortName: string;
  eventStartLocal: string;
  eventEndLocal: string;
  venue: string;
  address: string;
  contactPhone: string;
  contactEmail: string;
  whatsapp: string;
  social: {
    instagram: string;
    linkedin: string;
    youtube: string;
    facebook: string;
    website: string;
  };
  aboutTitle: string;
  aboutParagraphs: string[];
  stats: Array<{ value: string; label: string }>;
  logoUrl: string | null;
  bannerUrl: string | null;
  seoTitle: string;
  seoDescription: string;
  feeAmount: number;
  maxEvents: number;
  registrationsOpen: boolean;
  announcement: string;
}

function rowToDraft(row: AdminSettingsRow): SettingsDraft {
  const social = row.social ?? {};
  const about = row.about ?? {};
  const seo = row.seo ?? {};
  return {
    eventName: row.event_name ?? "Techkriti",
    eventEdition: row.event_edition ?? 3,
    tagline: row.tagline ?? "",
    heroEyebrow: row.hero_eyebrow ?? "",
    collegeName: row.college_name ?? "",
    collegeShortName: row.college_short_name ?? "",
    eventStartLocal: toKolkataDateTimeLocalInput(row.event_start),
    eventEndLocal: toKolkataDateTimeLocalInput(row.event_end),
    venue: row.venue ?? "",
    address: row.address ?? "",
    contactPhone: row.contact_phone ?? "",
    contactEmail: row.contact_email ?? "",
    whatsapp: row.whatsapp ?? "",
    social: {
      instagram: social["instagram"] ?? "",
      linkedin: social["linkedin"] ?? "",
      youtube: social["youtube"] ?? "",
      facebook: social["facebook"] ?? "",
      website: social["website"] ?? "",
    },
    aboutTitle: about.title ?? "",
    aboutParagraphs: Array.isArray(about.paragraphs) ? [...about.paragraphs] : [],
    stats: Array.isArray(row.stats) ? row.stats.map((s) => ({ ...s })) : [],
    logoUrl: row.logo_url,
    bannerUrl: row.banner_url,
    seoTitle: seo.title ?? "",
    seoDescription: seo.description ?? "",
    feeAmount: row.fee_amount ?? 0,
    maxEvents: row.max_events ?? 4,
    registrationsOpen: Boolean(row.registrations_open),
    announcement: row.announcement ?? "",
  };
}

export function SiteSettingsManager({ onChanged }: { onChanged?: () => void }) {
  const invalidateCacheFn = useServerFn(invalidatePublicCatalogAdmin);
  const [loadedRow, setLoadedRow] = useState<AdminSettingsRow | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [conflictRow, setConflictRow] = useState<AdminSettingsRow | null>(null);
  const [confirmSensitiveSave, setConfirmSensitiveSave] = useState<{
    payload: Record<string, unknown>;
    summary: string;
  } | null>(null);
  const [auditRefresh, setAuditRefresh] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await fromExtendedTable(adminClient as never, "settings")
      .select(ADMIN_SETTINGS_COLUMNS)
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) {
      toast.error("Could not load site settings.");
    } else {
      const row = data as AdminSettingsRow;
      setLoadedRow(row);
      setDraft(rowToDraft(row));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const buildValidatedPayload = (): Record<string, unknown> | null => {
    if (!draft) return null;
    const parsed = siteSettingsFormSchema.safeParse({
      eventName: draft.eventName,
      eventEdition: draft.eventEdition,
      tagline: draft.tagline,
      heroEyebrow: draft.heroEyebrow,
      collegeName: draft.collegeName,
      collegeShortName: draft.collegeShortName,
      eventStart: fromKolkataDateTimeLocalInput(draft.eventStartLocal),
      eventEnd: fromKolkataDateTimeLocalInput(draft.eventEndLocal),
      venue: draft.venue,
      address: draft.address,
      contactPhone: draft.contactPhone,
      contactEmail: draft.contactEmail,
      whatsapp: draft.whatsapp,
      social: draft.social,
      aboutTitle: draft.aboutTitle,
      aboutParagraphs: draft.aboutParagraphs.map((p) => p.trim()).filter(Boolean),
      stats: draft.stats,
      logoUrl: draft.logoUrl,
      bannerUrl: draft.bannerUrl,
      seoTitle: draft.seoTitle,
      seoDescription: draft.seoDescription,
      feeAmount: draft.feeAmount,
      maxEvents: draft.maxEvents,
      registrationsOpen: draft.registrationsOpen,
      announcement: draft.announcement || null,
    });

    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => i.message));
      return null;
    }

    setErrors([]);
    const v = parsed.data;
    return {
      event_name: v.eventName,
      event_edition: v.eventEdition,
      tagline: v.tagline,
      hero_eyebrow: v.heroEyebrow,
      college_name: v.collegeName,
      college_short_name: v.collegeShortName,
      event_start: v.eventStart,
      event_end: v.eventEnd,
      venue: v.venue,
      address: v.address,
      contact_phone: v.contactPhone,
      contact_email: v.contactEmail,
      whatsapp: v.whatsapp,
      social: v.social,
      about: {
        ...(v.aboutTitle ? { title: v.aboutTitle } : {}),
        paragraphs: v.aboutParagraphs,
      },
      stats: v.stats,
      logo_url: v.logoUrl,
      banner_url: v.bannerUrl,
      seo: {
        ...(v.seoTitle ? { title: v.seoTitle } : {}),
        ...(v.seoDescription ? { description: v.seoDescription } : {}),
      },
      fee_amount: v.feeAmount,
      max_events: v.maxEvents,
      registrations_open: v.registrationsOpen,
      announcement: v.announcement,
    };
  };

  const commitSave = async (payload: Record<string, unknown>, forceOverwrite = false) => {
    if (!loadedRow) return;
    setSaving(true);
    const expectedVersion = forceOverwrite
      ? (conflictRow?.site_version ?? loadedRow.site_version)
      : loadedRow.site_version;

    const { data, error } = await fromExtendedTable(adminClient as never, "settings")
      .update(payload)
      .eq("id", 1)
      .eq("site_version", expectedVersion)
      .select(ADMIN_SETTINGS_COLUMNS)
      .maybeSingle();

    setSaving(false);
    if (error) {
      toast.error(mapAdminDbError(error));
      return;
    }

    if (!data) {
      const latest = await fromExtendedTable(adminClient as never, "settings")
        .select(ADMIN_SETTINGS_COLUMNS)
        .eq("id", 1)
        .maybeSingle();
      setConflictRow((latest.data as AdminSettingsRow | null) ?? null);
      return;
    }

    const updated = data as AdminSettingsRow;
    setLoadedRow(updated);
    setDraft(rowToDraft(updated));
    setConflictRow(null);
    setAuditRefresh((n) => n + 1);
    void invalidateCacheFn({ data: { scope: "settings" } }).catch(() => {});
    toast.success("Site settings saved.");
    onChanged?.();
  };

  const handleSave = () => {
    const payload = buildValidatedPayload();
    if (!payload || !loadedRow) return;

    const changes: string[] = [];
    if (payload["fee_amount"] !== loadedRow.fee_amount) {
      changes.push(`base fee from ₹${loadedRow.fee_amount} to ₹${payload["fee_amount"]}`);
    }
    if (payload["registrations_open"] !== loadedRow.registrations_open) {
      changes.push(payload["registrations_open"] ? "re-open registrations" : "CLOSE registrations");
    }

    if (changes.length > 0) {
      setConfirmSensitiveSave({
        payload,
        summary: `You are about to ${changes.join(" and ")}.`,
      });
      return;
    }

    void commitSave(payload, false);
  };

  if (loading || !draft || !loadedRow) {
    return <p className="text-sm text-muted-foreground">Loading site configuration…</p>;
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold">Site Settings &amp; Branding</h2>
          <p className="text-xs text-muted-foreground">
            Version v{loadedRow.site_version}. Changes reflect across public pages within ~45–60s.
          </p>
        </div>
        <Button type="button" onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save site settings"}
        </Button>
      </div>

      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <ul className="list-disc pl-4 space-y-0.5">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Registration Controls */}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <h3 className="font-display text-lg font-semibold">Registration &amp; Fees</h3>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="set-reg-open">Registrations open</Label>
            <p className="text-xs text-muted-foreground">
              Controls payment initiation and join checks globally.
            </p>
          </div>
          <Switch
            id="set-reg-open"
            checked={draft.registrationsOpen}
            onCheckedChange={(v) => setDraft((p) => (p ? { ...p, registrationsOpen: v } : p))}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="set-fee">Base pass fee (₹ / person)</Label>
            <Input
              id="set-fee"
              type="number"
              min={0}
              max={50000}
              value={draft.feeAmount}
              onChange={(e) =>
                setDraft((p) => (p ? { ...p, feeAmount: Number(e.target.value) || 0 } : p))
              }
            />
          </div>
          <div>
            <Label htmlFor="set-max-events">Max events per participant (1–10)</Label>
            <Input
              id="set-max-events"
              type="number"
              min={1}
              max={10}
              value={draft.maxEvents}
              onChange={(e) =>
                setDraft((p) => (p ? { ...p, maxEvents: Number(e.target.value) || 1 } : p))
              }
            />
          </div>
        </div>

        <p className="rounded bg-muted/60 p-2.5 text-xs text-muted-foreground">
          Legacy fee columns (`team_fee`: ₹{loadedRow.team_fee}, `gaming_fee`: ₹
          {loadedRow.gaming_fee}) are deprecated in favor of base `fee_amount` + optional per-event
          fees.
        </p>

        <div>
          <Label htmlFor="set-announcement">Public announcement banner (optional)</Label>
          <Textarea
            id="set-announcement"
            rows={2}
            maxLength={500}
            value={draft.announcement}
            onChange={(e) => setDraft((p) => (p ? { ...p, announcement: e.target.value } : p))}
          />
        </div>
      </section>

      {/* Event Identity & Dates */}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <h3 className="font-display text-lg font-semibold">Identity, Dates (IST) &amp; Venue</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="set-ev-name">Festival name</Label>
            <Input
              id="set-ev-name"
              maxLength={80}
              value={draft.eventName}
              onChange={(e) => setDraft((p) => (p ? { ...p, eventName: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-edition">Edition number</Label>
            <Input
              id="set-edition"
              type="number"
              min={1}
              max={99}
              value={draft.eventEdition}
              onChange={(e) =>
                setDraft((p) => (p ? { ...p, eventEdition: Number(e.target.value) || 1 } : p))
              }
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="set-tagline">Hero tagline</Label>
            <Input
              id="set-tagline"
              maxLength={200}
              value={draft.tagline}
              onChange={(e) => setDraft((p) => (p ? { ...p, tagline: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-eyebrow">Hero eyebrow</Label>
            <Input
              id="set-eyebrow"
              maxLength={120}
              value={draft.heroEyebrow}
              onChange={(e) => setDraft((p) => (p ? { ...p, heroEyebrow: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-college-short">College short name</Label>
            <Input
              id="set-college-short"
              maxLength={80}
              value={draft.collegeShortName}
              onChange={(e) =>
                setDraft((p) => (p ? { ...p, collegeShortName: e.target.value } : p))
              }
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="set-college">College full name</Label>
            <Input
              id="set-college"
              maxLength={140}
              value={draft.collegeName}
              onChange={(e) => setDraft((p) => (p ? { ...p, collegeName: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-start">Fest start (IST)</Label>
            <Input
              id="set-start"
              type="datetime-local"
              value={draft.eventStartLocal}
              onChange={(e) => setDraft((p) => (p ? { ...p, eventStartLocal: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-end">Fest end (IST)</Label>
            <Input
              id="set-end"
              type="datetime-local"
              value={draft.eventEndLocal}
              onChange={(e) => setDraft((p) => (p ? { ...p, eventEndLocal: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-venue">Venue</Label>
            <Input
              id="set-venue"
              maxLength={180}
              value={draft.venue}
              onChange={(e) => setDraft((p) => (p ? { ...p, venue: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-address">Address</Label>
            <Input
              id="set-address"
              maxLength={300}
              value={draft.address}
              onChange={(e) => setDraft((p) => (p ? { ...p, address: e.target.value } : p))}
            />
          </div>
        </div>
      </section>

      {/* Contact & Social */}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <h3 className="font-display text-lg font-semibold">Contact &amp; Social Links</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <Label htmlFor="set-email">Contact email</Label>
            <Input
              id="set-email"
              type="email"
              maxLength={120}
              value={draft.contactEmail}
              onChange={(e) => setDraft((p) => (p ? { ...p, contactEmail: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-phone">Contact phone</Label>
            <Input
              id="set-phone"
              maxLength={20}
              value={draft.contactPhone}
              onChange={(e) => setDraft((p) => (p ? { ...p, contactPhone: e.target.value } : p))}
            />
          </div>
          <div>
            <Label htmlFor="set-wa">WhatsApp info</Label>
            <Input
              id="set-wa"
              maxLength={200}
              value={draft.whatsapp}
              onChange={(e) => setDraft((p) => (p ? { ...p, whatsapp: e.target.value } : p))}
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["instagram", "linkedin", "youtube", "facebook", "website"] as const).map((net) => (
            <div key={net}>
              <Label htmlFor={`set-social-${net}`} className="capitalize">
                {net} (https://…)
              </Label>
              <Input
                id={`set-social-${net}`}
                maxLength={300}
                value={draft.social[net]}
                onChange={(e) =>
                  setDraft((p) =>
                    p ? { ...p, social: { ...p.social, [net]: e.target.value } } : p,
                  )
                }
              />
            </div>
          ))}
        </div>
      </section>

      {/* About & Stats */}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <h3 className="font-display text-lg font-semibold">About &amp; Highlight Stats</h3>
        <div>
          <Label htmlFor="set-about-title">About heading</Label>
          <Input
            id="set-about-title"
            maxLength={120}
            value={draft.aboutTitle}
            onChange={(e) => setDraft((p) => (p ? { ...p, aboutTitle: e.target.value } : p))}
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>About paragraphs ({draft.aboutParagraphs.length} / 4)</Label>
            {draft.aboutParagraphs.length < 4 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setDraft((p) => (p ? { ...p, aboutParagraphs: [...p.aboutParagraphs, ""] } : p))
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add paragraph
              </Button>
            )}
          </div>
          {draft.aboutParagraphs.map((para, i) => (
            <div key={i} className="flex gap-2">
              <Textarea
                rows={2}
                maxLength={600}
                value={para}
                onChange={(e) =>
                  setDraft((p) => {
                    if (!p) return p;
                    const next = [...p.aboutParagraphs];
                    next[i] = e.target.value;
                    return { ...p, aboutParagraphs: next };
                  })
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove paragraph"
                onClick={() =>
                  setDraft((p) =>
                    p
                      ? { ...p, aboutParagraphs: p.aboutParagraphs.filter((_, idx) => idx !== i) }
                      : p,
                  )
                }
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between">
            <Label>Stats tiles ({draft.stats.length} / 6)</Label>
            {draft.stats.length < 6 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setDraft((p) => (p ? { ...p, stats: [...p.stats, { value: "", label: "" }] } : p))
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add stat
              </Button>
            )}
          </div>
          {draft.stats.map((st, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                placeholder="Value (e.g. 24h)"
                maxLength={30}
                className="w-32"
                value={st.value}
                onChange={(e) =>
                  setDraft((p) => {
                    if (!p) return p;
                    const next = [...p.stats];
                    next[i] = { ...next[i]!, value: e.target.value };
                    return { ...p, stats: next };
                  })
                }
              />
              <Input
                placeholder="Label (e.g. Hackathon)"
                maxLength={60}
                value={st.label}
                onChange={(e) =>
                  setDraft((p) => {
                    if (!p) return p;
                    const next = [...p.stats];
                    next[i] = { ...next[i]!, label: e.target.value };
                    return { ...p, stats: next };
                  })
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove stat tile"
                onClick={() =>
                  setDraft((p) => (p ? { ...p, stats: p.stats.filter((_, idx) => idx !== i) } : p))
                }
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Branding Assets & SEO */}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <h3 className="font-display text-lg font-semibold">Branding &amp; SEO</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <PublicAssetUploader
            folder="site"
            label="Brand Logo (512×512 WebP)"
            targetWidth={512}
            targetHeight={512}
            contain
            value={draft.logoUrl}
            onChange={(nextUrl) => setDraft((p) => (p ? { ...p, logoUrl: nextUrl } : p))}
          />
          <PublicAssetUploader
            folder="site"
            label="Social Share / OG Banner (1280×720 WebP)"
            targetWidth={1280}
            targetHeight={720}
            value={draft.bannerUrl}
            onChange={(nextUrl) => setDraft((p) => (p ? { ...p, bannerUrl: nextUrl } : p))}
          />
        </div>
        <div>
          <Label htmlFor="set-seo-title">SEO Title</Label>
          <Input
            id="set-seo-title"
            maxLength={120}
            value={draft.seoTitle}
            onChange={(e) => setDraft((p) => (p ? { ...p, seoTitle: e.target.value } : p))}
          />
        </div>
        <div>
          <Label htmlFor="set-seo-desc">SEO Meta Description</Label>
          <Textarea
            id="set-seo-desc"
            rows={2}
            maxLength={300}
            value={draft.seoDescription}
            onChange={(e) => setDraft((p) => (p ? { ...p, seoDescription: e.target.value } : p))}
          />
        </div>
        <Button type="button" onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save site settings"}
        </Button>
      </section>

      <FaqManager onMutate={() => setAuditRefresh((n) => n + 1)} />
      <AuditTrailPanel refreshToken={auditRefresh} />

      {/* Confirmation Dialog for Fee / Registration Toggle */}
      <AlertDialog
        open={Boolean(confirmSensitiveSave)}
        onOpenChange={(open) => {
          if (!open) setConfirmSensitiveSave(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm site-wide settings update</AlertDialogTitle>
            <AlertDialogDescription>{confirmSensitiveSave?.summary}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const job = confirmSensitiveSave;
                setConfirmSensitiveSave(null);
                if (job) void commitSave(job.payload, false);
              }}
            >
              Confirm update
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Optimistic Lock Conflict Dialog */}
      <AlertDialog
        open={Boolean(conflictRow)}
        onOpenChange={(open) => {
          if (!open) setConflictRow(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Site settings modified elsewhere</AlertDialogTitle>
            <AlertDialogDescription>
              Another organiser saved site settings while this form was open. Reload the latest
              saved configuration or overwrite it with your changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                if (conflictRow) {
                  setLoadedRow(conflictRow);
                  setDraft(rowToDraft(conflictRow));
                }
                setConflictRow(null);
              }}
            >
              Reload latest
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const payload = buildValidatedPayload();
                if (payload) void commitSave(payload, true);
              }}
            >
              Overwrite with my changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
