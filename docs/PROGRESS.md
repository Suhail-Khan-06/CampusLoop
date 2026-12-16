# CampusLoop — Progress

Code0 mostly maintained this log during development, updating it as each milestone finished. In this log, "Code-Zero" is Code0 (the name used in its commit trailers) and "the developer" is me. Each milestone section below is kept as it was written at the time, except that its status lines now point to the final checkpoint where later work changed them. The final checkpoint records my own verification at the end of the project.

## Final checkpoint — 16 December 2026

**Status:** implementation complete for this submission. A4 (password recovery and password change) was **not** implemented.

Verified by the developer:

- **Automated tests:** `npm --prefix server test` **496 passed**, `npm --prefix client test` **99 passed**, 0 failed and 0 skipped. `npm --prefix client run build` succeeded. Run on Windows with Node.js 24.24.0, after the BUG-005 fix.
- **Browser verification of the ride workflow (Milestone 6),** with separate browser sessions for different students: creating and finding rides, joining, fare changes, rejection of overlapping rides, withdrawal, loss of private access after withdrawal, organizer succession and cancellation when the final member leaves.
- **BUG-003 re-test:** repeated the original workflow (one student offers a ride, another searches for it). The matching ride appeared instead of a blank screen. Also checked clearing the search, rejection of a fully past search window and the desktop navigation.
- **Real institutional registration:** configured SMTP and a fresh database, confirmed SMTP authentication and received a real test email. After the BUG-005 fix, registered with my own institutional inbox, created a ride, confirmed the session persisted and signed in again.
- **Reviewer demo:** signed in with the fictional demo accounts and repeated the basic create, search and join workflow. The README screenshots come from the demo.

**BUG-005: registration failed after a valid code**
- **Found by:** the developer, in the browser. All automated tests were passing.
- **Symptom:** after a valid OTP, the final step reported that the verification proof had expired or been used.
- **Root cause:** `createSubmitGuard()` in `client/src/lib/session.js` returns `{ skipped, value }`, but `RegisterPage.jsx` read the API fields directly from that wrapper. The proof was therefore `undefined`, and the backend correctly rejected the registration.
- **Fix:** diagnosed with ChatGPT and corrected manually in `sendCode()` and `handleCodeSubmit()` to use `guarded.value` (`e96f96b`). No backend changes.
- **Not done:** no dedicated component regression test, and the countdown display was not separately reconfirmed after the fix.

**Not implemented:** A4 (password recovery and password change, and the session versioning that would revoke earlier sessions), server-side JWT revocation, ride history for former members, ride editing and automated browser tests. See the README's known limitations.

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

### Milestone 4B + 5 — Ride membership, privacy, fare and My Rides
**Status:** implemented and committed (`7c7fec8`). The developer independently ran the full backend suite: **385 passed, 0 failed, 0 skipped (71 suites)**. At this point the complete ride workflow had not yet been verified in a browser. It was verified after Milestone 6 (see the final checkpoint).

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

Verification:
- `npm --prefix server test`: **385 passed, 0 failed, 0 skipped** (71 suites), first run by Code-Zero and then independently by the developer. That is the previous 321 plus 64 new tests in:
  - `tests/rides/ride.membership.unit.test.js`: late-withdrawal boundaries 61 / 60 / 59 / 1 / 0 / −1 minutes; join, reason and query validation.
  - `tests/rides/rides.join.integration.test.js`
  - `tests/rides/rides.leave.integration.test.js`: includes the privacy regression test.
  - `tests/rides/rides.concurrency.integration.test.js`: final-seat race, same-user overlapping joins, create vs join, duplicate joins, concurrent withdrawals, join vs final-member withdrawal, join vs organizer withdrawal. Each race is repeated, and the final database invariants are asserted.
  - `tests/rides/myrides.integration.test.js`
- Code-Zero reported that the privacy regression test **failed** against the old check-then-re-read code (temporarily restored) and passed with the fix. The developer did not reproduce the failing run independently; they ran the corrected suite, which passed.

Known limitations:
- Concurrency tests are probabilistic: they prove the invariants for the interleavings that occurred, not every possible one.
- The exact 60-minute and departure boundaries in the database (`$$NOW`) are covered by unit tests of the same rule and by 61 / 59 / 1-minute integration tests, not by an exact-millisecond integration test.
- Former-member ride history is not implemented (deferred).

### Milestone 6 — Functional React frontend
**Status:** implemented by Code-Zero (`1250f54`, `971bbee`, `62eb9c7`); automated tests and production build pass. No backend files were changed. When written, this milestone had not been verified in a browser. The developer later verified the ride workflow in the browser (see the final checkpoint).

Delivered (`client/src/`):
- **Foundation:**
  - `react-router` added for routing.
  - `lib/api.js` is the single API helper:
    - relative `/api` URLs with same-origin credentials, JSON bodies on mutations, 204 support
    - structured `ApiError` (status, code, message, field errors) and network-error handling
    - cancellation through `AbortController`
  - An expired session (`401 UNAUTHENTICATED` on a protected call) is handled separately from a failed login.
  - Nothing is stored in `localStorage` or `sessionStorage`: the session lives only in the httpOnly cookie.
