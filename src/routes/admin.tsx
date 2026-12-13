import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { adminClient as supabase } from "@/lib/admin-client";
import { AdminLogin } from "@/components/AdminLogin";
import {
  LayoutDashboard,
  Users,
  CreditCard,
  CalendarDays,
  UsersRound,
  Settings2,
  RefreshCw,
  LogOut,
} from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { events3 } from "@/data/events3";
import { downloadCsv } from "@/lib/csv";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Admin Control Room · Techkriti 3.0" },
      {
        name: "description",
        content: "Manage Techkriti 3.0 registrations, payments, teams and fest settings.",
      },
      { property: "og:title", content: "Admin Control Room · Techkriti 3.0" },
      { property: "og:description", content: "Organiser dashboard for Techkriti 3.0." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminGate,
});

type P = Tables<"participants">;
type R = Tables<"event_registrations">;
type T = Tables<"teams">;
type S = Tables<"settings">;

const eventTitle = (slug: string) => events3.find((e) => e.slug === slug)?.title ?? slug;

function AdminGate() {
  const [status, setStatus] = useState<"loading" | "out" | "ok">("loading");
  const [email, setEmail] = useState("");
  const verify = async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      setStatus("out");
      return;
    }
    const role = await supabase.rpc("has_role", { _user_id: data.user.id, _role: "admin" });
    if (role.error || !role.data) {
      await supabase.auth.signOut();
      setStatus("out");
      return;
    }
    setEmail(data.user.email ?? "");
    setStatus("ok");
  };
  useEffect(() => {
    verify();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setStatus("out");
        setEmail("");
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (status === "loading")
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        Verifying access…
      </div>
    );
  if (status === "out") return <AdminLogin onSignedIn={verify} />;
  return (
    <AdminPage
      email={email}
      onSignOut={async () => {
        await supabase.auth.signOut();
        setStatus("out");
      }}
    />
  );
}

const sections = [
  { value: "overview", label: "Overview", icon: LayoutDashboard },
  { value: "participants", label: "Participants", icon: Users },
  { value: "payments", label: "Payments", icon: CreditCard },
  { value: "events", label: "Events", icon: CalendarDays },
  { value: "teams", label: "Teams", icon: UsersRound },
  { value: "settings", label: "Settings", icon: Settings2 },
];

