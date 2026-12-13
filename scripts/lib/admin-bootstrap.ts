import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../../src/integrations/supabase/types.ts";

export function assertCliContext(): void {
  if (typeof window !== "undefined") {
    throw new Error("Admin bootstrap scripts may only run in a local server/CLI process.");
  }
}

function parseEnvLine(rawLine: string): [string, string] | null {
  const line = rawLine.trim();
  if (!line || line.startsWith("#")) return null;
  const cleaned = line.startsWith("export ") ? line.slice(7).trim() : line;
  const eqIndex = cleaned.indexOf("=");
  if (eqIndex <= 0) return null;
  const key = cleaned.slice(0, eqIndex).trim();
  let value = cleaned.slice(eqIndex + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return key ? [key, value] : null;
}

export function loadLocalEnv(cwd = process.cwd()): void {
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.join(cwd, filename);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const parsed = parseEnvLine(line);
      if (!parsed) continue;
      const [key, value] = parsed;
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return "***";
  const first = trimmed[0] ?? "*";
  const domain = trimmed.slice(atIndex + 1);
  return `${first}***@${domain}`;
}

export function createServiceRoleClient() {
  assertCliContext();
  loadLocalEnv();

  const supabaseUrl = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];

  if (!supabaseUrl || !serviceRoleKey || serviceRoleKey.startsWith("your-")) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment or .env.local.",
    );
  }

  return createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