- **Session safeguards (`lib/session.js`, `auth/AuthContext.jsx`):**
  - Login, logout, expiry and switching accounts all start a new "session epoch".
  - In-flight requests are aborted, and any late response from the old epoch is discarded.
  - Every page is remounted, so no private data from the previous session survives.
- **Auth:**
  - Registration, login and logout.
  - The session is restored with `GET /api/auth/me`; protected and guest-only routes.
  - Backend field errors are shown next to the fields.
  - A notice explains that institutional identity is not verified. (This applied to the original registration and was replaced by verified institutional registration in A2/A3.)
- **Explore rides:**
  - 7-day browse by default.
  - Search by origin, destination, IST date/time and flexibility (30/60/120/240 minutes, default 60). Predefined locations plus "Other" with a custom name.
  - Search state is kept in the URL; a clear-search action.
  - Join is offered only where the backend data allows it.
- **Offer a ride:**
  - Client validation mirroring the backend.
  - IST `datetime-local` is converted to ISO with `+05:30`.
  - Arrival preview, and warnings about contact details in public text.
  - The backend's warnings are shown on the new ride's page.
- **Ride details:**
  - **Private block:**
    - Shown only when `privateAccess` is true, the ride id matches and `accessUntil` has not passed.
    - Hidden by a timer at `accessUntil`, and discarded immediately on withdrawal.
  - **Refresh:** the ride is re-fetched when the window regains focus or visibility (2 s cooldown, no polling).
  - **Join** requires the exact coordination acknowledgement.
  - **Withdraw:**
    - Requires a reason of 1–300 characters.
    - Warns about late withdrawal, organizer handover and final-member cancellation.
  - **Error handling:**
    - Handles `RIDE_FULL`, `RIDE_UNAVAILABLE`, `RIDE_DEPARTED`, `RIDE_CANCELLED`, `SCHEDULE_CONFLICT` and similar errors.
    - Refreshes the ride after a conflict.
  - **Labels:** departed rides are labelled "Departed", never "completed".
- **My Rides:**
  - Upcoming and Past tabs, with organizer and participant labels.
  - Explains that rides the student withdrew from, and cancelled rides, are not part of P0 history.
  - Cards contain public fields only.
- **Profile:** read-only email; edit display name and contact, or remove the contact. The header updates immediately.
- **Forms:**
  - Inputs are kept after recoverable errors.
  - A submit guard prevents duplicate mutations.
- **Times:** all times are shown in IST, independent of the device timezone.
- **Design:** light neutral background, deep teal primary colour, CSS design tokens, responsive navigation. Loading, empty, error and success states throughout; no fake data.

Verification (run by Code-Zero):
- `npm --prefix client test`: **62 passed, 0 failed** (16 suites). Covered:
  - IST conversion and formatting
  - API errors, 204 responses, network failures, aborts and stale-epoch responses
  - session expiry and the submit guard
  - form validation (registration, profile, search, offer a ride, withdrawal reason)
  - join eligibility
  - private-data gating and expiry
- `npm --prefix client run build`: Vite production build succeeded.
- `npm --prefix server test`: **385 passed, 0 failed, 0 skipped** (71 suites). The backend is unchanged.

Known limitations:
- No browser verification had been done when this section was written (done later; see the final checkpoint).
- React components are not covered by automated tests. Only the pure logic in `src/lib/` is tested, with Node's built-in runner.
- `useLocations` caches the location list for the lifetime of the page.

### Defects found in manual testing

**BUG-003: searching on Explore blanked the whole app**
- **Status:** fixed by Code-Zero and re-tested by the developer in the browser (see the final checkpoint).
- **Found by:** the developer, during browser testing with two student accounts.
  - **Symptom:** `TypeError: Cannot read properties of undefined (reading 'windowStart')` in `Results` (`ExplorePage.jsx:107`).
- **Root cause:** frontend state timing. The backend and `docs/API.md` were correct.
  - The page decided "search or browse" from the URL immediately, but the stored results were only reset by an effect after the render.
  - For one render after clicking Search, the previous browse response (no `criteria`) was read as a search response, and React unmounted the whole app.
- **Fix:**
  - Each stored result now carries the key of the request that produced it, and is shown only if that key matches the current request (`client/src/lib/explore.js`).
  - Responses are checked against the documented shapes; an unexpected shape becomes an error with Retry instead of a crash.
- **Also fixed:**
  - Searches whose whole flexibility window is already past are rejected with a clear message.
  - On desktop, the Menu button was visible next to the full navigation, because of a CSS specificity and ordering mistake. It is now hidden.
- **Tests:**
  - `client/src/lib/explore.test.js`: 14 tests, including 5 BUG-003 regression tests.
  - `client/src/lib/validation.test.js`: 3 new tests on the search time window.
- **Results:**
  - `npm --prefix client test`: 79 passed, 0 failed.
  - Client build: succeeded.
  - `npm --prefix server test`: 385 passed, 0 failed.
  - No backend changes.

