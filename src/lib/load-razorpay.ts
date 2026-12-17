let inflightLoad: Promise<boolean> | null = null;

/**
 * Lazily loads Razorpay Standard Checkout SDK once per page lifecycle.
 * Resets cached promise on network/script error so subsequent retries can succeed.
 */
export function loadRazorpay(timeoutMs = 15_000): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
    return Promise.resolve(true);
  }
  if (inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    const script = existing ?? document.createElement("script");
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!ok) inflightLoad = null;
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);

    script.addEventListener(
      "load",
      () => finish(Boolean((window as unknown as { Razorpay?: unknown }).Razorpay)),
      {
        once: true,
      },
    );
    script.addEventListener("error", () => finish(false), { once: true });

    if (!existing) {
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      (document.head ?? document.body).appendChild(script);
    }
  });

  return inflightLoad;
}
