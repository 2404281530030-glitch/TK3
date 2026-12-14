# Organiser CMS & Settings Guide (`/admin`)

All fest events, timings, FAQs, fees, and site details are managed dynamically through `/admin`. Public routes reflect updates within **~45–60 seconds** (in-memory single-flight server cache `45s` + HTTP `s-maxage=60`).

## 1. Managing Events (**Events** Tab)

- **Search, Filter & Pagination:** Search by title or slug (debounced), filter by department (`event_departments`) or workflow status (`draft`, `published`, `archived`), sorted by `sort_order` (`20` rows per page).
- **Creating an Event:**
  - Fill **Title** (slug auto-generates cleanly from title and can only be customized before initial save; **slugs are immutable after creation** to preserve registrations and links).
  - Plain text only: `<` and `>` characters and invisible control characters are blocked at both form and database levels.
  - Select **Department**, **Team vs Solo** (`1–10` team bounds when team-enabled), **Venue**, **Starts/Ends at (IST / Asia/Kolkata)**, **Registration deadline (IST)**, **Total seats** (leave empty for unlimited), **Extra event fee (`₹`)** and **Fee mode** (`per_person` / `per_team` — stored now; fee calculation & cart launch on Days 5–6), **Rules** (up to 20 plain-text lines), and **Cover Image** (canvas-cropped to `1280×720` WebP, EXIF stripped, max `1.5 MB` in `public-assets/events/`).
  - **Coordinator Visibility Toggle:** Leave _Make coordinator phone & email publicly visible_ OFF unless intended; turning it ON exposes coordinator phone/email on public event pages and flip cards.
- **Workflow & Safety Controls:**
  - **Draft -> Published -> Archived:** Seeded events begin in `draft` so nothing goes public until reviewed.
  - **Archiving vs Hard Deleting:** Events with zero registrations/teams can be deleted permanently behind confirmation; once any participant registration or team exists, hard deletion is blocked at the database and only **Archive** is allowed.
  - **Conflict Detection:** Every update checks `version`; if another organiser saved first, choose **Reload latest** or **Overwrite with my changes**.
  - **Fee Change Guard:** Editing `fee_amount` or `fee_mode` when registrations already exist prompts explicit confirmation (Day 5–6 payment snapshots keep prior registrants' original price).

## 2. Managing Site Settings, FAQs & Audit Trail (**Settings** Tab)

- **Registration Controls:** Toggle **Registrations open**, update base pass `fee_amount`, `max_events` (`1–10`), and plain-text **Announcement banner**. Toggling registration open/closed or changing base fee requires confirmation. (`team_fee` and `gaming_fee` remain read-only deprecated database columns.)
- **Site Identity, Dates, Contact & Branding:** Configure fest edition, tagline, `event_start` / `event_end` (powers Hero countdown + Schedule + JSON-LD in IST), campus venue/address, email/phone/WhatsApp, HTTPS social links, up to 4 About paragraphs, up to 6 Highlight Stats tiles, logo (`512×512` WebP) and OG banner (`1280×720` WebP), plus SEO title/description.
- **FAQs Manager:** Add, reorder, hide, edit, or delete active student FAQs rendered on Home.
- **Audit Trail Panel:** Read-only viewer showing the latest 20 append-only `audit_logs` diffs across events, settings, FAQs, and departments (actor masked email, timestamp in IST, changed column before/after diff).
