// Deliberate, one-time fresh-database bootstrap. Never invoked by the normal build.
import postgres from "postgres";
import fs from "node:fs";
import { createHash } from "node:crypto";

const ref = process.env.TK3_FRESH_REF;
const mode = process.env.TK3_BOOTSTRAP_MODE;
if (!/^[a-z0-9]{20}$/.test(ref ?? "") || !["probe","apply","catalog"].includes(mode))
  throw new Error("Set an explicit fresh project reference and bootstrap mode.");
if (process.env.SUPABASE_PROJECT_REF !== ref || new URL(process.env.SUPABASE_URL).hostname !== ref + ".supabase.co")
  throw new Error("Supabase environment does not match the explicitly approved fresh project.");

const urls = [process.env.POSTGRES_URL_NON_POOLING, process.env.POSTGRES_URL]
  .filter(Boolean).filter((u,i,a) => a.indexOf(u) === i);
function matches(u) {
  let parsed;
  try { parsed = new URL(u); } catch { return false; }
  return parsed.protocol === "postgresql:" || parsed.protocol === "postgres:"
    ? parsed.hostname === "db." + ref + ".supabase.co" ||
      (parsed.hostname.endsWith(".pooler.supabase.com") && decodeURIComponent(parsed.username).endsWith("." + ref))
    : false;
}
const eligible = urls.filter(matches);
if (!eligible.length) throw new Error("No matching project-specific Postgres connection.");
let db;
for (const url of eligible) {
  const candidate = postgres(url, {max:1,prepare:false,ssl:"require",connect_timeout:12,onnotice:()=>{}});
  try {
    await candidate.unsafe("SELECT 1");
    db = candidate;
    break;
  } catch (e) {
    console.log("TK3 connection attempt failed:", e.code || e.name);
    await candidate.end({timeout:1});
  }
}
if (!db) throw new Error("Database connection unavailable.");
const files = fs.readdirSync("drizzle/migrations").filter(x=>/^\d{4}_.+\.sql$/.test(x)).sort();
if (files.length !== 39 || files.some((file,i)=>Number(file.slice(0,4))!==i))
  throw new Error("Unexpected migration history; review before proceeding.");
