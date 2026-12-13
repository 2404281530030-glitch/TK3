import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Organiser sessions are deliberately isolated from participant sign-in.
export const adminClient = createClient<Database>(
  import.meta.env["VITE_SUPABASE_URL"],
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  { auth: { storageKey: "techkriti-organiser-session" } },
);
