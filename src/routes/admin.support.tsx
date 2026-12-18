import { createFileRoute } from "@tanstack/react-router";
import { Suspense, lazy } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { privateNoStoreHeaders } from "@/lib/cache-headers";

const LazyMySupportQueriesView = lazy(() =>
  import("@/components/admin/MySupportQueriesView").then((m) => ({
    default: m.MySupportQueriesView,
  })),
);

export const Route = createFileRoute("/admin/support")({
  headers: privateNoStoreHeaders,
  head: () => ({
    meta: [
      { title: "Support Desk · Techkriti 3.0" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminSupportPage,
});

function AdminSupportPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl" />}>
      <LazyMySupportQueriesView />
    </Suspense>
  );
}
