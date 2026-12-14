import postgres from "postgres";
import { loadLocalEnv } from "./lib/admin-bootstrap.ts";
import { assertSafeDevDatabaseUrl } from "../src/lib/db-test-guard.ts";

/**
 * Verifies real multi-connection row locking in `check_can_join` / `join_event`:
 * 1) 100 concurrent user registrations competing for a 10-seat event -> exactly 10 succeed, 0 oversell, 0 deadlocks.
 * 2) 15 concurrent joins by a single user across multiple events -> never exceeds `settings.max_events`, 0 deadlocks.
 */
async function main(): Promise<void> {
  loadLocalEnv();
  const rawUrl = process.env["DATABASE_URL"] ?? process.env["LOVABLE_DB_MIGRATION_URL"];
  const safeUrl = assertSafeDevDatabaseUrl(rawUrl, process.env["NODE_ENV"]);

  const sql = postgres(safeUrl, { max: 40, connect_timeout: 15 });
  const runId = crypto.randomUUID().slice(0, 8);
  const limitedSlug = `conc-seats-${runId}`;
  const multiSlugs = Array.from({ length: 10 }, (_, i) => `conc-multi-${runId}-${i}`);
  const testUserIds: string[] = [];
  let origMaxEvents = 4;

  try {
    const [settingsRow] = await sql<{ max_events: number; registrations_open: boolean }[]>`
      SELECT max_events, registrations_open FROM public.settings WHERE id = 1
    `;
    origMaxEvents = settingsRow?.max_events ?? 4;

    if (!settingsRow?.registrations_open) {
      await sql`UPDATE public.settings SET registrations_open = true WHERE id = 1`;
    }

    // Seed events directly as service role / db owner
    await sql`
      INSERT INTO public.events (slug, title, department, status, seats_total, is_team, min_team, max_team)
      VALUES (${limitedSlug}, ${"Seat Concurrency Event " + runId}, 'Flagship', 'published', 10, false, 1, 1)
    `;
    for (const s of multiSlugs) {
      await sql`
        INSERT INTO public.events (slug, title, department, status, seats_total, is_team, min_team, max_team)
        VALUES (${s}, ${"Multi Event " + s}, 'Flagship', 'published', 50, false, 1, 1)
      `;
    }

    // Seed 100 paid, profile-completed participants
    for (let i = 0; i < 100; i += 1) {
      const uid = crypto.randomUUID();
      testUserIds.push(uid);
      const email = `conc-${runId}-${i}@example.org`;
      const phone = `981029${String(1000 + i)}`;
      await sql`
        INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
        VALUES (${uid}::uuid, '00000000-0000-0000-0000-000000000000', ${email}, 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Conc Tester"}'::jsonb, 'authenticated', 'authenticated', now(), now())
      `;
      await sql`
        UPDATE public.participants
        SET full_name = 'Conc Tester', phone = ${phone}, college = 'KIT Varanasi', course = 'B.Tech',
            year = '2nd Year', city = 'Varanasi', state = 'Uttar Pradesh',
            profile_completed = true, payment_status = 'paid', amount_paid = 200
        WHERE user_id = ${uid}::uuid
      `;
    }

    // Scenario 1: 100 parallel joins on 10 seats
    let seatSuccess = 0;
    let deadlocks = 0;
    await Promise.all(
      testUserIds.map(async (uid) => {
        try {
          await sql.begin(async (tx) => {
            await tx.unsafe(`SELECT set_config('request.jwt.claim.sub', '${uid}', true); SET LOCAL ROLE authenticated;`);
            await tx.unsafe(`SELECT public.join_event('${limitedSlug}')`);
          });
          seatSuccess += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes("deadlock")) deadlocks += 1;
        }
      }),
    );

    const [seatCountRow] = await sql<{ c: number }[]>`
      SELECT count(*)::int AS c FROM public.event_registrations WHERE event_slug = ${limitedSlug}
    `;
    const actualSeats = seatCountRow?.c ?? -1;
    console.log(
      `Concurrency 1 (100 parallel joins / 10 seats): succeeded=${seatSuccess}, stored=${actualSeats}, deadlocks=${deadlocks}`,
    );
    if (seatSuccess !== 10 || actualSeats !== 10 || deadlocks > 0) {
      throw new Error(`Seat concurrency invariant failed (succeeded=${seatSuccess}, actual=${actualSeats}, deadlocks=${deadlocks})`);
    }

    // Scenario 2: Single user hammering 10 different events concurrently vs max_events
    const singleUser = crypto.randomUUID();
    testUserIds.push(singleUser);
    await sql`
      INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
      VALUES (${singleUser}::uuid, '00000000-0000-0000-0000-000000000000', ${"conc-one-" + runId + "@example.org"}, 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Single Hammer"}'::jsonb, 'authenticated', 'authenticated', now(), now())
    `;
    await sql`
      UPDATE public.participants
      SET full_name = 'Single Hammer', phone = '9810299999', college = 'KIT Varanasi', course = 'B.Tech',
          year = '2nd Year', city = 'Varanasi', state = 'Uttar Pradesh',
          profile_completed = true, payment_status = 'paid', amount_paid = 200
      WHERE user_id = ${singleUser}::uuid
    `;

    let userSuccess = 0;
    let userDeadlocks = 0;
    await Promise.all(
      multiSlugs.map(async (slug) => {
        try {
          await sql.begin(async (tx) => {
            await tx.unsafe(`SELECT set_config('request.jwt.claim.sub', '${singleUser}', true); SET LOCAL ROLE authenticated;`);
            await tx.unsafe(`SELECT public.join_event('${slug}')`);
          });
          userSuccess += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes("deadlock")) userDeadlocks += 1;
        }
      }),
    );

    const [userRegRow] = await sql<{ c: number }[]>`
      SELECT count(*)::int AS c FROM public.event_registrations WHERE user_id = ${singleUser}::uuid
    `;
    const actualUserRegs = userRegRow?.c ?? -1;
    console.log(
      `Concurrency 2 (10 parallel events / 1 user, max=${origMaxEvents}): succeeded=${userSuccess}, stored=${actualUserRegs}, deadlocks=${userDeadlocks}`,
    );
    if (actualUserRegs > origMaxEvents || actualUserRegs !== userSuccess || userDeadlocks > 0) {
      throw new Error(`max_events concurrency invariant failed (stored=${actualUserRegs}, max=${origMaxEvents}, deadlocks=${userDeadlocks})`);
    }
  } finally {
    // Cleanup temporary test rows even on failure
    if (testUserIds.length > 0) {
      await sql`DELETE FROM public.event_registrations WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM auth.users WHERE id = ANY(${testUserIds}::uuid[])`;
    }
    await sql`DELETE FROM public.events WHERE slug = ANY(${[limitedSlug, ...multiSlugs]}::text[])`;
    await sql.end();
  }
}

main().catch((err) => {
  console.error("CONCURRENCY TEST FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
