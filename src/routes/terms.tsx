import { createFileRoute, Link } from "@tanstack/react-router";
import { publicHtmlHeaders } from "@/lib/cache-headers";
import { DEFAULT_SITE_NAME } from "@/lib/date-utils";

export const Route = createFileRoute("/terms")({
  headers: publicHtmlHeaders,
  head: () => ({
    meta: [
      { title: `Terms of Participation | ${DEFAULT_SITE_NAME}` },
      { name: "description", content: "Terms of participation placeholder for Techकृति 3.0." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-5 pb-16 pt-32">
      <div className="glass rounded-2xl border border-primary/25 p-8">
        <p className="section-eyebrow">Legal · Coming Day 13</p>
        <h1 className="font-display mt-2 text-3xl font-bold">Terms of Participation</h1>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          The full Techकृति 3.0 participant terms and code of conduct document is scheduled for
          publication on Day 13. Participants must register with accurate student identity details
          for campus entry and prize eligibility.
        </p>
        <Link to="/auth" className="mt-6 inline-block text-sm text-primary hover:underline">
          ← Back to sign in
        </Link>
      </div>
    </div>
  );
}
