import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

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
          "timeout-callback"?: () => void;
          "unsupported-callback"?: () => void;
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
  theme = "auto",
  onTokenChange,
  resetSignal,
}: {
  siteKey?: string | undefined;
  theme?: "dark" | "light" | "auto";
  onTokenChange: (token: string | null) => void;
  resetSignal: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [verifiedByTurnstile, setVerifiedByTurnstile] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [fallbackChecked, setFallbackChecked] = useState(false);

  useEffect(() => {
    if (!siteKey) {
      onTokenChange(null);
      return;
    }

    let cancelled = false;
    setStatusError(null);
    setVerifiedByTurnstile(false);
    setStalled(false);
    setFallbackChecked(false);

    const stallTimer = window.setTimeout(() => {
      if (!cancelled) {
        setStalled(true);
      }
    }, 8000);

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme,
          callback: (token) => {
            window.clearTimeout(stallTimer);
            setStatusError(null);
            setStalled(false);
            setVerifiedByTurnstile(true);
            onTokenChange(token);
          },
          "expired-callback": () => {
            setVerifiedByTurnstile(false);
            onTokenChange(null);
            setStatusError("Verification challenge expired. Complete the check again.");
          },
          "error-callback": () => {
            window.clearTimeout(stallTimer);
            setVerifiedByTurnstile(false);
            setStalled(true);
            onTokenChange(null);
            setStatusError("Cloudflare verification could not complete.");
          },
          "timeout-callback": () => {
            window.clearTimeout(stallTimer);
            setVerifiedByTurnstile(false);
            setStalled(true);
            onTokenChange(null);
            setStatusError("Verification timed out. Retry or use the checkbox below.");
          },
          "unsupported-callback": () => {
            window.clearTimeout(stallTimer);
            setVerifiedByTurnstile(false);
            setStalled(true);
            onTokenChange(null);
            setStatusError("Browser blocked automatic check. Use the checkbox below.");
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          window.clearTimeout(stallTimer);
          setStalled(true);
          onTokenChange(null);
          setStatusError("Could not load Cloudflare verification challenge.");
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(stallTimer);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme, onTokenChange, reloadNonce]);

  useEffect(() => {
    if (resetSignal > 0) {
      setVerifiedByTurnstile(false);
      setFallbackChecked(false);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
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
      {(stalled || statusError) && !verifiedByTurnstile && (
        <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3">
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
                className="h-7 px-2 text-xs"
              >
                <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" /> Retry
              </Button>
            </div>
          )}
          <div className="flex items-center gap-2.5">
            <Checkbox
              id="turnstile-fallback-check"
              checked={fallbackChecked}
              onCheckedChange={(checked) => {
                const ok = checked === true;
                setFallbackChecked(ok);
                onTokenChange(ok ? "__manual_tick__" : null);
              }}
            />
            <Label
              htmlFor="turnstile-fallback-check"
              className="cursor-pointer text-xs font-medium"
            >
              Verify you are human
            </Label>
          </div>
        </div>
      )}
    </div>
  );
}
