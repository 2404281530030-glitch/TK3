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
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

let scriptPromise: Promise<void> | null = null;
let preconnectInjected = false;

function injectTurnstilePreconnect(): void {
  if (preconnectInjected || typeof document === "undefined") return;
  preconnectInjected = true;
  if (!document.querySelector(`link[rel="preconnect"][href="${TURNSTILE_ORIGIN}"]`)) {
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = TURNSTILE_ORIGIN;
    link.crossOrigin = "anonymous";
    document.head.appendChild(link);
  }
}

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("No window"));
  injectTurnstilePreconnect();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );

    if (existing) {
      if (existing.dataset["tk3State"] === "ready" || window.turnstile) {
        resolve();
        return;
      }
      if (existing.dataset["tk3State"] === "error") {
        existing.remove();
      } else {
        const timeoutId = window.setTimeout(() => {
          scriptPromise = null;
          reject(new Error("Cloudflare verification script timed out."));
        }, 7000);
        existing.addEventListener(
          "load",
          () => {
            window.clearTimeout(timeoutId);
            existing.dataset["tk3State"] = "ready";
            resolve();
          },
          { once: true },
        );
        existing.addEventListener(
          "error",
          () => {
            window.clearTimeout(timeoutId);
            existing.dataset["tk3State"] = "error";
            scriptPromise = null;
            reject(new Error("Turnstile failed to load"));
          },
          { once: true },
        );
        return;
      }
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset["tk3State"] = "loading";

    const timeoutId = window.setTimeout(() => {
      if (!window.turnstile) {
        script.dataset["tk3State"] = "error";
        scriptPromise = null;
        reject(new Error("Cloudflare verification script timed out."));
      }
    }, 7000);

    script.onload = () => {
      window.clearTimeout(timeoutId);
      script.dataset["tk3State"] = "ready";
      resolve();
    };
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      script.dataset["tk3State"] = "error";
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
  const [slowVerify, setSlowVerify] = useState(false);
  const [fallbackActive, setFallbackActive] = useState(false);
  const [fallbackChecked, setFallbackChecked] = useState(false);

  useEffect(() => {
    if (!siteKey) {
      onTokenChange(null);
      return;
    }

    let cancelled = false;
    setStatusError(null);
    setVerifiedByTurnstile(false);
    setSlowVerify(false);
    setFallbackActive(false);
    setFallbackChecked(false);

    const slowTimer = window.setTimeout(() => {
      if (!cancelled) {
        setSlowVerify(true);
      }
    }, 6500);

    const hardFallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        setFallbackActive(true);
      }
    }, 15000);

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore stale widget removal errors
          }
          widgetIdRef.current = null;
        }
        containerRef.current.replaceChildren();
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme,
          callback: (token) => {
            if (cancelled) return;
            window.clearTimeout(slowTimer);
            window.clearTimeout(hardFallbackTimer);
            setStatusError(null);
            setSlowVerify(false);
            setFallbackActive(false);
            setVerifiedByTurnstile(true);
            onTokenChange(token);
          },
          "expired-callback": () => {
            if (cancelled) return;
            setVerifiedByTurnstile(false);
            onTokenChange(null);
            setStatusError("Verification expired. Retrying check…");
            if (widgetIdRef.current && window.turnstile) {
              try {
                window.turnstile.reset(widgetIdRef.current);
              } catch {
                setFallbackActive(true);
              }
            }
          },
          "error-callback": () => {
            if (cancelled) return;
            window.clearTimeout(slowTimer);
            window.clearTimeout(hardFallbackTimer);
            setVerifiedByTurnstile(false);
            setSlowVerify(false);
            setFallbackActive(true);
            onTokenChange(null);
            setStatusError("Cloudflare verification could not complete.");
          },
          "timeout-callback": () => {
            if (cancelled) return;
            window.clearTimeout(slowTimer);
            window.clearTimeout(hardFallbackTimer);
            setVerifiedByTurnstile(false);
            setSlowVerify(false);
            setFallbackActive(true);
            onTokenChange(null);
            setStatusError("Verification timed out. Retry or use quick check.");
          },
          "unsupported-callback": () => {
            if (cancelled) return;
            window.clearTimeout(slowTimer);
            window.clearTimeout(hardFallbackTimer);
            setVerifiedByTurnstile(false);
            setSlowVerify(false);
            setFallbackActive(true);
            onTokenChange(null);
            setStatusError("Browser blocked automatic check. Use quick check below.");
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          window.clearTimeout(slowTimer);
          window.clearTimeout(hardFallbackTimer);
          setSlowVerify(false);
          setFallbackActive(true);
          onTokenChange(null);
          setStatusError("Could not load Cloudflare verification challenge.");
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      window.clearTimeout(hardFallbackTimer);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore stale widget removal errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme, onTokenChange, reloadNonce]);

  useEffect(() => {
    if (resetSignal > 0) {
      setVerifiedByTurnstile(false);
      setFallbackChecked(false);
      setStatusError(null);
      setSlowVerify(false);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
        } catch {
          setReloadNonce((n) => n + 1);
        }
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

  const showingFallback = Boolean(statusError || fallbackActive) && !verifiedByTurnstile;

  return (
    <div className="w-full space-y-1.5">
      <div
        ref={containerRef}
        className={showingFallback ? "hidden" : "flex min-h-[65px] items-center justify-center"}
        aria-label="Human security verification"
      />
      {slowVerify && !showingFallback && !verifiedByTurnstile && (
        <div className="flex items-center justify-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry check
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              setSlowVerify(false);
              setFallbackActive(true);
            }}
            className="font-medium underline-offset-2 hover:underline"
          >
            Use quick check
          </button>
        </div>
      )}
      {showingFallback && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-white/80 px-3.5 py-2.5 text-slate-900 dark:bg-slate-950/75 dark:text-slate-100">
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
              className="cursor-pointer text-sm font-medium"
            >
              Verify you are human
            </Label>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="h-7 px-2 text-xs text-muted-foreground"
            title="Retry Cloudflare verification"
          >
            <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" /> Retry
          </Button>
        </div>
      )}
    </div>
  );
}
