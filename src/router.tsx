import { dehydrate, hydrate, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { enforceStudentSessionLifecycle } from "./lib/browser-session";
import { routeTree } from "./routeTree.gen";

if (typeof window !== "undefined") {
  enforceStudentSessionLifecycle();
}

function getServerCspNonce(): string | undefined {
  if (typeof window !== "undefined") return undefined;
  try {
    const ctx = getGlobalStartContext() as { cspNonce?: string } | undefined;
    return ctx?.cspNonce;
  } catch {
    return undefined;
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 45_000,
      },
    },
  });
  const cspNonce = getServerCspNonce();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    dehydrate: () => ({
      // Dehydrate only settled public catalog queries into the HTML snapshot for zero-flash hydration
      queryClientState: JSON.parse(
        JSON.stringify(
          dehydrate(queryClient, {
            shouldDehydrateQuery: (q) => q.state.status === "success" && q.queryKey[0] === "public",
          }),
        ),
      ),
    }),
    hydrate: (dehydrated) => {
      const state = (dehydrated as { queryClientState?: Parameters<typeof hydrate>[1] } | undefined)
        ?.queryClientState;
      if (state) {
        hydrate(queryClient, state);
      }
    },
    ...(cspNonce ? { ssr: { nonce: cspNonce } } : {}),
    scrollRestoration: true,
    defaultPreloadStaleTime: 30_000,
  });

  return router;
};
