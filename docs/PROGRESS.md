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

## Current

### Milestone 3 + 4A — Locations, ride model, ride creation and discovery
- Predefined and normalized custom locations with explicit aliases; `GET /api/locations`.
- `Ride` model with derived organizer, occupancy and status.
- Transactional `POST /api/rides` (`scheduleVersion` coordination, overlap check).
- `GET /api/rides` search and 7-day browse, and `GET /api/rides/:id` with backend-enforced public/private views and fare shares.

## Pending
Privacy, fare calculation and activity history are core P0 requirements, not optional extras.

- **Milestone 4B — Ride membership:** join, withdraw (including late withdrawal), organizer succession, automatic cancellation, with concurrency tests against the isolated replica-set test database.
- **Milestone 5 — Privacy, fare and history (core P0):** complete activity history for membership changes, former-member access rules, and upcoming and past ride views. Member-only details, the 24-hour private window and fare shares are introduced in M4A.
- **Milestone 6 — Frontend ride flows:** auth pages, ride search and creation, ride details, my rides, IST display, responsive layout.
- **Milestone 7 — Submission readiness:** end-to-end checks, documentation and final review.
