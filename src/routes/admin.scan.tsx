import { createFileRoute } from "@tanstack/react-router";
import { privateNoStoreHeaders } from "@/lib/cache-headers";
import { Suspense, lazy } from "react";
import { Skeleton } from "@/components/ui/skeleton";

const LazyEntryScanView = lazy(() =>
  import("@/components/admin/EntryScanView").then((m) => ({ default: m.EntryScanView })),
);

export const Route = createFileRoute("/admin/scan")({
  headers: privateNoStoreHeaders,
  head: () => ({
    meta: [
      { title: "Entry Scan Desk · Techkriti 3.0" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminScanPage,
});

function AdminScanPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl" />}>
      <LazyEntryScanView />
    </Suspense>
  );
}
