import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import inter400Url from "@fontsource/inter/files/inter-latin-400-normal.woff2?url";
import plusJakarta700Url from "@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-700-normal.woff2?url";

import appCss from "../styles.css?url";
import { isStaleChunkError, tryReloadForStaleChunk } from "../lib/chunk-recovery";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { Toaster } from "@/components/ui/sonner";
import { MotionProvider } from "@/lib/motion/MotionProvider";
import { JsonLd } from "@/components/JsonLd";
import { useSiteTheme } from "@/hooks/useSiteTheme";
import { EnvelopeErrorBoundary } from "@/components/welcome/EnvelopeErrorBoundary";
import { siteSettingsQueryOptions, useSiteSettings } from "@/hooks/usePublicCatalog";
import { DEFAULT_SITE_NAME, SITE_LOCALE } from "@/lib/date-utils";
import { buildOrganizationJsonLd } from "@/lib/jsonld";
import { applySiteDocumentTheme } from "@/lib/site-theme";
import { formatEditionLabel } from "@/lib/types/events";
import { OPEN_CAMPUS_ENTRANCE_EVENT } from "@/lib/campus-entrance";

const LazyParticleBackground = lazy(() => import("@/components/ParticleBackground"));
const LazyCampusEntranceModal = lazy(() => import("@/components/CampusEntranceModal"));

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const staleChunk = isStaleChunkError(error);

  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
    if (staleChunk) {
      tryReloadForStaleChunk();
    }
  }, [error, staleChunk]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {staleChunk
            ? "A newer version of the site was just published. Refreshing loads the latest update."
            : "Something went wrong on our end. You can try refreshing or head back home."}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (staleChunk && typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context, location }) => {
    const pathname = (location?.pathname ?? "").toLowerCase();
    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      return null;
    }
    try {
      return await context.queryClient.ensureQueryData(siteSettingsQueryOptions());
    } catch {
      return null;
    }
  },
  head: ({ loaderData }) => {
    const editionLabel = loaderData ? formatEditionLabel(loaderData) : DEFAULT_SITE_NAME;
    const title = loaderData?.seo?.title || editionLabel;
    const description =
      loaderData?.seo?.description ||
      (loaderData?.collegeName
        ? `Official festival portal for ${editionLabel} at ${loaderData.collegeName}.`
        : `Official technical festival portal for ${editionLabel}.`);
    const rawSupabaseUrl = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined)?.trim();
    let supabaseOrigin: string | null = null;
    if (rawSupabaseUrl) {
      try {
        supabaseOrigin = new URL(rawSupabaseUrl).origin;
      } catch {
        supabaseOrigin = null;
      }
    }

    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { title },
        { name: "description", content: description },
        { name: "theme-color", content: "#050914" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:locale", content: SITE_LOCALE },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        ...(supabaseOrigin
          ? [{ rel: "preconnect", href: supabaseOrigin, crossOrigin: "anonymous" as const }]
          : []),
        {
          rel: "preconnect",
          href: "https://challenges.cloudflare.com",
          crossOrigin: "anonymous",
        },
        {
          rel: "preload",
          as: "font",
          type: "font/woff2",
          href: plusJakarta700Url,
          crossOrigin: "anonymous",
        },
        {
          rel: "preload",
          as: "font",
          type: "font/woff2",
          href: inter400Url,
          crossOrigin: "anonymous",
        },
        { rel: "icon", href: "/favicon.ico", sizes: "any" },
        { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
        { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
        { rel: "manifest", href: "/site.webmanifest" },
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: (p) => <ErrorComponent error={p.error as Error} reset={p.reset} />,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function DeferredNeonBackground() {
  const [mountBackground, setMountBackground] = useState(false);

  useEffect(() => {
    setMountBackground(true);
  }, []);

  if (!mountBackground) return null;

  return (
    <Suspense fallback={null}>
      <LazyParticleBackground />
    </Suspense>
  );
}

function DeferredCampusEntrance() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_CAMPUS_ENTRANCE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CAMPUS_ENTRANCE_EVENT, onOpen);
  }, []);

  if (!open) return null;

  return (
    <EnvelopeErrorBoundary
      onFallback={() => {
        setOpen(false);
        void router.navigate({ to: "/register" });
      }}
    >
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="fixed inset-0 z-[9999] h-[100dvh] w-screen bg-[#050B16]"
          />
        }
      >
        <LazyCampusEntranceModal open={open} onClose={() => setOpen(false)} />
      </Suspense>
    </EnvelopeErrorBoundary>
  );
}

function OrganizationJsonLdHead({
  initialSettings,
}: {
  initialSettings: ReturnType<typeof Route.useLoaderData>;
}) {
  const { data: liveSettings } = useSiteSettings();
  const settings = liveSettings ?? initialSettings ?? null;
  return <JsonLd data={buildOrganizationJsonLd(settings)} />;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const initialSettings = Route.useLoaderData();
  const pathname = useRouterState({ select: (s) => s.location.pathname }).toLowerCase();
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  const isDashboard = pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const isPrivateWorkspace = isAdmin || isDashboard;
  const { theme: siteTheme } = useSiteTheme();

  useEffect(() => {
    if (isAdmin) return;
    return applySiteDocumentTheme(siteTheme);
  }, [isAdmin, siteTheme]);

  return (
    <QueryClientProvider client={queryClient}>
      {!isAdmin && (
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
        >
          Skip to content
        </a>
      )}

      <OrganizationJsonLdHead initialSettings={initialSettings} />

      <MotionProvider>
        {!isPrivateWorkspace && <DeferredNeonBackground />}
        <div style={{ position: "relative", zIndex: 1 }}>
          {!isAdmin && <SiteNav />}
          {isAdmin ? (
            <Outlet />
          ) : (
            <main id="main-content" tabIndex={-1} className="min-h-screen outline-none">
              <Outlet />
            </main>
          )}
        </div>
        {!isAdmin && <SiteFooter />}
      </MotionProvider>

      {!isPrivateWorkspace && <DeferredCampusEntrance />}

      <Toaster richColors position="top-center" />
    </QueryClientProvider>
  );
}
