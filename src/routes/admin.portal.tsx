import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { Suspense, lazy } from "react";
import { Skeleton } from "@/components/ui/skeleton";

const LazyEventPortalView = lazy(() =>
  import("@/components/admin/EventPortalView").then((m) => ({ default: m.EventPortalView })),
);

export const Route = createFileRoute("/admin/portal")({
  headers: privateNoStoreHeaders,
  head: () => ({
    meta: [
      { title: "Event Portal · Techkriti 3.0" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPortalPage,
});

function AdminPortalPage() {
  const navigate = useNavigate();
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl" />}>
      <LazyEventPortalView onOpenScanner={() => void navigate({ to: "/admin/scan" })} />
    </Suspense>
  );
}
