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

## Current

### Milestone 1 — Application foundation
- Project docs: `SPEC.md`, `PROGRESS.md`, `CODE0_LOG.md`.
- Backend split into app creation, database connection and server startup.
- Consistent JSON errors (`{ error: { code, message, details? } }`) and a 404 handler.
- npm scripts: `start`, `dev`, `test`, `verify:transaction`.
- `server/.env.example` with placeholders.
- React + Vite client in `client/`, with a dev proxy to port 5000 and a backend health page.
- Foundation tests that never connect to the live database.

## Pending
- **Milestone 2 — Authentication:** user model, registration and login, password hashing, JWT in httpOnly cookies, auth middleware.
- **Milestone 3 — Locations and ride model:** predefined and normalized custom locations, ride schema and validation, the IIIT Kottayam endpoint rule, UTC/IST handling.
- **Milestone 4 — Ride operations:** create, search/match, join, withdraw (including late withdrawal), organizer promotion, cancellation, transactions with `scheduleVersion`, and concurrency tests against an isolated replica-set test database.
- **Milestone 5 — Frontend ride flows:** auth pages, ride search and creation, ride details, my upcoming and past rides.
- **Milestone 6 — Hardening and submission:** fare shares, member-only details, activity history, final testing and documentation.
