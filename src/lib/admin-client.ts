import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  clearLegacyOrganiserLocalStorage,
  getBrowserSessionStorage,
  ORGANISER_SESSION_STORAGE_KEY,
} from "@/lib/browser-session";

if (typeof window !== "undefined") {
  clearLegacyOrganiserLocalStorage();
}

// Organiser sessions are deliberately isolated from participant sign-in
// and stored in sessionStorage so closing the tab or browser signs out cleanly.
export const adminClient = createClient<Database>(
  import.meta.env["VITE_SUPABASE_URL"],
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  {
    auth: {
      storageKey: ORGANISER_SESSION_STORAGE_KEY,
      storage: getBrowserSessionStorage(),
      persistSession: true,
      autoRefreshToken: true,
    },
  },
);
