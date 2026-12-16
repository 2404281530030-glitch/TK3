import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  AppError,
  SERVER_NOT_CONFIGURED_MESSAGE,
  serializeServerError,
} from "../src/lib/errors.ts";
import {
  assertServerEnv,
  getServerEnv,
  hasAllServerEnv,
  REQUIRED_SERVER_ENV,
} from "../src/lib/server-env.ts";
import { mapErrorToUi, sanitizeUserErrorMessage } from "../src/lib/error-messages.ts";
import { buildHealthResponse } from "../src/routes/api/health.ts";

const ENV_SNAPSHOT = { ...process.env };

afterEach(() => {
  for (const key of [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
  ]) {
    if (ENV_SNAPSHOT[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = ENV_SNAPSHOT[key];
    }
  }
});

describe("Server configuration & error handling", () => {
  test("assertServerEnv rejects missing or empty strings and never prints values", () => {
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    process.env["SUPABASE_URL"] = "https://dev-example.supabase.co";
    process.env["TEST_PRESENT_SECRET"] = "top_secret_val_12345";

    const logged = [];
    const origError = console.error;
    console.error = (...args) => logged.push(args.join(" "));

    try {
      let caught = null;
      try {
        assertServerEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect(caught.code).toBe("SERVER_NOT_CONFIGURED");
      expect(caught.httpStatus).toBe(503);
      expect(caught.userMessage).toBe(SERVER_NOT_CONFIGURED_MESSAGE);
      expect(caught.userMessage).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(caught.userMessage.toLowerCase()).not.toContain("lovable");

      // Empty whitespace string treated as missing
      process.env["SUPABASE_SERVICE_ROLE_KEY"] = "   ";
      let caughtEmpty = null;
      try {
        assertServerEnv(["SUPABASE_SERVICE_ROLE_KEY"]);
      } catch (err) {
        caughtEmpty = err;
      }
      expect(caughtEmpty).toBeInstanceOf(AppError);
      expect(caughtEmpty.code).toBe("SERVER_NOT_CONFIGURED");

      // Logs variable names only, never secret values
      const combinedLogs = logged.join("\n");
      expect(combinedLogs).toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(combinedLogs).not.toContain("top_secret_val_12345");
    } finally {
      delete process.env["TEST_PRESENT_SECRET"];
      console.error = origError;
    }

    // Present variables succeed and Workers envBinding fallback works
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_dummy_valid";
    const resolved = assertServerEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    expect(resolved.SUPABASE_SERVICE_ROLE_KEY).toBe("sb_secret_dummy_valid");
    expect(getServerEnv("CF_ONLY_VAR", { CF_ONLY_VAR: "bound_val" })).toBe("bound_val");
  });

  test("serializeServerError turns generated missing-env errors into SERVER_NOT_CONFIGURED", () => {
    const raw = new Error(
      "Missing Supabase environment variable(s): SUPABASE_SERVICE_ROLE_KEY. Connect Supabase in Lovable Cloud.",
    );
    const out = serializeServerError(raw);
    expect(out).toEqual({
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    });
    expect(out.message).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(out.message.toLowerCase()).not.toContain("lovable");
  });

  test("mapErrorToUi separates SERVER_NOT_CONFIGURED, NETWORK, conflict, rate limit, and UNKNOWN", () => {
    const cfg = mapErrorToUi({
      ok: false,
      code: "SERVER_NOT_CONFIGURED",
      message: SERVER_NOT_CONFIGURED_MESSAGE,
    });
    expect(cfg.code).toBe("SERVER_NOT_CONFIGURED");
    expect(cfg.showContactLink).toBe(true);
    expect(cfg.message).not.toContain("Network issue");

    const net = mapErrorToUi(new TypeError("Failed to fetch"), {
      networkMessage: "Network issue while saving profile. Your entries are preserved — retry.",
    });
    expect(net.code).toBe("NETWORK");
    expect(net.message).toContain("Network issue");

    const conflict = mapErrorToUi({
      ok: false,
      code: "VERSION_CONFLICT",
      message: "Your profile was updated elsewhere.",
    });
    expect(conflict.code).toBe("VERSION_CONFLICT");
    expect(conflict.message).toBe("Your profile was updated elsewhere.");

    const rate = mapErrorToUi({
      ok: false,
      code: "RATE_LIMITED",
      message: "Too many profile updates. Try again in 30s.",
      retryAfterSeconds: 30,
    });
    expect(rate.code).toBe("RATE_LIMITED");
    expect(rate.retryAfterSeconds).toBe(30);

    const unknown = mapErrorToUi(new Error("Unexpected HTTP 500 failure"));
    expect(unknown.code).toBe("UNKNOWN");
    expect(unknown.message).not.toContain("Network issue");

    // Safety net strips any stray leak wording
    const sanitized = sanitizeUserErrorMessage(
      "Missing environment variable FOO in Lovable Cloud",
      "fallback",
    );
    expect(sanitized).toBe(SERVER_NOT_CONFIGURED_MESSAGE);
    expect(sanitized.toLowerCase()).not.toContain("lovable");
    expect(sanitized.toLowerCase()).not.toContain("environment variable");
  });

  test("/api/health reports ok and configured cleanly without leaking env names or values", async () => {
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    process.env["SUPABASE_URL"] = "https://dev-example.supabase.co";
    process.env["SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_dummy";

    const resFalse = buildHealthResponse(
      new Request("https://example.test/api/health", {
        headers: { "cf-connecting-ip": "203.0.113.10" },
      }),
    );
    expect(resFalse.status).toBe(200);
    expect(resFalse.headers.get("cache-control")).toBe("no-store");
    const textFalse = await resFalse.text();
    const bodyFalse = JSON.parse(textFalse);
    expect(bodyFalse).toEqual({ ok: true, configured: false });
    expect(Object.keys(bodyFalse).sort()).toEqual(["configured", "ok"]);
    expect(textFalse).not.toContain("SUPABASE_");
    expect(textFalse).not.toContain("sb_publishable_dummy");
    expect(textFalse.toLowerCase()).not.toContain("lovable");

    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_dummy";
    expect(hasAllServerEnv(REQUIRED_SERVER_ENV)).toBe(true);

    const resTrue = buildHealthResponse(
      new Request("https://example.test/api/health", {
        headers: { "cf-connecting-ip": "203.0.113.11" },
      }),
    );
    expect(resTrue.status).toBe(200);
    expect(resTrue.headers.get("cache-control")).toBe("no-store");
    expect(await resTrue.json()).toEqual({ ok: true, configured: true });
  });

  test("generated wrangler.json enables process.env secret visibility on Cloudflare Workers", () => {
    const wranglerPath = path.join(process.cwd(), ".output", "server", "wrangler.json");
    if (fs.existsSync(wranglerPath)) {
      const wrangler = JSON.parse(fs.readFileSync(wranglerPath, "utf8"));
      const dateStr = String(wrangler.compatibility_date ?? "");
      const flags = Array.isArray(wrangler.compatibility_flags) ? wrangler.compatibility_flags : [];
      expect(dateStr >= "2025-04-01" || flags.includes("nodejs_compat_populate_process_env")).toBe(
        true,
      );
      expect(flags).toContain("nodejs_compat");
    }
  });
});
