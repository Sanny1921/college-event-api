# QA Evidence - Events Browsing, Event Detail, Registrations (Day 8)

Reference evidence captured during verified QA runs. This is a private
fallback record of what was tested and observed; it is not a substitute for
the live demo.

- Source revision: `bbc583d` (main), 2026-11-25
- App under test: backend `index.js` serving `frontend/` via `express.static`
- Database: MongoDB Atlas, database `college_events_test`, loaded with
  `backend/seed.js` demo data (5 events, 6 active registrations)
- Backend test suite at this revision: 44/44 passing (`npm test`)

## Run prerequisites (reproduction)

1. Node.js 22 (uses the built-in `node --test` runner; no extra test tooling).
2. `cd backend && npm install` (express, mongoose, bcrypt, jsonwebtoken, dotenv).
3. `backend/.env` with `PORT`, `MONGO_URI`, `TEST_MONGO_URI`, `JWT_SECRET`.
4. Internet connectivity to MongoDB Atlas is REQUIRED - the frontend assets
   (HTML/CSS/JS and the vendored React/ReactDOM/Babel runtime in
   `frontend/vendor/`) are served by the app itself with no CDN dependency,
   but every API call reads or writes the Atlas database, so the app does
   not run fully offline.
5. Demo data: `MONGO_URI=$TEST_MONGO_URI node seed.js` (idempotent upserts;
   note `npm test` wipes `college_events_test`, so re-seed after running tests).
6. Serve: `MONGO_URI=$TEST_MONGO_URI node index.js`, open `http://localhost:PORT/`.

## Verified interactions (headless Chrome, CDP-driven, real clicks)

Desktop (1280x900):

| Capture | What it proves |
| --- | --- |
| a3-day8-01-upcoming.png | Upcoming tab lists seeded events with category badges, venues, seat counts, deadlines |
| a3-day8-02-search.png | Title search "cricket" narrows the list to the one matching event |
| a3-day8-03-category.png | Category filter "Cultural" narrows to Cultural events only |
| a3-day8-04-past.png | Past tab shows only elapsed events (Freshers Orientation) |
| a3-day8-05-detail.png | Event detail renders status badge and full details |
| a3-day8-06-registered.png | Student register flow: "You are registered" + seat count dropped 198 -> 197 (verified via API) |
| a3-day8-07-myregistrations.png | My Registrations lists the student's registrations with status and cancel actions |
| a3-day8-08-cancelled.png | Cancel flow: confirmation shown + seat freed back to 198 (verified via API) |

Mobile (390x844, mobile UA; horizontal overflow checked absent on every screen):

| Capture | What it proves |
| --- | --- |
| a3-day8-m01-upcoming.png | List, tabs and filters stack cleanly on a phone viewport |
| a3-day8-m02-search.png | Search filtering works on the phone viewport |
| a3-day8-m03-detail.png | Detail page and cancel action usable on phone |
| a3-day8-m04-myregistrations.png | My Registrations cards stack with working cancel buttons |

Known cosmetic note: the navbar wraps into multiple rows at 390px width;
readable and fully usable, not broken.

---

# Final verification pass (2026-11-27)

- Source revision: final README/dashboard commit of 2026-11-27 (see git log)
- Backend suite: 44/44 passing, run on 2026-11-27 before the browser passes
- Database: `college_events_test` re-seeded after the test run (seed output
  "5 events, 6 active registrations")
- All four e2e passes re-run green on 2026-11-27: student desktop, student
  mobile (390x844), organizer dashboard desktop, organizer dashboard mobile

Final captures (prefixed a3-final-):

| Capture set | What it proves |
| --- | --- |
| a3-final-student-01..08 | Full student flow on desktop: upcoming list, search, category filter, past tab, detail, register (seats 198 -> 197 via API), My Registrations, cancel (seat freed back to 198) |
| a3-final-student-m01..m04 | Student list, search, detail and My Registrations on a 390px mobile viewport, no horizontal overflow |
| a3-final-dash-01..06 | Organizer dashboard on desktop: event list, attendees, attendee search (3 -> 1 row for "priya"), create event, edit capacity (40 -> 45 shown), cancel + re-open |
| a3-final-dash-m01..m06 | Same organizer flow on the 390px viewport, no page-level horizontal overflow; the attendee table scrolls horizontally by design (Day 9 fix) |
