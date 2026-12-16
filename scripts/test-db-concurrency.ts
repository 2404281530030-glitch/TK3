import postgres from "postgres";
import { loadLocalEnv } from "./lib/admin-bootstrap.ts";
import { assertSafeDevDatabaseUrl } from "../src/lib/db-test-guard.ts";

/**
 * Verifies real multi-connection row locking across Phases 1-6:
 * 1) 100 concurrent legacy `join_event` calls on 10 seats -> max 10 succeed, 0 oversell, 0 deadlocks.
 * 2) 10 parallel event joins by 1 user -> never exceeds `settings.max_events`, 0 deadlocks.
 * 3) 25 parallel `create_checkout` holds on a 5-seat event -> <= 5 holds succeed, 0 oversell, 0 deadlocks.
 * 4) 25 parallel `finalize_payment` calls on same order -> 1 captured payment, 1 registration, 0 deadlocks.
 * 5) 25 parallel `mark_attendance` scans on same registration -> 1 attendance row, 0 deadlocks.
 * 6) 25 parallel `use_meal_token` scans on same secret -> strictly 1 'ok', 24 'already_used', 0 deadlocks.
 * 7) 10 parallel `request_refund` calls against 1 captured payment -> strictly total <= captured paise, 0 deadlocks.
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

    // Scenario 3: 25 concurrent checkout seat holds on a 5-seat event
    const holdSlug = `conc-hold-${runId}`;
    const [holdEv] = await sql<{ id: string }[]>`
      INSERT INTO public.events (slug, title, department, status, seats_total, is_team, min_team, max_team, fee_amount, checkin_opens_at, checkin_closes_at)
      VALUES (${holdSlug}, ${"Hold Race " + runId}, 'Flagship', 'published', 5, false, 1, 1, 0, now() - interval '1 hour', now() + interval '4 hours')
      RETURNING id
    `;
    const holdEventId = holdEv!.id;
    const holdUsers: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const uid = crypto.randomUUID();
      testUserIds.push(uid);
      holdUsers.push(uid);
      await sql`
        INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
        VALUES (${uid}::uuid, '00000000-0000-0000-0000-000000000000', ${`conc-hold-${runId}-${i}@example.org`}, 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Hold Racer"}'::jsonb, 'authenticated', 'authenticated', now(), now())
      `;
      await sql`
        UPDATE public.participants
        SET full_name = 'Hold Racer', phone = ${`982010${String(1000 + i)}`}, college = 'KIT Varanasi',
            course = 'B.Tech', year = '2nd Year', city = 'Varanasi', state = 'Uttar Pradesh', profile_completed = true
        WHERE user_id = ${uid}::uuid
      `;
    }

    let holdSuccess = 0;
    let holdDeadlocks = 0;
    await Promise.all(
      holdUsers.map(async (uid, idx) => {
        try {
          await sql`SELECT public.create_checkout(${uid}::uuid, ARRAY[${holdEventId}]::uuid[], ${`hold-race-${runId}-${idx}`}, 15)`;
          holdSuccess += 1;
        } catch (err) {
          if (String(err).toLowerCase().includes("deadlock")) holdDeadlocks += 1;
        }
      }),
    );
    const [holdCountRow] = await sql<{ c: number }[]>`
      SELECT count(*)::int AS c
      FROM public.checkout_items ci
      JOIN public.checkouts c ON c.id = ci.checkout_id
      WHERE ci.event_id = ${holdEventId}::uuid AND c.status IN ('initiated', 'order_created', 'paid')
    `;
    const actualHolds = holdCountRow?.c ?? -1;
    console.log(
      `Concurrency 3 (25 parallel checkouts / 5 seats): succeeded=${holdSuccess}, storedHolds=${actualHolds}, deadlocks=${holdDeadlocks}`,
    );
    if (holdSuccess !== 5 || actualHolds !== 5 || holdDeadlocks > 0) {
      throw new Error(`Checkout hold race invariant failed (succeeded=${holdSuccess}, holds=${actualHolds}, deadlocks=${holdDeadlocks})`);
    }

    // Scenario 4: 25 parallel finalize_payment calls for the same gateway_order_id
    const finUser = holdUsers[0]!;
    const [coRow] = await sql<{ id: string; total_paise: number }[]>`
      SELECT id, total_paise FROM public.checkouts WHERE user_id = ${finUser}::uuid LIMIT 1
    `;
    const raceOrdId = `ord_race_${runId}`;
    const racePayId = `pay_race_${runId}`;
    await sql`SELECT public.attach_payment_order(${coRow!.id}::uuid, ${raceOrdId}, ${coRow!.total_paise})`;

    let finDeadlocks = 0;
    await Promise.all(
      Array.from({ length: 25 }, async (_, i) => {
        try {
          const src = i % 2 === 0 ? "verify" : "webhook";
          await sql`SELECT public.finalize_payment(${raceOrdId}, ${racePayId}, ${coRow!.total_paise}, 'INR', 'upi', ${src})`;
        } catch (err) {
          if (String(err).toLowerCase().includes("deadlock")) finDeadlocks += 1;
        }
      }),
    );
    const [finRegRow] = await sql<{ c: number }[]>`
      SELECT count(*)::int AS c FROM public.event_registrations WHERE user_id = ${finUser}::uuid AND event_id = ${holdEventId}::uuid AND status = 'confirmed'
    `;
    if ((finRegRow?.c ?? -1) !== 1 || finDeadlocks > 0) {
      throw new Error(`finalize_payment race invariant failed (regs=${finRegRow?.c}, deadlocks=${finDeadlocks})`);
    }
    console.log(`Concurrency 4 (25 parallel finalize_payment calls): regs=1, deadlocks=${finDeadlocks}`);

    // Scenario 5: 25 parallel mark_attendance scans on the same confirmed pass
    const opAdmin = crypto.randomUUID();
    testUserIds.push(opAdmin);
    await sql`
      INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
      VALUES (${opAdmin}::uuid, '00000000-0000-0000-0000-000000000000', ${`conc-op-${runId}@example.org`}, 'x', now(), '{"provider":"google"}'::jsonb, '{"full_name":"Conc Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now())
    `;
    await sql`INSERT INTO public.user_roles (user_id, role) VALUES (${opAdmin}::uuid, 'super_admin') ON CONFLICT DO NOTHING`;

    const [regRow] = await sql<{ id: string; pass_token: string }[]>`
      SELECT id, pass_token FROM public.event_registrations WHERE user_id = ${finUser}::uuid AND event_id = ${holdEventId}::uuid LIMIT 1
    `;
    let attDeadlocks = 0;
    await Promise.all(
      Array.from({ length: 25 }, async () => {
        try {
          await sql`SELECT public.mark_attendance(${opAdmin}::uuid, ${regRow!.pass_token}, ${holdEventId}::uuid, 'qr')`;
        } catch (err) {
          if (String(err).toLowerCase().includes("deadlock")) attDeadlocks += 1;
        }
      }),
    );
    const [attCountRow] = await sql<{ c: number }[]>`
      SELECT count(*)::int AS c FROM public.attendance WHERE registration_id = ${regRow!.id}::uuid
    `;
    if ((attCountRow?.c ?? -1) !== 1 || attDeadlocks > 0) {
      throw new Error(`mark_attendance race failed (rows=${attCountRow?.c}, deadlocks=${attDeadlocks})`);
    }
    console.log(`Concurrency 5 (25 parallel mark_attendance scans): rows=1, deadlocks=${attDeadlocks}`);

    // Scenario 6: 25 parallel use_meal_token scans on the same secret -> strictly 1 'ok' and 24 'already_used'
    const [slotRow] = await sql<{ id: string }[]>`
      INSERT INTO public.meal_slots (event_id, code_prefix, name, meal_date, status, eligibility)
      VALUES (${holdEventId}::uuid, 'CON', ${"Race Meal " + runId}, CURRENT_DATE, 'open', 'present')
      RETURNING id
    `;
    await sql`SELECT public.issue_meal_tokens(${opAdmin}::uuid, ${slotRow!.id}::uuid)`;
    const [tokRow] = await sql<{ secret: string }[]>`
      SELECT secret FROM public.meal_tokens WHERE slot_id = ${slotRow!.id}::uuid AND registration_id = ${regRow!.id}::uuid
    `;
    let mealOk = 0;
    let mealAlready = 0;
    let mealDeadlocks = 0;
    await Promise.all(
      Array.from({ length: 25 }, async () => {
        try {
          const [r] = await sql<{ use_meal_token: { result: string } }[]>`
            SELECT public.use_meal_token(${opAdmin}::uuid, ${tokRow!.secret}) AS use_meal_token
          `;
          if (r?.use_meal_token.result === "ok") mealOk += 1;
          else if (r?.use_meal_token.result === "already_used") mealAlready += 1;
        } catch (err) {
          if (String(err).toLowerCase().includes("deadlock")) mealDeadlocks += 1;
        }
      }),
    );
    if (mealOk !== 1 || mealAlready !== 24 || mealDeadlocks > 0) {
      throw new Error(`use_meal_token race failed (ok=${mealOk}, already_used=${mealAlready}, deadlocks=${mealDeadlocks})`);
    }
    console.log(`Concurrency 6 (25 parallel use_meal_token scans): ok=${mealOk}, already_used=${mealAlready}, deadlocks=${mealDeadlocks}`);

    // Scenario 7: 10 parallel full-amount request_refund calls on 1 captured payment -> strictly 1 succeeds
    const [payRow] = await sql<{ id: string; amount_paise: number }[]>`
      SELECT id, amount_paise FROM public.payments WHERE checkout_id = ${coRow!.id}::uuid LIMIT 1
    `;
    let refOk = 0;
    let refDeadlocks = 0;
    await Promise.all(
      Array.from({ length: 10 }, async (_, idx) => {
        try {
          await sql`
            SELECT public.request_refund(${opAdmin}::uuid, ${payRow!.id}::uuid, NULL::uuid, ${payRow!.amount_paise}, 'Concurrent refund race test', ${`ref-race-${runId}-${idx}`})
          `;
          refOk += 1;
        } catch (err) {
          if (String(err).toLowerCase().includes("deadlock")) refDeadlocks += 1;
        }
      }),
    );
    const [refSumRow] = await sql<{ s: number }[]>`
      SELECT COALESCE(SUM(amount_paise), 0)::int AS s FROM public.refunds WHERE payment_id = ${payRow!.id}::uuid AND status NOT IN ('failed', 'cancelled')
    `;
    if ((refSumRow?.s ?? -1) > payRow!.amount_paise || refOk !== 1 || refDeadlocks > 0) {
      throw new Error(`request_refund cap race failed (refOk=${refOk}, sum=${refSumRow?.s}, cap=${payRow!.amount_paise}, deadlocks=${refDeadlocks})`);
    }
    console.log(`Concurrency 7 (10 parallel full request_refund calls): refOk=${refOk}, sumPaise=${refSumRow?.s}, deadlocks=${refDeadlocks}`);
  } finally {
    // Cleanup temporary test rows in FK-safe order even on failure
    if (testUserIds.length > 0) {
      await sql`DELETE FROM public.meal_token_scans WHERE scanned_by = ANY(${testUserIds}::uuid[]) OR token_id IN (SELECT mt.id FROM public.meal_tokens mt JOIN public.event_registrations r ON r.id = mt.registration_id WHERE r.user_id = ANY(${testUserIds}::uuid[]))`;
      await sql`DELETE FROM public.meal_tokens WHERE registration_id IN (SELECT id FROM public.event_registrations WHERE user_id = ANY(${testUserIds}::uuid[]))`;
      await sql`DELETE FROM public.meal_slots WHERE event_id IN (SELECT id FROM public.events WHERE slug LIKE ${`%-${runId}%`})`;
      await sql`DELETE FROM public.attendance WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM public.notifications WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM public.event_registrations WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM public.refunds WHERE payment_id IN (SELECT id FROM public.payments WHERE user_id = ANY(${testUserIds}::uuid[]))`;
      await sql`DELETE FROM public.payments WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM public.checkout_items WHERE checkout_id IN (SELECT id FROM public.checkouts WHERE user_id = ANY(${testUserIds}::uuid[]))`;
      await sql`DELETE FROM public.checkouts WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM public.user_roles WHERE user_id = ANY(${testUserIds}::uuid[])`;
      await sql`DELETE FROM auth.users WHERE id = ANY(${testUserIds}::uuid[])`;
    }
    await sql`DELETE FROM public.events WHERE slug LIKE ${`%-${runId}%`}`;
    await sql.end();
  }
}

main().catch((err) => {
  console.error("CONCURRENCY TEST FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
