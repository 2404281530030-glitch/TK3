import crypto from "node:crypto";
import postgres from "postgres";
import { assertCliContext, loadLocalEnv, maskEmail } from "./lib/admin-bootstrap.ts";
import { assertSafeDevDatabaseUrl } from "../src/lib/db-test-guard.ts";

const BLOCKED_SUPABASE_HOSTS = ["edzmqwogyimtcvpssbdj"];

const DEMO_STUDENTS = [
  { key: "1", name: "Aarav Sharma", phone: "9839001101", course: "B.Tech", branch: "CSE", year: "3rd Year", paid: true },
  { key: "2", name: "Priya Verma", phone: "9839001102", course: "B.Tech", branch: "AI & ML", year: "2nd Year", paid: true },
  { key: "3", name: "Rohan Singh", phone: "9839001103", course: "MCA", branch: "CS", year: "1st Year", paid: false },
  { key: "4", name: "Ananya Tiwari", phone: "9839001104", course: "BCA", branch: "CS", year: "2nd Year", paid: false },
  { key: "5", name: "Kabir Gupta", phone: "9839001105", course: "B.Tech", branch: "ECE", year: "4th Year", paid: false },
] as const;

function deterministicUuid(seed: string): string {
  const hash = crypto.createHash("sha256").update(seed).digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x40;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function main(): Promise<void> {
  assertCliContext();
  loadLocalEnv();

  const supaUrl = (process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"] ?? "").toLowerCase();
  if (BLOCKED_SUPABASE_HOSTS.some((ref) => supaUrl.includes(ref))) {
    throw new Error("Refusing to seed demo data when SUPABASE_URL points to staging.");
  }

  const rawUrl = process.env["DATABASE_URL"] ?? process.env["LOVABLE_DB_MIGRATION_URL"];
  const safeUrl = assertSafeDevDatabaseUrl(rawUrl, process.env["NODE_ENV"]);
  if (BLOCKED_SUPABASE_HOSTS.some((ref) => safeUrl.toLowerCase().includes(ref))) {
    throw new Error("Refusing to seed demo data against staging DATABASE_URL.");
  }

  const sql = postgres(safeUrl, { max: 5, connect_timeout: 15 });

  try {
    await sql.begin(async (tx) => {
      await tx`
        UPDATE public.settings
        SET registrations_open = true,
            max_events = COALESCE(NULLIF(max_events, 0), 4),
            fee_amount = COALESCE(NULLIF(fee_amount, 0), 200)
        WHERE id = 1
      `;

      // Publish up to 8 seeded events cleanly for dev testing if all are draft
      await tx`
        UPDATE public.events
        SET status = 'published',
            seats_total = COALESCE(seats_total, 100),
            registration_deadline = COALESCE(registration_deadline, now() + interval '45 days'),
            checkin_opens_at = COALESCE(checkin_opens_at, now() - interval '2 hours'),
            checkin_closes_at = COALESCE(checkin_closes_at, now() + interval '48 hours')
        WHERE id IN (
          SELECT id FROM public.events WHERE status <> 'archived' ORDER BY sort_order, slug LIMIT 8
        )
      `;

      const publishedEvents = await tx<{ id: string; slug: string; title: string }[]>`
        SELECT id, slug, title FROM public.events WHERE status = 'published' ORDER BY sort_order, slug LIMIT 3
      `;
      if (publishedEvents.length === 0) {
        throw new Error("No events exist in DEV. Run `bun run seed:events` first.");
      }

      const primaryEvent = publishedEvents[0]!;
      const seededEmails: string[] = [];

      for (const s of DEMO_STUDENTS) {
        const uid = deterministicUuid(`techkriti-dev-demo-student-${s.key}`);
        const email = `dev-demo-${s.key}@example.test`;
        seededEmails.push(email);

        await tx`
          INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
          VALUES (
            ${uid}::uuid,
            '00000000-0000-0000-0000-000000000000',
            ${email},
            'x',
            now(),
            '{"provider":"google","providers":["google"]}'::jsonb,
            ${JSON.stringify({ full_name: s.name })}::jsonb,
            'authenticated',
            'authenticated',
            now(),
            now()
          )
          ON CONFLICT (id) DO NOTHING
        `;

        await tx`
          UPDATE public.participants
          SET full_name = ${s.name},
              phone = ${s.phone},
              college = 'Kashi Institute of Technology',
              course = ${s.course},
              branch = ${s.branch},
              year = ${s.year},
              city = 'Varanasi',
              state = 'Uttar Pradesh',
              profile_completed = true
          WHERE user_id = ${uid}::uuid
        `;

        if (s.paid) {
          const idemKey = `dev-demo-checkout-${s.key}`;
          const existingPay = await tx<{ id: string }[]>`
            SELECT id FROM public.payments WHERE gateway_order_id = ${"ord_demo_" + s.key}
          `;
          if (existingPay.length === 0) {
            const [coRow] = await tx<{ create_checkout: { checkoutId: string; totalPaise: number } }[]>`
              SELECT public.create_checkout(${uid}::uuid, ARRAY[${primaryEvent.id}]::uuid[], ${idemKey}, 60) AS create_checkout
            `;
            const co = coRow!.create_checkout;
            await tx`
              SELECT public.attach_payment_order(${co.checkoutId}::uuid, ${"ord_demo_" + s.key}, ${co.totalPaise})
            `;
            await tx`
              SELECT public.finalize_payment(${"ord_demo_" + s.key}, ${"pay_demo_" + s.key}, ${co.totalPaise}, 'INR', 'upi', 'verify')
            `;
          }
        }
      }

      // Seed one dev coordinator assigned to the primary event
      const coordUid = deterministicUuid("techkriti-dev-demo-coordinator");
      const coordEmail = "dev-demo-coord@example.test";
      await tx`
        INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
        VALUES (
          ${coordUid}::uuid,
          '00000000-0000-0000-0000-000000000000',
          ${coordEmail},
          'x',
          now(),
          '{"provider":"google","providers":["google"]}'::jsonb,
          '{"full_name":"Dev Coordinator"}'::jsonb,
          'authenticated',
          'authenticated',
          now(),
          now()
        )
        ON CONFLICT (id) DO NOTHING
      `;

      const [coordRow] = await tx<{ id: string }[]>`
        INSERT INTO public.coordinators (email, full_name, status, user_id, activated_at)
        VALUES (${coordEmail}, 'Dev Coordinator', 'active', ${coordUid}::uuid, now())
        ON CONFLICT (email) DO UPDATE SET status = 'active', user_id = EXCLUDED.user_id
        RETURNING id
      `;

      await tx`
        INSERT INTO public.coordinator_events (coordinator_id, event_id)
        VALUES (${coordRow!.id}::uuid, ${primaryEvent.id}::uuid)
        ON CONFLICT (coordinator_id, event_id) DO NOTHING
      `;
      await tx`
        INSERT INTO public.user_roles (user_id, role)
        VALUES (${coordUid}::uuid, 'coordinator')
        ON CONFLICT (user_id, role) DO NOTHING
      `;

      // Seed one announcement & one open support query idempotently
      const existingAnn = await tx<{ id: string }[]>`
        SELECT id FROM public.announcements WHERE title = 'Dev Demo Welcome Notice' LIMIT 1
      `;
      if (existingAnn.length === 0) {
        await tx`
          INSERT INTO public.announcements (title, body, audience, status, publish_at, created_by)
          VALUES (
            'Dev Demo Welcome Notice',
            'Sample development announcement for testing participant dashboard feeds.',
            'all',
            'published',
            now() - interval '5 minutes',
            ${coordUid}::uuid
          )
        `;
      }

      const firstStudentId = deterministicUuid("techkriti-dev-demo-student-1");
      const existingQuery = await tx<{ id: string }[]>`
        SELECT id FROM public.support_queries WHERE user_id = ${firstStudentId}::uuid AND subject = 'Demo Desk Question' LIMIT 1
      `;
      if (existingQuery.length === 0) {
        await tx`
          SELECT public.create_support_query(
            ${firstStudentId}::uuid,
            'Aarav Sharma',
            'dev-demo-1@example.test',
            '9839001101',
            'program',
            ${primaryEvent.id}::uuid,
            'Demo Desk Question',
            'Seeded support ticket to verify coordinator and admin query views.'
          )
        `;
      }

      console.log(
        `Seeded DEV demo dataset on ${primaryEvent.slug}: ${seededEmails.map(maskEmail).join(", ")} + coordinator ${maskEmail(coordEmail)}.`,
      );
    });
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("DEV SEED FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
