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
**Status:** implemented and independently runtime-verified. Final Git commit and push still pending.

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

## Pending
All authentication and ride-sharing functionality is still to be built. Privacy, fare calculation and activity history are core P0 requirements, not optional extras.

- **Milestone 2 — Authentication:** user model, registration, login and logout, bcryptjs hashing, JWT in httpOnly cookies, auth middleware.
- **Milestone 3 — Locations and ride model:** predefined locations, normalized custom locations and aliases, ride schema and validation, the IIIT Kottayam endpoint rule, UTC/IST handling.
- **Milestone 4 — Ride operations:** create, search and match, browse, join, withdraw (including late withdrawal), organizer succession, automatic cancellation, transactions with `scheduleVersion`, and concurrency tests against an isolated replica-set test database.
- **Milestone 5 — Privacy, fare and history (core P0):** member-only contact details and pickup instructions with time-limited access, fare shares, activity history, upcoming and past rides.
- **Milestone 6 — Frontend ride flows:** auth pages, ride search and creation, ride details, my rides, IST display, responsive layout.
- **Milestone 7 — Submission readiness:** end-to-end checks, documentation and final review.
