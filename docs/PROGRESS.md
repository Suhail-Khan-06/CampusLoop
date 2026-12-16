# CampusLoop — Progress

## Completed

### Milestone 0 — Environment
- Git repository initialized and pushed to GitHub.
- Code0 connected; repository indexed.
- `.gitignore` corrected (see `CODE0_LOG.md`).
- Backend dependencies (Express, Mongoose, dotenv) installed in `server/`.
- MongoDB Atlas connection verified; `GET /api/health` reports `connected`.
- Transaction commit and rollback verified with `server/test-transaction.js`.
- Credentials kept in `server/.env`, which Git ignores.

### Milestone 1 — Application foundation
**Status:** implemented, independently runtime-verified, committed and pushed.

Delivered:
- Project docs: `SPEC.md`, `PROGRESS.md`, `CODE0_LOG.md`.
- Backend split into app creation (`src/app.js`), configuration (`src/config/`) and server startup (`src/server.js`).
- Consistent JSON errors, `{ error: { code, message, details? } }`, and a 404 handler. Unexpected errors return a generic 500.
- npm scripts: `start`, `dev`, `test` (restricted to `tests/**/*.test.js`) and a separate manual `verify:transaction`.
- `server/.env.example` with placeholders only.
- React + Vite client in `client/`, with a dev proxy to port 5000 and a backend health page.
- MongoDB startup diagnostics: a "Connecting to MongoDB Atlas..." message and a 10-second server selection timeout, added manually.

Verification:
- `npm --prefix server test`: **10 passed, 0 failed, 0 skipped**. The tests never connect to the live database.
  1. `GET /api/health` returns ok with the database reported as disconnected
  2. Unknown routes return 404 `NOT_FOUND`
  3. Malformed JSON returns 400 `INVALID_JSON`
  4. Express is not advertised in response headers
  5. Oversized JSON returns 413 `PAYLOAD_TOO_LARGE` *(added manually during review)*
  6. Artificial error routes are not exposed by the real app *(added manually during review)*
  7. `HttpError` status, code and message are sent, and `details` is omitted when absent
  8. `HttpError` details are included when provided
  9. Unexpected errors return a generic 500 without leaking internals
  10. Errors thrown in async handlers are caught
- `npm --prefix client run build`: Vite production build succeeded.
- Browser check: React → Vite proxy → Express → MongoDB showed API ok and database connected. With the backend stopped, the page showed HTTP 502, and it recovered after the backend started again.

Known open point: the cause of an earlier backend startup failure was not confirmed.

### Milestone 2 — Authentication
**Status:** implemented and independently verified (see `CODE0_LOG.md`, Activity 3).

Delivered:
- `User` model and strict registration and profile validation, including control-character rejection.
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `PATCH /api/users/me`.
- bcryptjs (cost 10), with the 72-byte password limit enforced at registration **and** login.
- HS256 JWT in an httpOnly, SameSite=Lax cookie (Secure in production), with a 24-hour expiry. The server refuses to start with a weak or missing `JWT_SECRET`.
- Request guard (JSON-only, origin allowlist) and in-memory rate limiting for login and registration.
- An isolated `MongoMemoryReplSet` test database for integration tests.

Verification:
- `npm --prefix server test`: **198 passed, 0 failed, 0 skipped** (run independently).
- Manual checks against the real database: registration, `GET /api/auth/me`, and logout followed by `UNAUTHENTICATED`. Login and profile updates are covered by automated tests only.

Known limitations: no server-side JWT revocation; rate-limit counts are per process.

### Milestone 3 + 4A — Locations, ride model, ride creation and discovery
**Status:** implemented and committed (`19aa532`).
- Predefined and normalized custom locations with explicit aliases; `GET /api/locations`.
- `Ride` model with derived organizer, occupancy and status.
- Transactional `POST /api/rides` (`scheduleVersion` coordination, overlap check).
- `GET /api/rides` search and 7-day browse, and `GET /api/rides/:id` with backend-enforced public/private views and fare shares.
- Automated run at implementation time: **321 passed, 0 failed**.

## Current

### Milestone 4B + 5 — Ride membership, privacy, fare and My Rides
**Status:** implemented and tested by Code-Zero. **Not yet independently verified** by the developer.

Delivered:
- **`POST /api/rides/:id/join`:** direct join in one MongoDB transaction.
  - The request must include `{ "acknowledgeCoordinationOnly": true }`: joining is a coordination commitment, not a taxi reservation.
  - The user's `scheduleVersion` is bumped first, so concurrent create/join requests by the same student are handled one at a time.
  - Diagnostics: not found, cancelled, departed, already a member, full, schedule overlap (including departed-but-not-arrived rides).
  - The time is refreshed before ONE conditional update whose filter repeats every guard: active, departure > `$$NOW`, not already a member, seat available.
  - A failed join changes nothing.
- **`POST /api/rides/:id/leave`:** withdrawal as ONE atomic single-document update pipeline (no transaction needed; only the ride changes).
  - `$$NOW` is used in both the filter (rejects withdrawal at or after departure) and the pipeline (late flag, timestamps), so there is no read-to-write gap.
  - Late = 60 minutes or less before departure.
  - The organizer passes to the earliest remaining member.
  - When the last member leaves, the ride is cancelled with an empty member list and cancellation details, in the same write.
  - The reason is required (1–300 characters) and stored via `$literal`.
- **Privacy fix:** `GET /api/rides/:id` (and create, join and My Rides) now decide access and serialize from the same ride document. Previously the code checked once and then re-read the ride.
  - Requests made after a withdrawal is saved get the public view only.
  - This does not take back information already returned, or a response already on its way.
- **Fare** shares follow membership changes automatically. Cancelled or empty rides return `null` per-person values.
- **`GET /api/me/rides?view=upcoming|past`:** current memberships only. Upcoming is soonest first; past is departure ≤ now, most recent first. Never marked "completed".
- **`docs/API.md`:** request and response formats for frontend integration.

Verification (run by Code-Zero, not yet by the developer):
- `npm --prefix server test`: **385 passed, 0 failed, 0 skipped** (71 suites). That is the previous 321 plus 64 new tests in:
  - `tests/rides/ride.membership.unit.test.js`: late-withdrawal boundaries 61 / 60 / 59 / 1 / 0 / −1 minutes; join, reason and query validation.
  - `tests/rides/rides.join.integration.test.js`
  - `tests/rides/rides.leave.integration.test.js`: includes the privacy regression test.
  - `tests/rides/rides.concurrency.integration.test.js`: final-seat race, same-user overlapping joins, create vs join, duplicate joins, concurrent withdrawals, join vs final-member withdrawal, join vs organizer withdrawal. Each race is repeated, and the final database invariants are asserted.
  - `tests/rides/myrides.integration.test.js`
- The privacy regression test was confirmed to **fail** against the old check-then-re-read code (temporarily restored), then pass with the fix.

Known limitations:
- Concurrency tests are probabilistic: they prove the invariants for the interleavings that occurred, not every possible one.
- The exact 60-minute and departure boundaries in the database (`$$NOW`) are covered by unit tests of the same rule and by 61 / 59 / 1-minute integration tests, not by an exact-millisecond integration test.
- Former-member ride history is not implemented (deferred).

## Pending
- **Milestone 6 — Frontend ride flows:** auth pages, ride search and creation, ride details, my rides, IST display, responsive layout.
- **Milestone 7 — Submission readiness:** end-to-end checks, documentation and final review.
