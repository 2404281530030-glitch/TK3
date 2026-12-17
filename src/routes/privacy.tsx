import { createFileRoute, Link } from "@tanstack/react-router";
import { publicHtmlHeaders } from "@/lib/cache-headers";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";

export const Route = createFileRoute("/privacy")({
  headers: publicHtmlHeaders,
  head: () => ({
    meta: [
      { title: `Privacy Policy | ${DEFAULT_SITE_NAME}` },
      { name: "description", content: "Privacy notice placeholder for Techकृति 3.0." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-5 pb-16 pt-32">
      <div className="glass rounded-2xl border border-primary/25 p-8">
        <p className="section-eyebrow">Legal · Coming Day 13</p>
        <h1 className="font-display mt-2 text-3xl font-bold">Privacy Policy</h1>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          The complete Techकृति 3.0 privacy policy is scheduled for publication on Day 13. Today,
          student sign-in stores only your verified Google name, email address, and profile photo,
          plus the festival registration details you submit in your participant profile.
        </p>
        <Link to="/auth" className="mt-6 inline-block text-sm text-primary hover:underline">
          ← Back to sign in
        </Link>
      </div>
    </div>
  );
}
