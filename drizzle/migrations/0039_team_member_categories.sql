-- Migration 0039: Add 6-tier leadership & coordinator categories to public.team_members
-- Categories:
--   01. director          — Institutional Leadership
--   02. dean              — Academic Leadership
--   03. faculty_head      — Faculty Leadership
--   04. event_head        — Event Management & Execution
--   05. organising_member — Core Organising Committee
--   06. coordinator       — Department-wise Coordinators

ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'organising_member';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'team_members_category_check'
      AND conrelid = 'public.team_members'::regclass
  ) THEN
    ALTER TABLE public.team_members
      ADD CONSTRAINT team_members_category_check
      CHECK (
        category IN (
          'director',
          'dean',
          'faculty_head',
          'event_head',
          'organising_member',
          'coordinator'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_team_members_category_sort
  ON public.team_members (is_active, category, sort_order, created_at);

-- Track migration history idempotently
INSERT INTO public._schema_migrations (filename)
VALUES ('0039_team_member_categories.sql')
ON CONFLICT (filename) DO NOTHING;

-- Seed initial leadership slots and 36 official coordinators only when table is empty
DO $$
BEGIN
  IF (SELECT count(*) FROM public.team_members) = 0 THEN
    INSERT INTO public.team_members (name, designation, department, bio, category, sort_order, is_active)
    VALUES
      -- 01–03. Institutional, Academic & Faculty Leadership (editable by Super Admin)
      ('Director', 'Institutional Leadership', 'Administration', 'Kashi Institute of Technology, Varanasi', 'director', 1, true),
      ('Dean', 'Academic Leadership', 'Administration', 'Kashi Institute of Technology, Varanasi', 'dean', 1, true),
      ('Faculty Head', 'Faculty Leadership', 'Faculty', 'Techkriti 3.0 Faculty Coordinator', 'faculty_head', 1, true),

      -- 06. Department-wise Coordinators (36 coordinators from official Coordinator Duties sheet)
      -- 24-Hour Hackathon (7 dedicated)
      ('Aakash Maurya', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 10, true),
      ('Adarsh Raj', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 20, true),
      ('Anushka Singh', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 30, true),
      ('Harshita Mishra', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 40, true),
      ('Nikhil Yadav', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 50, true),
      ('Prince Maurya', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 60, true),
      ('Ritika Singh', 'Hackathon Coordinator', '24-Hour Hackathon', '24-Hour Hackathon (Day 1–2 · Noon to noon · D Block Lab)', 'coordinator', 70, true),

      -- Flagship & Exhibitions (9)
      ('Ankur Kuswaha', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Project Showcase (Day 2 · 9:30 AM onwards)', 'coordinator', 110, true),
      ('Harsh Tripathi', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 120, true),
      ('Saket Prakash Tripathi', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Startup Expo (Day 1 · 3:00 PM–4:45 PM)', 'coordinator', 130, true),
      ('Sakshi Singh', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Startup Expo (Day 1 · 3:00 PM–4:45 PM)', 'coordinator', 140, true),
      ('Shivam Gautam', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Fastest Typing Challenge (Day 2 · 2:00 PM–3:00 PM)', 'coordinator', 150, true),
      ('Shriya Srivastava', 'Event Coordinator', 'Flagship & Exhibitions', 'Tech Exhibition (Day 1 · 11:00 AM–1:00 PM) • Mind Arena – Quiz (Day 1 · 1:00 PM–3:00 PM)', 'coordinator', 160, true),
      ('Aman Tiwari', 'Event Coordinator', 'Flagship & Exhibitions', 'Startup Expo (Day 1 · 3:00 PM–4:45 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 170, true),
      ('Ankit Tiwari', 'Event Coordinator', 'Flagship & Exhibitions', 'Startup Expo (Day 1 · 3:00 PM–4:45 PM) • Fastest Typing Challenge (Day 2 · 2:00 PM–3:00 PM)', 'coordinator', 180, true),
      ('Jahnvi Singh', 'Event Coordinator', 'Flagship & Exhibitions', 'Reel Rush (Day 1 · 12:30 PM–2:00 PM) • Startup Expo (Day 1 · 3:00 PM–4:45 PM)', 'coordinator', 190, true),

      -- CSE / AI & ML / BCA / MCA (7)
      ('Kajal Kannaujiya', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Web Sprint (Day 2 · 11:00 AM–1:00 PM) • Debugging Contest (Day 2 · 1:00 PM–3:00 PM)', 'coordinator', 210, true),
      ('Raj Sharma', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Web Sprint (Day 2 · 11:00 AM–1:00 PM) • Debugging Contest (Day 2 · 1:00 PM–3:00 PM)', 'coordinator', 220, true),
      ('Rishabh', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Gaming Arena (Day 2 · 9:30 AM–11:00 AM) • Web Sprint (Day 2 · 11:00 AM–1:00 PM)', 'coordinator', 230, true),
      ('Sahil Maurya', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Gaming Arena (Day 2 · 9:30 AM–11:00 AM) • Web Sprint (Day 2 · 11:00 AM–1:00 PM)', 'coordinator', 240, true),
      ('Priya Pandey', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Reel Rush (Day 1 · 12:30 PM–2:00 PM) • Web Sprint (Day 2 · 11:00 AM–1:00 PM)', 'coordinator', 250, true),
      ('Mukesh Yadav', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Mind Arena – Quiz (Day 1 · 1:00 PM–3:00 PM) • Debugging Contest (Day 2 · 1:00 PM–3:00 PM)', 'coordinator', 260, true),
      ('Shiva Mahika', 'Event Coordinator', 'CSE / AI & ML / BCA / MCA', 'Reel Rush (Day 1 · 12:30 PM–2:00 PM) • Debugging Contest (Day 2 · 1:00 PM–3:00 PM)', 'coordinator', 270, true),

      -- Mechanical (1)
      ('Harshit Singh', 'Event Coordinator', 'Mechanical', 'CAD Clash (Day 1 · 11:00 AM–12:30 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 310, true),

      -- Biotechnology (2)
      ('Annu Kumari', 'Event Coordinator', 'Biotechnology', 'BioLab Quest (Day 1 · 2:00 PM–3:30 PM) • Fastest Typing Challenge (Day 2 · 2:00 PM–3:00 PM)', 'coordinator', 410, true),
      ('Jyoti Rani', 'Event Coordinator', 'Biotechnology', 'Mind Arena – Memory Master (Day 1 · 11:00 AM–12:30 PM) • BioLab Quest (Day 1 · 2:00 PM–3:30 PM)', 'coordinator', 420, true),

      -- Open / Common Events (10)
      ('Ariyahi Chaubey', 'Event Coordinator', 'Open / Common Events', 'Mind Arena – Memory Master (Day 1 · 11:00 AM–12:30 PM) • Project Showcase (Day 2 · 9:30 AM onwards)', 'coordinator', 510, true),
      ('Ayush Kumar Singh', 'Event Coordinator', 'Open / Common Events', 'Battle of Minds – Debate (Day 1 · 12:30 PM–2:30 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 520, true),
      ('Jiya Singh', 'Event Coordinator', 'Open / Common Events', 'Battle of Minds – Debate (Day 1 · 12:30 PM–2:30 PM) • Project Showcase (Day 2 · 9:30 AM onwards)', 'coordinator', 530, true),
      ('Rajveer Singh', 'Event Coordinator', 'Open / Common Events', 'Reel Rush (Day 1 · 12:30 PM–2:00 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 540, true),
      ('Ritesh Singh', 'Event Coordinator', 'Open / Common Events', 'Mind Arena – Memory Master (Day 1 · 11:00 AM–12:30 PM) • Gaming Arena (Day 2 · 9:30 AM–11:00 AM)', 'coordinator', 550, true),
      ('Riya Pandey', 'Event Coordinator', 'Open / Common Events', 'Mind Arena – Memory Master (Day 1 · 11:00 AM–12:30 PM) • Virtual Escape Room (Day 2 · 1:00 PM–2:30 PM)', 'coordinator', 560, true),
      ('Rohan Ray', 'Event Coordinator', 'Open / Common Events', 'Battle of Minds – Debate (Day 1 · 12:30 PM–2:30 PM) • Project Showcase (Day 2 · 9:30 AM onwards)', 'coordinator', 570, true),
      ('Sneha Singh', 'Event Coordinator', 'Open / Common Events', 'Battle of Minds – Debate (Day 1 · 12:30 PM–2:30 PM) • Virtual Escape Room (Day 2 · 1:00 PM–2:30 PM)', 'coordinator', 580, true),
      ('Suraj Patel', 'Event Coordinator', 'Open / Common Events', 'Mind Arena – Quiz (Day 1 · 1:00 PM–3:00 PM) • Fastest Typing Challenge (Day 2 · 2:00 PM–3:00 PM)', 'coordinator', 590, true),
      ('Sweta Mishra', 'Event Coordinator', 'Open / Common Events', 'Mind Arena – Quiz (Day 1 · 1:00 PM–3:00 PM) • Virtual Escape Room (Day 2 · 1:00 PM–2:30 PM)', 'coordinator', 600, true);
  END IF;
END $$;
