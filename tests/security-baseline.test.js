import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { applySecurityHeaders, buildSecurityHeaders } from "../src/lib/security-headers";

const ROOT = path.resolve(import.meta.dir, "..");

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

describe("security headers baseline", () => {
  test("includes required hardening headers and omits HSTS in development", () => {
    const headers = buildSecurityHeaders({
      isProduction: false,
      supabaseUrl: "https://example.supabase.co",
      nonce: "nonce123",
    });

    expect(headers["Strict-Transport-Security"]).toBeUndefined();
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
    expect(headers["Permissions-Policy"]).toContain("camera=(self)");
    expect(headers["Permissions-Policy"]).toContain("microphone=()");
    expect(headers["Permissions-Policy"]).toContain("geolocation=(self)");

    const csp = headers["Content-Security-Policy-Report-Only"];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("'nonce-nonce123'");
    expect(csp).toContain("https://checkout.razorpay.com");
    expect(csp).toContain("wss://*.supabase.co");
    expect(csp).toContain("media-src 'self'");
  });

  test("includes HSTS in production and removes X-Powered-By", () => {
    const headers = buildSecurityHeaders({ isProduction: true });
    expect(headers["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");

    const response = new Response("ok", {
      headers: { "X-Powered-By": "Express" },
    });
    const hardened = applySecurityHeaders(response, { isProduction: true });
    expect(hardened.headers.get("X-Powered-By")).toBeNull();
    expect(hardened.headers.get("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  test("handles immutable Response headers cleanly", () => {
    const redirectResponse = Response.redirect("https://example.com/", 302);
    const hardened = applySecurityHeaders(redirectResponse, { isProduction: true });
    expect(hardened.status).toBe(302);
    expect(hardened.headers.get("X-Frame-Options")).toBe("DENY");
    expect(hardened.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("database migration security", () => {
  test("latest handle_new_user never grants admin and newer migrations contain no hardcoded admin email", () => {
    const migrationsDir = path.join(ROOT, "drizzle", "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    expect(files.length).toBeGreaterThanOrEqual(3);

    let latestHandleNewUser = "";
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      const match = sql.match(
        /CREATE OR REPLACE FUNCTION public\.handle_new_user\(\)[\s\S]*?\$\$;/i,
      );
      if (match) {
        latestHandleNewUser = match[0];
      }

      if (file >= "0002_") {
        expect(sql).not.toMatch(/INSERT\s+INTO\s+(?:public\.)?user_roles[^;]*['"]admin['"]/i);
        expect(sql).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
      }
    }

    expect(latestHandleNewUser).not.toBe("");
    expect(latestHandleNewUser.toLowerCase()).not.toContain("'admin'");
    expect(latestHandleNewUser).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});

describe("repository hygiene and env coverage", () => {
  test(".gitignore blocks .env files, keys, and local overrides while keeping .env.example", () => {
    const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
    for (const rule of [".env", ".env.*", "!.env.example", "*.pem", "secrets/", "supabase/.temp"]) {
      expect(gitignore).toContain(rule);
    }
  });

  test(".env.example documents every environment variable read by app and config", () => {
    const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
    const scanFiles = [
      ...walkFiles(path.join(ROOT, "src")),
      path.join(ROOT, "drizzle.config.ts"),
    ].filter((f) => /\.(ts|tsx|js|jsx)$/.test(f));

    const foundVars = new Set();
    const viteBuiltins = new Set(["NODE_ENV", "DEV", "PROD", "SSR", "BASE_URL", "MODE"]);
    const envRegex =
      /(?:process\.env|import\.meta\.env)(?:\.([A-Z0-9_]+)|\[\s*["']([A-Z0-9_]+)["']\s*\])/g;

    for (const filePath of scanFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const match of content.matchAll(envRegex)) {
        const varName = match[1] ?? match[2];
        if (varName && !viteBuiltins.has(varName)) {
          foundVars.add(varName);
        }
      }
    }

    expect(foundVars.size).toBeGreaterThan(0);
    for (const varName of foundVars) {
      expect(envExample).toContain(`${varName}=`);
    }
  });

  test("robots.txt and private routes enforce crawler restrictions", () => {
    const robots = fs.readFileSync(path.join(ROOT, "public", "robots.txt"), "utf8");
    for (const route of ["/admin", "/dashboard", "/auth", "/api"]) {
      expect(robots).toContain(`Disallow: ${route}`);
    }

    for (const routeFile of [
      "src/routes/admin.tsx",
      "src/routes/auth.tsx",
      "src/routes/_authenticated/dashboard.tsx",
    ]) {
      const content = fs.readFileSync(path.join(ROOT, routeFile), "utf8");
      expect(content).toContain("noindex");
    }
  });

  test("source routes never import server-only admin bootstrap scripts", () => {
    const srcFiles = walkFiles(path.join(ROOT, "src")).filter((f) => /\.(ts|tsx|js|jsx)$/.test(f));
    for (const filePath of srcFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toMatch(/scripts\/(grant-admin|list-admins)/);
    }
  });
});

describe("client build secret scan", () => {
  test("client build output contains no server secrets or bootstrap scripts", () => {
    const candidates = [path.join(ROOT, "dist", "client"), path.join(ROOT, ".output", "public")];
    const clientDir = candidates.find((dir) => fs.existsSync(dir));

    if (!clientDir) {
      throw new Error(
        "Client build output missing (dist/client or .output/public). Run build first.",
      );
    }

    const clientAssets = walkFiles(clientDir).filter((f) => /\.(js|mjs|html|css)$/.test(f));
    expect(clientAssets.length).toBeGreaterThan(0);

    const forbidden = [
      "SUPABASE_SERVICE_ROLE_KEY",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
      "LOVABLE_DB_MIGRATION_URL",
      "service_role",
      "grant-admin",
      "list-admins",
    ];

    for (const asset of clientAssets) {
      const content = fs.readFileSync(asset, "utf8");
      for (const token of forbidden) {
        expect(content).not.toContain(token);
      }
    }
  });
});
