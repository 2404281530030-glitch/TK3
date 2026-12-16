# Admin Guide — Coordinators, Event Portals & Entry Desk

## 1. Creating an Event Coordinator

1. Sign in to `/admin` as an `admin` or `super_admin`.
2. Open **RBAC & Staff** -> **Add Coordinator / Team Member**.
3. Enter Full Name, Email ID, and a temporary 12+ character Password (never share passwords in public channels; the coordinator must replace it on first login).
4. Select **Event Coordinator** (`coordinator`) and choose one or more assigned events (**required**).
5. Optional: enter a **Public Contact Phone** (shown to students **only after** they check in at that event).
6. Submit and copy the temporary login details once.

## 2. Approving an Entry Verifier (Gate / Desk Duty)

1. In **RBAC & Staff** -> **Coordinators**, click **Edit events / desk** on a coordinator (or toggle **Entry verifier** when creating).
2. Tick **I have verified this person's identity** and save.
3. Only active coordinators with `can_scan_entry = true` for that event can confirm entries on `/admin/scan`.

## 3. Running a Gate Desk (`/admin/scan`)

1. Coordinator signs in via `/auth` (Coordinator login) or `/admin`.
2. Open **Entry Scan Desk** (`/admin/scan`), tap **Start Camera Scanner**, and scan the student's live rotating Entry QR from their dashboard.
3. Verify the student's name, college, and profile photo, tick **Physical ID card handed over**, and tap **Confirm Entry**.
4. The student's digital ID immediately updates to **Entry successful** and their old QR is invalidated.
