# College Event & Registration Management System

**Submitted by:** Sunny Tiwari
**College:** Quad ai
**Assignment:** CSP201 Full Stack Web Development, Assignment 3 - backend platform where college administrators create events and students register to participate.

## Stack

- `backend/`: Node.js, Express, MongoDB Atlas, Mongoose, bcrypt, JWT, dotenv, CORS (single `index.js`).
- `frontend/`: React 18 single-page app, one file per component, compiled in the
  browser by Babel standalone and served by the same Express app
  (`express.static`). The React/ReactDOM/Babel runtime is vendored under
  `frontend/vendor/` (react 18.3.1, react-dom 18.3.1, babel-standalone 7.26.4),
  so the frontend assets are served entirely by this app with no CDN.

## Running locally

```bash
cd backend
npm install
cp .env.example .env   # fill in MONGO_URI, TEST_MONGO_URI, JWT_SECRET, PORT
node index.js          # serves API + frontend on http://localhost:3000
```

Internet access is required at runtime: the frontend assets are self-hosted,
but every API call reads or writes the MongoDB Atlas database, so the app does
not run fully offline.

Demo data (idempotent - safe to re-run; verified 2026-11-26):

```bash
node seed.js
```

Seed accounts (demo passwords only): `admin@quad-ai.example`,
`organizer@quad-ai.example`, `aarav|priya|rahul@student.quad-ai.example`.

## Tests

```bash
cd backend
npm test   # node --test, 44 tests against TEST_MONGO_URI (college_events_test)
```

Note: the test suites wipe `college_events_test`; re-run `node seed.js` after
testing if you want demo data back in that database.

## API endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | public | Service and database status |
| POST | `/api/auth/register` | public | Register a student account (bcrypt hash, JWT returned) |
| POST | `/api/auth/login` | public | Log in (all roles), returns JWT |
| POST | `/api/users` | admin | Create organizer or admin accounts |
| POST | `/api/events` | organizer/admin | Create an event |
| GET | `/api/events` | public | List events; `filter=upcoming\|today\|past` (`today` = events starting on the current IST calendar day), `search`, `category`, `date=YYYY-MM-DD` |
| GET | `/api/events/:id` | public | Event details with seats available and registration status |
| PUT | `/api/events/:id` | organizer (own) / admin | Update an event; `{"cancelled": true}` cancels it |
| POST | `/api/events/:id/register` | student | Register for an upcoming event |
| GET | `/api/registrations/my` | student | The logged-in student's registrations |
| DELETE | `/api/registrations/:id` | student (own) | Cancel a registration (until the event starts) |
| GET | `/api/events/:id/registrations` | organizer (own) / admin | Attendee list; `search` by student name or email |
| GET | `/api/dashboard/organizer` | organizer/admin | Organizer's events with registration totals and seats |

Errors share one JSON shape: `{ "error": { "code", "message" } }`.

## Roles

- **student**: browses events, registers, cancels own registrations.
- **organizer**: creates events, manages only the events they created, views
  their attendee lists.
- **admin**: organizer rights over every event, plus creating
  organizer/admin accounts.

## Security and validation notes

- Passwords hashed with bcrypt (cost 10); JWT authentication via
  `Authorization: Bearer` header.
- Role middleware enforces student/organizer/admin boundaries; organizers are
  limited to their own events for writes and attendee lists.
- Server-side validation on all writes: required fields, string lengths,
  email format, positive integer capacity, deadline before event date,
  capacity never below seats already registered.
- Malformed JSON bodies and unknown `/api` routes return the shared JSON
  error shape, never the default Express HTML error page.

## Concurrency design (and its documented limitation)

Seats are protected against oversell by an atomic counter and conditional
writes:

- Registration increments `registeredCount` on the event only if it is still
  below `maxCapacity` (single conditional `findOneAndUpdate`), then creates
  the Registration document. The count that decides admission is the same
  write that takes the seat, so two simultaneous registrations cannot both
  take the last seat (covered by `test/concurrency.test.js`).
- Cancelling flips the registration `registered -> cancelled` in one
  conditional write, so concurrent cancels cannot double-release a seat.
- Reducing capacity is guarded server-side: the update applies only if the
  live counter still fits the new capacity (`$expr`-style guard via a
  conditional update), which linearizes a capacity reduction against a
  simultaneous registration.

**Limitation (known, not automated):** the seat increment and the
Registration insert are not a transaction. A process crash between them
leaks exactly one counter seat (counter says one more registered than there
are live Registration documents). The drift is conservative only - it can
make an event look one seat fuller than it is, it can never oversell.
Reconciliation procedure: for the affected event, recompute
`registeredCount` as the count of live Registrations with status
`registered` and set the counter to that value, e.g. in the mongo shell or a
one-off script: count `Registration.find({ event: <id>, status: "registered" })`
then `Event.updateOne({ _id: <id> }, { $set: { registeredCount: <count> } })`.
`seed.js` performs no such repair; the check is a manual, deliberate step.

## Frontend pages

- `#/` - event browsing: Today (default), Upcoming and Past tabs, title search,
  category and date filters.
- `#/events/:id` - event detail with register / cancel for students.
- `#/my` - the student's registrations with cancel.
- `#/dashboard` - organizer dashboard: create/edit events, attendee list
  with search, cancel/re-open an event.
- `#/login`, `#/register` - authentication.

Verified interaction captures (desktop and mobile) with reproduction
prerequisites live in `docs/qa-evidence/`.
