import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";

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
  const queryClient = new QueryClient();
  const cspNonce = getServerCspNonce();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    ...(cspNonce ? { ssr: { nonce: cspNonce } } : {}),
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