function AdminPage({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const [tab, setTab] = useState("overview");
  const [people, setPeople] = useState<P[]>([]);
  const [regs, setRegs] = useState<R[]>([]);
  const [teams, setTeams] = useState<T[]>([]);
  const [settings, setSettings] = useState<S | null>(null);
  const [busy, setBusy] = useState(true);

  const load = async () => {
    setBusy(true);
    const [p, r, t, s] = await Promise.all([
      supabase.from("participants").select("*").order("created_at", { ascending: false }),
      supabase.from("event_registrations").select("*"),
      supabase.from("teams").select("*"),
      supabase.from("settings").select("*").eq("id", 1).maybeSingle(),
    ]);
    const failure = [p.error, r.error, t.error, s.error].find(Boolean);
    if (failure) toast.error("Could not refresh all data. Please try again.");
    setPeople(p.data ?? []);
    setRegs(r.data ?? []);
    setTeams(t.data ?? []);
    setSettings(s.data ?? null);
    setBusy(false);
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="min-h-screen bg-background md:grid md:grid-cols-[224px_minmax(0,1fr)]"
    >
      <aside className="border-b border-border bg-card md:sticky md:top-0 md:h-screen md:border-b-0 md:border-r">
        <div className="px-5 py-6">
          <p className="font-display text-lg">Techkriti 3.0</p>
          <p className="mt-1 text-xs uppercase tracking-widest text-muted-foreground">
            Organiser console
          </p>
        </div>
        <TabsList className="flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-none bg-transparent px-3 pb-3 md:flex-col md:items-stretch">
          {sections.map((s) => (
            <TabsTrigger
              key={s.value}
              value={s.value}
              className="shrink-0 justify-start gap-3 rounded-md px-3 py-3 data-[state=active]:bg-primary/15 data-[state=active]:text-primary"
            >
              <s.icon className="h-4 w-4" />
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="hidden border-t border-border p-4 md:block">
          <p className="break-all text-xs text-muted-foreground">{email}</p>
          <Button variant="ghost" className="mt-3 w-full justify-start" onClick={onSignOut}>
            <LogOut className="h-4 w-4" /> Sign out
          </Button>
        </div>
      </aside>
      <main className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-5 md:px-8">
          <h1 className="font-display text-2xl">{sections.find((s) => s.value === tab)?.label}</h1>
          <div className="flex gap-2">
            <Button variant="outline" onClick={load} disabled={busy}>
              <RefreshCw className="h-4 w-4" />
              {busy ? "Refreshing…" : "Refresh"}
            </Button>
            <Button variant="ghost" className="md:hidden" aria-label="Sign out" onClick={onSignOut}>
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>
        <div className="p-4 md:p-8">
          <TabsContent value="overview">
            <Overview people={people} regs={regs} teams={teams} />
          </TabsContent>
          <TabsContent value="participants">
            <Participants people={people} regs={regs} onChange={load} />
          </TabsContent>
          <TabsContent value="payments">
            <PaymentsTab people={people} />
          </TabsContent>
          <TabsContent value="events">
            <EventsTab people={people} regs={regs} teams={teams} onChange={load} />
          </TabsContent>
          <TabsContent value="teams">
            <TeamsTab people={people} regs={regs} teams={teams} />
          </TabsContent>
          <TabsContent value="settings">
            {settings && <SettingsTab s={settings} onChange={load} />}
          </TabsContent>
        </div>
      </main>
    </Tabs>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-2 font-display text-3xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Overview({ people, regs, teams }: { people: P[]; regs: R[]; teams: T[] }) {
  const paid = people.filter((p) => p.payment_status === "paid");
  const revenue = paid.reduce((a, p) => a + p.amount_paid, 0);
  const perEvent = events3
    .map((e) => ({ e, n: regs.filter((r) => r.event_slug === e.slug).length }))
    .sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...perEvent.map((x) => x.n));
  const today = new Date().toDateString();
  const todayCount = people.filter((p) => new Date(p.created_at).toDateString() === today).length;
  const colleges = new Map<string, number>();
  people.forEach((p) => p.college && colleges.set(p.college, (colleges.get(p.college) ?? 0) + 1));
  const topColleges = [...colleges.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Sign-ups" value={people.length} hint={`${todayCount} today`} />
        <Stat label="Paid" value={paid.length} hint={`${people.length - paid.length} pending`} />
        <Stat label="Revenue" value={`₹${revenue.toLocaleString("en-IN")}`} />
        <Stat label="Event entries" value={regs.length} hint={`${teams.length} teams`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="border-t border-border py-5 lg:col-span-2">
          <h3 className="mb-4 font-display">Registrations per event</h3>
          <div className="space-y-2">
            {perEvent.map(({ e, n }) => (
              <div key={e.slug} className="flex items-center gap-3 text-sm">
                <span className="w-32 shrink-0 truncate sm:w-44" title={e.title}>
                  {e.title}
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full gradient-brand" style={{ width: `${(n / max) * 100}%` }} />
                </div>
                <span className="w-8 text-right tabular-nums">{n}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="border-t border-border py-5">
          <h3 className="mb-4 font-display">Top colleges</h3>
          {topColleges.length === 0 && (
            <p className="text-sm text-muted-foreground">No data yet.</p>
          )}
          <ul className="space-y-2 text-sm">
            {topColleges.map(([c, n]) => (
              <li key={c} className="flex justify-between gap-2">
                <span className="truncate">{c}</span>
                <span>{n}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Participants({
  people,
  regs,
  onChange,
}: {
  people: P[];
  regs: R[];
  onChange: () => void;
}) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [edit, setEdit] = useState<P | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
  }, [q, status]);

  const list = useMemo(() => {
    const s = q.toLowerCase().trim();
    return people.filter(
      (p) =>
        (status === "all" || p.payment_status === status) &&
        (!s ||
          [p.full_name, p.email, p.phone, p.participant_code, p.college].some((v) =>
            v.toLowerCase().includes(s),
          )),
    );
  }, [people, q, status]);

  const exportCsv = () =>
    downloadCsv(
      `techkriti-participants-${Date.now()}.csv`,
      list.map((p) => ({
        ID: p.participant_code,
        Name: p.full_name,
        Email: p.email,
        Phone: p.phone,
        College: p.college,
        Branch: p.branch,
        Year: p.year,
        Payment: p.payment_status,
        Amount: p.amount_paid,
        PaymentID: p.razorpay_payment_id ?? "",
        PaidAt: p.paid_at ?? "",
        Events: regs
          .filter((r) => r.user_id === p.user_id)
          .map((r) => eventTitle(r.event_slug))
          .join("; "),
        Joined: p.created_at,
        Notes: p.notes ?? "",
      })),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Input
          placeholder="Search name, email, phone, ID, college…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-sm"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="all">All payments</option>
          <option value="paid">Paid</option>
          <option value="pending">Pending</option>
        </select>
        <Button variant="outline" onClick={exportCsv} disabled={!list.length}>
          Download CSV ({list.length})
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr className="border-b border-border">
              {["ID", "Name", "Contact", "College", "Events", "Payment", ""].map((h) => (
                <th key={h} className="p-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.slice(page * 25, (page + 1) * 25).map((p) => (
              <tr key={p.user_id} className="border-b border-border/50 hover:bg-muted/30">
                <td className="p-3 font-mono text-xs">{p.participant_code}</td>
                <td className="p-3">
                  {p.full_name || <span className="text-muted-foreground">—</span>}
                </td>
                <td className="p-3 text-xs">
                  <div>{p.email}</div>
                  <div className="text-muted-foreground">{p.phone}</div>
                </td>
                <td className="p-3 text-xs">
                  {p.college}
                  <div className="text-muted-foreground">
                    {p.branch} {p.year}
                  </div>
                </td>
                <td className="p-3">{regs.filter((r) => r.user_id === p.user_id).length}</td>
                <td className="p-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${p.payment_status === "paid" ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}
                  >
                    {p.payment_status}
                    {p.payment_status === "paid" ? ` · ₹${p.amount_paid}` : ""}
                  </span>
                </td>
                <td className="p-3">
                  <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  No participants found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>
          {list.length} participants · Page {page + 1} of {Math.max(1, Math.ceil(list.length / 25))}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage((n) => n - 1)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={(page + 1) * 25 >= list.length}
            onClick={() => setPage((n) => n + 1)}
          >
            Next
          </Button>
        </div>
      </div>
      {edit && (
        <EditDialog
          p={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            onChange();
          }}
        />
      )}
    </div>
  );
}

function EditDialog({ p, onClose, onSaved }: { p: P; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ...p, notes: p.notes ?? "" });
  const [saving, setSaving] = useState(false);
  const set =
    (k: keyof typeof f) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setF({ ...f, [k]: k === "amount_paid" ? Number(e.target.value) || 0 : e.target.value });

  const save = async () => {
    if (!f.full_name.trim() || !Number.isSafeInteger(f.amount_paid) || f.amount_paid < 0) {
      toast.error("Enter a name and whole non-negative amount.");
      return;
    }
    setSaving(true);
    const markPaid = f.payment_status === "paid" && p.payment_status !== "paid";
    const { error } = await supabase
      .from("participants")
      .update({
        full_name: f.full_name.trim(),
        phone: f.phone.trim(),
        college: f.college.trim(),
        branch: f.branch.trim(),
        year: f.year.trim(),
        payment_status: f.payment_status,
        amount_paid: f.amount_paid,
        notes: f.notes || null,
        ...(markPaid ? { paid_at: new Date().toISOString() } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", p.user_id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Participant updated");
    onSaved();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit {p.participant_code}</DialogTitle>
        </DialogHeader>
        <p className="-mt-2 text-xs text-muted-foreground">{p.email}</p>
        <div className="grid grid-cols-2 gap-3">
          {(["full_name", "phone", "college", "branch", "year"] as const).map((k) => (
            <div key={k} className={k === "full_name" || k === "college" ? "col-span-2" : ""}>
              <Label className="capitalize">{k.replace("_", " ")}</Label>
              <Input value={f[k]} onChange={set(k)} />
            </div>
          ))}
          <div>
            <Label>Payment status</Label>
            <select
              value={f.payment_status}
              onChange={set("payment_status")}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="pending">pending</option>
              <option value="paid">paid</option>
              <option value="refunded">refunded</option>
            </select>
          </div>
          <div>
            <Label>Amount paid (₹)</Label>
            <Input type="number" value={f.amount_paid} onChange={set("amount_paid")} />
          </div>
          <div className="col-span-2">
            <Label>Internal notes</Label>
            <Textarea value={f.notes} onChange={set("notes")} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EventsTab({
  people,
  regs,
  teams,
  onChange,
}: {
  people: P[];
  regs: R[];
  teams: T[];
  onChange: () => void;
}) {
  const [slug, setSlug] = useState(events3[0]?.slug ?? "");
  const byId = new Map(people.map((p) => [p.user_id, p]));
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const rows = regs.filter((r) => r.event_slug === slug);

  const remove = async (r: R) => {
    if (!confirm("Remove this participant from the event?")) return;
    const { error } = await supabase.from("event_registrations").delete().eq("id", r.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Removed");
    onChange();
  };

  const exportCsv = () =>
    downloadCsv(
      `${slug}-registrations.csv`,
      rows.map((r) => {
        const p = byId.get(r.user_id);
        return {
          ID: p?.participant_code,
          Name: p?.full_name,
          Email: p?.email,
          Phone: p?.phone,
          College: p?.college,
          Team: r.team_id ? (teamName.get(r.team_id) ?? "") : "Solo",
          Payment: p?.payment_status,
          RegisteredAt: r.created_at,
        };
      }),
    );

  const exportAll = () =>
    downloadCsv(
      `techkriti-all-event-entries.csv`,
      regs.map((r) => {
        const p = byId.get(r.user_id);
        return {
          Event: eventTitle(r.event_slug),
          ID: p?.participant_code,
          Name: p?.full_name,
          Email: p?.email,
          Phone: p?.phone,
          College: p?.college,
          Team: r.team_id ? (teamName.get(r.team_id) ?? "") : "Solo",
          Payment: p?.payment_status,
        };
      }),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <select
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          {events3.map((e) => (
            <option key={e.slug} value={e.slug}>
              {e.title} ({regs.filter((r) => r.event_slug === e.slug).length})
            </option>
          ))}
        </select>
        <Button variant="outline" onClick={exportCsv} disabled={!rows.length}>
          Download this event
        </Button>
        <Button variant="outline" onClick={exportAll} disabled={!regs.length}>
          Download all entries
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr className="border-b border-border">
              {["ID", "Name", "College", "Team", "Payment", ""].map((h) => (
                <th key={h} className="p-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = byId.get(r.user_id);
              return (
                <tr key={r.id} className="border-b border-border/50">
                  <td className="p-3 font-mono text-xs">{p?.participant_code}</td>
                  <td className="p-3">
                    {p?.full_name}
                    <div className="text-xs text-muted-foreground">{p?.email}</div>
                  </td>
                  <td className="p-3 text-xs">{p?.college}</td>
                  <td className="p-3">
                    {r.team_id ? (
                      teamName.get(r.team_id)
                    ) : (
                      <span className="text-muted-foreground">Solo</span>
                    )}
                  </td>
                  <td className="p-3 text-xs">{p?.payment_status}</td>
                  <td className="p-3">
                    <Button size="sm" variant="ghost" onClick={() => remove(r)}>
                      Remove
                    </Button>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-muted-foreground">
                  No registrations for this event yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PaymentsTab({ people }: { people: P[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const rows = people.filter(
    (p) =>
      (status === "all" || p.payment_status === status) &&
      [p.full_name, p.email, p.participant_code, p.razorpay_payment_id ?? ""].some((v) =>
        v.toLowerCase().includes(query.toLowerCase()),
      ),
  );
  const paid = people.filter((p) => p.payment_status === "paid");
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Collected"
          value={`₹${paid.reduce((n, p) => n + p.amount_paid, 0).toLocaleString("en-IN")}`}
        />
        <Stat label="Online payments" value={paid.filter((p) => p.razorpay_payment_id).length} />
        <Stat
          label="Awaiting payment"
          value={people.filter((p) => p.payment_status === "pending").length}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Input
          aria-label="Search payments"
          placeholder="Search participant or payment ID"
          className="max-w-sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Payment status filter"
          className="rounded-md border border-input bg-background px-3"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="paid">Paid</option>
          <option value="pending">Pending</option>
          <option value="refunded">Refunded</option>
        </select>
        <Button
          variant="outline"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(
              "techkriti-payments.csv",
              rows.map((p) => ({
                ID: p.participant_code,
                Name: p.full_name,
                Email: p.email,
                Status: p.payment_status,
                Amount: p.amount_paid,
                Order: p.razorpay_order_id,
                Payment: p.razorpay_payment_id,
                PaidAt: p.paid_at,
              })),
            )
          }
        >
          Download payments CSV
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {["Participant", "Status", "Amount", "Payment ID", "Paid at"].map((h) => (
                <th className="p-3" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr className="border-t border-border" key={p.user_id}>
                <td className="p-3">
                  {p.full_name}
                  <div className="text-xs text-muted-foreground">{p.participant_code}</div>
                </td>
                <td className="p-3">{p.payment_status}</td>
                <td className="p-3 tabular-nums">₹{p.amount_paid}</td>
                <td className="p-3 font-mono text-xs">
                  {p.razorpay_payment_id ??
                    (p.payment_status === "paid" ? "Manual / offline" : "—")}
                </td>
                <td className="p-3 text-xs">
                  {p.paid_at ? new Date(p.paid_at).toLocaleString("en-IN") : "—"}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-muted-foreground">
                  No matching payments.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TeamsTab({ people, regs, teams }: { people: P[]; regs: R[]; teams: T[] }) {
  const [query, setQuery] = useState("");
  const rows = teams.filter((t) =>
    [t.name, eventTitle(t.event_slug)].some((v) => v.toLowerCase().includes(query.toLowerCase())),
  );
  const person = new Map(people.map((p) => [p.user_id, p]));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Input
          aria-label="Search teams"
          className="max-w-sm"
          value={query}
          placeholder="Search team or event"
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(
              "techkriti-teams.csv",
              rows.map((t) => ({
                Team: t.name,
                Event: eventTitle(t.event_slug),
                Leader: person.get(t.leader_id)?.full_name ?? "",
                Members: regs
                  .filter((r) => r.team_id === t.id)
                  .map((r) => person.get(r.user_id)?.participant_code ?? "")
                  .join("; "),
              })),
            )
          }
        >
          Download teams CSV
        </Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((t) => {
          const members = regs.filter((r) => r.team_id === t.id);
          const event = events3.find((e) => e.slug === t.event_slug);
          return (
            <article key={t.id} className="rounded-lg border border-border bg-card p-5">
              <h2 className="font-display text-lg">{t.name}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {eventTitle(t.event_slug)} · {members.length} members
              </p>
              <p className="mt-2 text-xs text-primary">
                Leader: {person.get(t.leader_id)?.full_name || "—"}
                {event?.minTeam ? ` · Minimum ${event.minTeam}` : ""}
              </p>
              <ul className="mt-4 divide-y divide-border">
                {members.map((r) => (
                  <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span>{person.get(r.user_id)?.full_name || "—"}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {person.get(r.user_id)?.participant_code}
                    </span>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      {!rows.length && <p className="py-8 text-center text-muted-foreground">No matching teams.</p>}
    </div>
  );
}

function SettingsTab({ s, onChange }: { s: S; onChange: () => void }) {
  const [f, setF] = useState({ ...s, announcement: s.announcement ?? "" });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (
      ![f.fee_amount, f.team_fee, f.gaming_fee].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      !Number.isSafeInteger(f.max_events) ||
      f.max_events < 1
    ) {
      toast.error("Enter whole, non-negative fees and a positive event limit.");
      return;
    }
    setSaving(true);
    const { error } = await supabase
      .from("settings")
      .update({
        fee_amount: f.fee_amount,
        team_fee: f.team_fee,
        gaming_fee: f.gaming_fee,
        max_events: f.max_events,
        registrations_open: f.registrations_open,
        announcement: f.announcement || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Settings saved");
    onChange();
  };
  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Label>Registrations open</Label>
          <p className="text-xs text-muted-foreground">Turn off to stop new event sign-ups.</p>
        </div>
        <Switch
          checked={f.registrations_open}
          onCheckedChange={(v) => setF({ ...f, registrations_open: v })}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label>General fee (₹ / person)</Label>
          <Input
            type="number"
            min={0}
            value={f.fee_amount}
            onChange={(e) => setF({ ...f, fee_amount: Number(e.target.value) || 0 })}
          />
        </div>
        <div>
          <Label>Team event fee (₹ / person)</Label>
          <Input
            type="number"
            min={0}
            value={f.team_fee}
            onChange={(e) => setF({ ...f, team_fee: Number(e.target.value) || 0 })}
          />
        </div>
        <div>
          <Label>Gaming fee (₹ / team)</Label>
          <Input
            type="number"
            min={0}
            value={f.gaming_fee}
            onChange={(e) => setF({ ...f, gaming_fee: Number(e.target.value) || 0 })}
          />
        </div>
        <div>
          <Label>Max events per person</Label>
          <Input
            type="number"
            min={1}
            value={f.max_events}
            onChange={(e) => setF({ ...f, max_events: Number(e.target.value) || 1 })}
          />
        </div>
      </div>
      <div>
        <Label>Announcement banner</Label>
        <Textarea
          placeholder="Shown to participants on their dashboard"
          value={f.announcement}
          onChange={(e) => setF({ ...f, announcement: e.target.value })}
        />
      </div>
      <Button onClick={save} disabled={saving}>
        {saving ? "Saving…" : "Save settings"}
      </Button>
    </div>
  );
}