const nameFor = i => files[i];
const shaFor = text => createHash("sha256").update(text).digest("hex");
let stage = "probe";
try {
  const [state] = await db.unsafe("SELECT to_regclass('public.events') IS NOT NULL AS events_exists, to_regclass('public.settings') IS NOT NULL AS settings_exists, to_regclass('public._tk3_fresh_migrations') IS NOT NULL AS tracking_exists, (SELECT count(*)::int FROM auth.users) AS auth_users, (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public') AS public_tables");
  console.log("TK3 database state", JSON.stringify(state));
  if (mode === "probe") {
    if (state.tracking_exists) {
      const rows = await db.unsafe("SELECT filename FROM public._tk3_fresh_migrations ORDER BY filename");
      console.log("TK3 recorded migrations", rows.length);
    }
  } else {
    if (state.auth_users !== 0) throw new Error("Refusing to initialize a database containing auth users.");
    if (!state.tracking_exists) {
      if (state.events_exists || state.settings_exists || state.public_tables !== 0)
        throw new Error("Refusing to initialize a non-empty, untracked public schema.");
      if (mode === "catalog") throw new Error("Schema initialization is required first.");
      await db.begin(async tx => {
        await tx.unsafe("CREATE TABLE public._tk3_fresh_migrations (filename text PRIMARY KEY, sha256 text NOT NULL, project_ref text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()); ALTER TABLE public._tk3_fresh_migrations ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public._tk3_fresh_migrations FROM PUBLIC, anon, authenticated, service_role;");
      });
    }
    const applied = await db.unsafe("SELECT filename, sha256, project_ref FROM public._tk3_fresh_migrations ORDER BY filename");
    for (const entry of applied) {
      if (entry.project_ref !== ref || !files.includes(entry.filename) ||
          shaFor(fs.readFileSync("drizzle/migrations/" + entry.filename, "utf8")) !== entry.sha256)
        throw new Error("Existing migration tracking does not match this exact project/source.");
    }
    if (applied.some((entry,i)=>entry.filename!==nameFor(i))) throw new Error("Non-contiguous migration history.");
    if (mode === "apply") {
      for (let n = applied.length; n < files.length; n++) {
        const file = files[n]; stage=file;
        const content = fs.readFileSync("drizzle/migrations/" + file,"utf8");
        await db.begin(async tx => {
          await tx.unsafe("SELECT pg_advisory_xact_lock(184271311)");
          const [{count}] = await tx.unsafe("SELECT count(*)::int AS count FROM public._tk3_fresh_migrations");
          if (count !== n) throw new Error("Another bootstrap is active.");
          const [{users}] = await tx.unsafe("SELECT count(*)::int AS users FROM auth.users");
          if (users !== 0) throw new Error("Auth users appeared during initialization; stopping.");
          await tx.unsafe(content);
          if (n === 0) await tx.unsafe("UPDATE public.settings SET registrations_open=false, fee_amount=149, max_events=3 WHERE id=1");
          await tx.unsafe("INSERT INTO public._tk3_fresh_migrations(filename,sha256,project_ref) VALUES ($1,$2,$3)",[file,shaFor(content),ref]);
        });
        console.log("TK3 applied",file);
      }
      await db.unsafe("UPDATE public.settings SET registrations_open=false, fee_amount=149, max_events=3 WHERE id=1");
    }
    if (mode === "catalog") {
      if (applied.length !== files.length) throw new Error("Apply all reviewed migrations before loading catalog.");
      stage="catalog";
      // Seed only an empty fresh catalog. Never overwrite staff-edited content.
      const entries = JSON.parse(fs.readFileSync("scripts/data/fresh-tk3-catalog.json","utf8"));
      await db.begin(async tx => {
        await tx.unsafe("SELECT pg_advisory_xact_lock(184271311)");
        const [counts] = await tx.unsafe("SELECT (SELECT count(*)::int FROM public.events) AS events,(SELECT count(*)::int FROM auth.users) AS users");
        if (counts.users !== 0 || counts.events !== 0) throw new Error("Catalog/database is not empty; no seeding performed.");
        await tx.unsafe("UPDATE public.settings SET event_name='Techकृति',event_edition=3,tagline='INNOVATE. CREATE. COMPETE. COLLABORATE.',hero_eyebrow='Kashi Institute of Technology, Varanasi',college_name='Kashi Institute of Technology, Varanasi',college_short_name='KIT Varanasi',event_start='2027-02-26T00:00:00+05:30',event_end='2027-02-27T23:59:59+05:30',venue='Kashi Institute of Technology, Mirzamurad, Varanasi',address='23 km Milestone, Varanasi-Prayagraj Road, Mirzamurad, Varanasi 221307',fee_amount=149,max_events=3,registrations_open=false,announcement='Event schedule and registration opening will be announced by the organisers.' WHERE id=1");
        for (const row of entries) {
          await tx.unsafe("INSERT INTO public.events (slug,title,department,type_label,brief,description,is_team,min_team,max_team,venue,flagship,fee_amount,fee_mode,included_in_base_pass,status,sort_order,image_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0,'per_person',$12,'published',$13,$14)",[row.slug,row.title,row.department,row.type_label,row.brief,row.brief,row.is_team,row.min_team,row.max_team,row.venue,row.flagship,row.included_in_base_pass,row.sort_order,row.image_url]);
        }
      });
      console.log("TK3 seeded official notice catalog", entries.length);
    }
    stage="verification";
    const [verification] = await db.unsafe("SELECT (SELECT count(*)::int FROM public._tk3_fresh_migrations) AS migrations,(SELECT count(*)::int FROM public.events_public) AS published_events,(SELECT registrations_open FROM public.settings WHERE id=1) AS registrations_open,(SELECT fee_amount FROM public.settings WHERE id=1) AS fee,(SELECT max_events FROM public.settings WHERE id=1) AS max_events");
    console.log("TK3 verification",JSON.stringify(verification));
  }
} catch(e) {
  // Do not print SQL text, connection strings, bound values or raw provider errors.
  console.error("TK3 stopped at",stage,"(code:",e.code || e.name, "position:", e.position || "n/a", ")");
  process.exitCode=1;
} finally {
  await db.end({timeout:2});
}
