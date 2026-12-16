import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bell, Mail, Megaphone, Send } from "lucide-react";
import { toast } from "sonner";
import {
  createAnnouncementAdmin,
  listAnnouncementsAndNotificationsAdmin,
  sendNotificationBroadcastAdmin,
  sendTestEmailAdmin,
} from "@/lib/admin-ops.functions";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { MigrationSetupBanner } from "@/components/admin/MigrationSetupBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: string;
  is_active: boolean;
  created_at: string;
}

interface NotificationRow {
  id: string;
  channel: string;
  kind: string;
  status: string;
  subject: string | null;
  recipient_email: string | null;
  last_error: string | null;
  created_at: string;
}

export function NotificationsManager() {
  const listFn = useServerFn(listAnnouncementsAndNotificationsAdmin);
  const createAnnFn = useServerFn(createAnnouncementAdmin);
  const broadcastFn = useServerFn(sendNotificationBroadcastAdmin);
  const testEmailFn = useServerFn(sendTestEmailAdmin);

  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [emailProviderConfigured, setEmailProviderConfigured] = useState(false);
  const [canSeeEmailSecrets, setCanSeeEmailSecrets] = useState(false);
  const [canTestEmail, setCanTestEmail] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);

  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annAudience, setAnnAudience] = useState<"all" | "paid">("all");
  const [savingAnn, setSavingAnn] = useState(false);

  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [segment, setSegment] = useState<"all" | "paid" | "pending">("paid");
  const [sendingMail, setSendingMail] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn();
      setMigrationRequired(res.migrationRequired);
      setEmailProviderConfigured(res.emailProviderConfigured);
      setCanSeeEmailSecrets(res.canSeeEmailSecretDetails);
      setCanTestEmail(res.canTestEmail);
      setAnnouncements((res.announcements ?? []) as unknown as AnnouncementRow[]);
      setNotifications((res.notifications ?? []) as unknown as NotificationRow[]);
    } catch {
      toast.error("Could not load announcements and notification outbox.");
    } finally {
      setLoading(false);
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const publishAnnouncement = async () => {
    setSavingAnn(true);
    try {
      const res = await createAnnFn({
        data: {
          title: annTitle,
          body: annBody,
          audience: annAudience,
          isActive: true,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setAnnTitle("");
      setAnnBody("");
      await load();
    } catch {
      toast.error("Could not publish announcement.");
    } finally {
      setSavingAnn(false);
    }
  };

  const sendBroadcast = async () => {
    setSendingMail(true);
    try {
      const res = await broadcastFn({
        data: { subject, message, segment },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      setSubject("");
      setMessage("");
      await load();
    } catch {
      toast.error("Could not process notification broadcast.");
    } finally {
      setSendingMail(false);
    }
  };

  const runTestEmail = async () => {
    setTestingEmail(true);
    try {
      const res = await testEmailFn();
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message);
      await load();
    } catch {
      toast.error("Could not send test email right now.");
    } finally {
      setTestingEmail(false);
    }
  };

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <MigrationSetupBanner
          migrationFile="0018_support_announcements_notifications.sql"
          featureSummary="activate dashboard announcements and email notification outbox tracking"
        />
      )}

      {!emailProviderConfigured && (
        <div
          role="status"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-primary/30 bg-primary/10 p-4 text-sm"
        >
          <div className="flex items-start gap-2.5">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div>
              <p className="mb-0 font-semibold">Email provider not configured yet</p>
              {canSeeEmailSecrets ? (
                <p className="mb-0 mt-1 text-xs text-muted-foreground">
                  Set <code>RESEND_API_KEY</code> and <code>NOTIFICATION_FROM_EMAIL</code> in
                  Cloudflare Worker Secrets to send live emails (see{" "}
                  <code>docs/OWNER_SETUP.md</code>
                  ). Broadcasts remain safely queued in <code>notifications</code>.
                </p>
              ) : (
                <p className="mb-0 mt-1 text-xs text-muted-foreground">
                  Live email delivery is not configured yet. Broadcasts are saved safely in the
                  outbox; contact a Super Admin to enable email sending.
                </p>
              )}
            </div>
          </div>
          {canTestEmail && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={testingEmail}
              onClick={() => void runTestEmail()}
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              {testingEmail ? "Sending…" : "Test email"}
            </Button>
          )}
        </div>
      )}

      {emailProviderConfigured && canTestEmail && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs">
          <span className="text-muted-foreground">
            Email provider is active. Send a verification email to your own Super Admin address (max
            3/hour).
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={testingEmail}
            onClick={() => void runTestEmail()}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {testingEmail ? "Sending…" : "Test email"}
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Announcement Composer */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Megaphone className="h-4 w-4 text-primary" />
              Portal Announcement
            </CardTitle>
            <CardDescription>
              Displayed inside student dashboards (`my_announcements`)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Title</Label>
              <Input
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Reporting desk opens at 8:30 AM IST"
              />
            </div>
            <div>
              <Label>Audience</Label>
              <select
                value={annAudience}
                onChange={(e) => setAnnAudience(e.target.value as "all" | "paid")}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="all">All signed-in participants</option>
                <option value="paid">Paid pass holders only</option>
              </select>
            </div>
            <div>
              <Label>Message</Label>
              <Textarea
                rows={3}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Please carry your college ID card and digital QR pass."
              />
            </div>
            <Button
              type="button"
              onClick={() => void publishAnnouncement()}
              disabled={migrationRequired || savingAnn}
            >
              {savingAnn ? "Publishing…" : "Publish announcement"}
            </Button>
          </CardContent>
        </Card>

        {/* Email Broadcaster */}
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2 text-base">
              <Bell className="h-4 w-4 text-amber" />
              Email Notification Dispatch
            </CardTitle>
            <CardDescription>
              Send reminders or confirmations to segmented participants
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Audience Segment</Label>
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as "all" | "paid" | "pending")}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="paid">Paid pass holders</option>
                <option value="pending">Pending payment reminders</option>
                <option value="all">All registered emails</option>
              </select>
            </div>
            <div>
              <Label>Email Subject</Label>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Techकृति 3.0 — Schedule & Gate Pass Reminder"
              />
            </div>
            <div>
              <Label>Plain-Text Email Body</Label>
              <Textarea
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Hi participant, your Techकृति 3.0 schedule is live..."
              />
            </div>
            <Button
              type="button"
              onClick={() => void sendBroadcast()}
              disabled={migrationRequired || sendingMail}
              className="gap-1.5"
            >
              <Send className="h-4 w-4" />
              {sendingMail
                ? "Dispatching…"
                : emailProviderConfigured
                  ? "Send emails now"
                  : "Queue in outbox"}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* History */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">Recent Announcements</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
            ) : announcements.length === 0 ? (
              <p className="mb-0 text-sm text-muted-foreground">No announcements yet.</p>
            ) : (
              <ul className="space-y-3">
                {announcements.map((a) => (
                  <li key={a.id} className="rounded-xl border border-border p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{a.title}</span>
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {a.audience}
                      </Badge>
                    </div>
                    <p className="mb-1 mt-1 text-xs text-muted-foreground">{a.body}</p>
                    <p className="mb-0 text-[11px] text-muted-foreground">
                      {formatKolkataDateTime(a.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="font-display text-base">Notification Outbox Log</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="mb-0 text-sm text-muted-foreground">Loading…</p>
            ) : notifications.length === 0 ? (
              <p className="mb-0 text-sm text-muted-foreground">No queued or sent notifications.</p>
            ) : (
              <ul className="space-y-2.5">
                {notifications.map((n) => (
                  <li key={n.id} className="rounded-xl border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{n.subject ?? n.kind}</span>
                      <Badge
                        variant={n.status === "sent" ? "default" : "outline"}
                        className="text-[10px]"
                      >
                        {n.status}
                      </Badge>
                    </div>
                    <p className="mb-0 mt-1 truncate text-muted-foreground">
                      {n.recipient_email ?? "—"} {n.last_error ? `· ${n.last_error}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
