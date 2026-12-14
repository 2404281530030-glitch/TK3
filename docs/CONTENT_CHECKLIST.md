# Pre-Launch Organiser Content Checklist (Admin Panel)

Complete every item in `/admin` after running migrations `0006`–`0010` and `bun run seed:events --seed-settings --seed-faqs`:

## Site Settings (`/admin` -> Settings)

- [ ] Verify **Festival Name**, **Edition (`3`)**, **Tagline**, and **Hero Eyebrow**.
- [ ] Confirm **Fest Start** & **Fest End** timestamps in **IST (`Asia/Kolkata`)** (powers Hero Countdown, Home schedule headers, and JSON-LD schema).
- [ ] Confirm official **Venue** and full **Address** (`Kashi Institute of Technology, Mirzamurad, Varanasi, UP`).
- [ ] Confirm **Contact Email**, **Contact Phone**, optional **WhatsApp**, and verified `https://` **Instagram / LinkedIn / YouTube** URLs.
- [ ] Review **About Section** heading + paragraphs and **Stats Tiles** (`24h Hackathon`, `6 Departments`, `2 Days`, etc.).
- [ ] Upload crisp high-res **Logo (`512×512`)** and **OG Social Banner (`1280×720`)** if replacing defaults.
- [ ] Verify **SEO Title** and **SEO Meta Description**.
- [ ] Confirm base **Registration Fee (`fee_amount`)**, **Max Events per participant (`max_events`)**, and **Registrations Open** status.
- [ ] Review/publish **FAQs** covering pass fees, team invites, ID card requirements, and refund/desk rules.

## Events Catalog (`/admin` -> Events)

- [ ] Review all 20 seeded draft events (confirm descriptions, team `min_team` / `max_team`, prizes, and `sort_order`).
- [ ] Confirm exact **Starts at** and **Ends at** (`IST`) for each event — especially `startup-expo` (`ends_at` left `NULL` from `"10:00 AM onward"`).
- [ ] Add optional **Opening Ceremony** & **Closing Ceremony** informational/non-competitive entries if desired on `/schedule` (note: public `events_public` builds `/schedule` purely from published events).
- [ ] Fill real **Rules** (up to 4 top rules show on card flip; all show on detail page) and **Registration Deadline (`IST`)**.
- [ ] Configure **Seat Caps (`seats_total`)** where lab capacity is limited (leave blank for unlimited).
- [ ] Decide **Extra Event Fees (`fee_amount`, `fee_mode`)** if applicable (confirm team-fee pricing rule before Day 5–6 checkout build).
- [ ] Add **Coordinator Name** and enable **Show coordinator contact publicly** ONLY for approved helpdesk contacts.
- [ ] Upload custom `1280×720` event banners if replacing seeded artwork, then flip desired events from **`draft`** -> **`published`**.
