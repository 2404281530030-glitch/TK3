import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  clearBrowserSessionAlive,
  clearLegacyOrganiserLocalStorage,
  enforceStudentSessionLifecycle,
  getBrowserSessionStorage,
  markBrowserSessionAlive,
  ORGANISER_SESSION_STORAGE_KEY,
  TAB_SESSION_ALIVE_KEY,
} from "../src/lib/browser-session";

const ROOT = path.resolve(import.meta.dir, "..");

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k: string) {
      return map.has(k) ? (map.get(k) ?? null) : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

describe("session-only browser persistence", () => {
  test("adminClient uses sessionStorage (never localStorage) and removes legacy localStorage sessions", () => {
    const adminClientSrc = fs.readFileSync(path.join(ROOT, "src/lib/admin-client.ts"), "utf8");
    expect(adminClientSrc).toContain("getBrowserSessionStorage()");
    expect(adminClientSrc).toContain("clearLegacyOrganiserLocalStorage()");
    expect(adminClientSrc).toContain("ORGANISER_SESSION_STORAGE_KEY");

    const localStore = createMemoryStorage({
      [ORGANISER_SESSION_STORAGE_KEY]: '{"access_token":"old"}',
      [`${ORGANISER_SESSION_STORAGE_KEY}-code-verifier`]: "old-pkce",
      "other-preference": "keep-me",
    });

    clearLegacyOrganiserLocalStorage(localStore);
    expect(localStore.getItem(ORGANISER_SESSION_STORAGE_KEY)).toBeNull();
    expect(localStore.getItem(`${ORGANISER_SESSION_STORAGE_KEY}-code-verifier`)).toBeNull();
    expect(localStore.getItem("other-preference")).toBe("keep-me");
  });

  test("getBrowserSessionStorage uses sessionStorage and returns undefined when blocked", () => {
    const sessionStore = createMemoryStorage();
    expect(getBrowserSessionStorage(sessionStore)).toBe(sessionStore);

    const brokenStore = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {},
      removeItem() {},
    };
    expect(getBrowserSessionStorage(brokenStore)).toBeUndefined();
  });

  test("enforceStudentSessionLifecycle clears persisted student tokens after browser/tab close", () => {
    const localStore = createMemoryStorage({
      "sb-edzmqwogyimtcvpssbdj-auth-token": '{"access_token":"stale"}',
      "sb-edzmqwogyimtcvpssbdj-auth-token-code-verifier": "stale-verifier",
      "techkriti-theme": "dark",
    });
    const sessionStore = createMemoryStorage();

    enforceStudentSessionLifecycle({
      win: {
        localStorage: localStore,
        sessionStorage: sessionStore,
        location: { pathname: "/dashboard", search: "", hash: "", hostname: "example.com" },
      },
    });

    expect(localStore.getItem("sb-edzmqwogyimtcvpssbdj-auth-token")).toBeNull();
    expect(localStore.getItem("sb-edzmqwogyimtcvpssbdj-auth-token-code-verifier")).toBeNull();
    expect(localStore.getItem("techkriti-theme")).toBe("dark");
    expect(sessionStore.getItem(TAB_SESSION_ALIVE_KEY)).toBe("1");
  });

  test("keeps active student session intact across same-tab reloads when sessionStorage marker exists", () => {
    const localStore = createMemoryStorage({
      "sb-edzmqwogyimtcvpssbdj-auth-token": '{"access_token":"active-tab-jwt"}',
    });
    const sessionStore = createMemoryStorage({
      [TAB_SESSION_ALIVE_KEY]: "1",
    });

    enforceStudentSessionLifecycle({
      win: {
        localStorage: localStore,
        sessionStorage: sessionStore,
        location: { pathname: "/dashboard", search: "", hash: "", hostname: "example.com" },
      },
    });

    expect(localStore.getItem("sb-edzmqwogyimtcvpssbdj-auth-token")).toBe(
      '{"access_token":"active-tab-jwt"}',
    );
  });

  test("preserves PKCE code-verifier during active /auth?code= OAuth callback while clearing stale JWTs", () => {
    const localStore = createMemoryStorage({
      "sb-edzmqwogyimtcvpssbdj-auth-token": '{"access_token":"old"}',
      "sb-edzmqwogyimtcvpssbdj-auth-token-code-verifier": "active-pkce-verifier",
    });
    const sessionStore = createMemoryStorage();

    enforceStudentSessionLifecycle({
      win: {
        localStorage: localStore,
        sessionStorage: sessionStore,
        location: {
          pathname: "/auth",
          search: "?code=oauth_code_123",
          hash: "",
          hostname: "example.com",
        },
      },
    });

    expect(localStore.getItem("sb-edzmqwogyimtcvpssbdj-auth-token")).toBeNull();
    expect(localStore.getItem("sb-edzmqwogyimtcvpssbdj-auth-token-code-verifier")).toBe(
      "active-pkce-verifier",
    );
  });

  test("markBrowserSessionAlive and clearBrowserSessionAlive manage the tab session marker safely", () => {
    const sessionStore = createMemoryStorage();
    markBrowserSessionAlive(sessionStore);
    expect(sessionStore.getItem(TAB_SESSION_ALIVE_KEY)).toBe("1");

    clearBrowserSessionAlive(sessionStore);
    expect(sessionStore.getItem(TAB_SESSION_ALIVE_KEY)).toBeNull();
  });

  test("never modifies generated Supabase files", () => {
    const clientSrc = fs.readFileSync(
      path.join(ROOT, "src/integrations/supabase/client.ts"),
      "utf8",
    );
    expect(clientSrc).toContain("This file is automatically generated");
    expect(clientSrc).toContain("brokeredPreviewStorage");
  });
});