### Institutional authentication upgrade — A2 (backend) and A3 (frontend)

- **Status:** implemented by Code-Zero on branch `code0/c-users-vetha-code0-plans-campusloop-institutional-auth`. The developer verified it afterwards with a real institutional inbox and the reviewer demo, and found and fixed BUG-005 (see the final checkpoint). A4 (forgot/change password) was not implemented.
- **Decisions (developer):** the old unverified registration is removed. The verified app uses a fresh database, and old data is preserved separately with no automatic migration or deletion. Unverified accounts are rejected everywhere, including existing sessions. Demo accounts exist only in an isolated, explicitly enabled local mode.
- **Backend:**
  - New endpoints: `GET /api/auth/options`, `POST /api/auth/register/request-code`, `POST /api/auth/register/verify-code`. `POST /api/auth/register` now requires a registration proof.
  - `EmailChallenge` model and service.
    - Codes come from `crypto.randomInt` and are stored as HMACs with a separate `OTP_SECRET`.
    - Hourly limits are reserved atomically, and every update is bound to the challenge id.
    - The verified state is re-checked when the proof is issued.
    - Purge times never fall before a rate-limit window ends.
  - The mailer has connection, greeting and socket timeouts plus an overall 20 s send cap.
  - SMTP settings are validated at startup; error messages name variables, never values.
  - `requireAuth` and login reject unverified and non-institutional accounts.
- **Frontend:**
  - The registration page has three steps (email → code → details). It shows resend and expiry countdowns, prevents duplicate submits, and recovers from delivery failures and expired or used proofs.
  - The proof is held only in memory (React state).
  - Demo sign-in panel, shown only when the server reports demo mode.
- **Demo mode:**
  - Run `npm --prefix server run demo` and `npm --prefix client run demo`.
  - Both bind to 127.0.0.1. It uses an in-memory MongoDB, per-run secrets, three fictional accounts and no email.
  - It refuses to start with `NODE_ENV=production`.
- **Tests:** a fake mailer and a fake clock; no real email is sent.
  - `npm --prefix server test`: **496 passed, 0 failed** (96 suites; was 385).
  - `npm --prefix client test`: **99 passed, 0 failed** (was 79).
  - Client build succeeded.
  - Ride fixtures now register through the verified flow. Ride assertions are unchanged, except that the "no emails leak" checks look for the new institutional addresses.
- **Security review (Code-Zero's security reviewer agent):** no critical or high findings. Three medium/low findings were confirmed and fixed, with regression tests:
  1. The production server now builds the email-challenge indexes before accepting traffic. Cooldowns and limits depend on the unique index, and purging on the TTL index.
  2. SMTP without implicit TLS now requires STARTTLS (`requireTLS`), so a network attacker cannot downgrade to cleartext.
  3. In demo mode, requests whose `Host` is not localhost or 127.0.0.1 are refused, which blocks DNS rebinding.
  Accepted as they are: "account exists" notices are capped by the same limits; rate limiters key on the connection IP (see limitations).
- **PR review (Code-Zero's PR reviewer agent):** no blocking issues. Fixed:
  - Countdowns now use durations measured on the server (`expiresInSeconds`, `resendAvailableInSeconds`, `proofExpiresInSeconds`), so a wrong device clock cannot block registration. The server alone decides that a proof has expired.
  - Hitting the hourly send limit keeps the user on the email step with the retry time, instead of sending them to a code step with no usable code.
  - An email error on a later step returns to the email field.
  - The demo passes the real `NODE_ENV` to `createApp`, and a test name was corrected.
  - The README now has setup and demo instructions.
  Accepted: the concurrent-registration test now races one shared proof (one 201, the rest 400), since only one live proof exists per email; the 409 path is tested without concurrency.
- **Developer actions before running against Atlas:**
  1. Add `OTP_SECRET` to `server/.env`. It must differ from `JWT_SECRET`.
  2. Point `MONGODB_URI` at a new database name.
  3. Check the SMTP variables.
- **Known limitations:**
  - Real email delivery and browser behaviour were **not** verified by Code-Zero. The developer verified them later (see the final checkpoint).
  - Per-IP limits are in memory, so they are per process and reset on restart. They key on the connection IP with `trust proxy` off. Behind a reverse proxy, every client would share one budget until `trust proxy` is set to the exact hop count (this was the case before this change too).
  - A successful verification also uses one unit of the hourly verification budget, because the budget is reserved before the code is checked.
  - Demo mode needs the server's devDependencies and downloads a MongoDB binary on first run.
  - The registration page has no automated UI tests; only its helpers in `src/lib/` are tested.
  - If a registration response is lost after the server created the account, the retry says to verify again even though the account exists. Signing in works.
  - Demo mode trusts the Vite proxy (which adds no forwarding headers). Do not expose the dev server with `--host` while the demo runs.
  - Logout still does not revoke issued tokens; session versioning was planned for A4, which was not implemented.

## Pending

Nothing for this submission. The earlier pending items (A2/A3 verification, the BUG-003 re-test, browser verification of Milestone 6, and the submission documentation) are done; see the final checkpoint. A4 was not started.
