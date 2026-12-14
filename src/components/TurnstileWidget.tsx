import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "dark" | "light" | "auto";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("No window"));
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile failed to load")), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Could not load Cloudflare Turnstile verification script."));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function TurnstileWidget({
  siteKey,
  onTokenChange,
  resetSignal,
}: {
  siteKey?: string | undefined;
  onTokenChange: (token: string | null) => void;
  resetSignal: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!siteKey) {
      onTokenChange(null);
      return;
    }

    let cancelled = false;
    setStatusError(null);

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "dark",
          callback: (token) => {
            setStatusError(null);
            onTokenChange(token);
          },
          "expired-callback": () => {
            onTokenChange(null);
            setStatusError("Verification challenge expired. Complete the check again.");
          },
          "error-callback": () => {
            onTokenChange(null);
            setStatusError("Security verification failed to complete. Retry below.");
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          onTokenChange(null);
          setStatusError("Could not load human verification challenge.");
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, onTokenChange, reloadNonce]);

  useEffect(() => {
    if (resetSignal > 0 && widgetIdRef.current && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
      onTokenChange(null);
    }
  }, [resetSignal, onTokenChange]);

  if (!siteKey) {
    return (
      <div
        role="note"
        className="rounded-xl border border-amber/35 bg-amber/10 p-3 text-xs text-muted-foreground"
      >
        Bot verification is inactive because{" "}
        <code className="font-mono text-foreground">VITE_TURNSTILE_SITE_KEY</code> is not set in
        this environment. Configure Turnstile before enabling public login.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div ref={containerRef} className="min-h-[66px]" aria-label="Human security verification" />
      {statusError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 text-xs text-destructive"
        >
          <span>{statusError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="h-8 px-2 text-xs"
          >
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Retry
          </Button>
        </div>
      )}
    </div>
  );
}
