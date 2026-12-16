# Code0 Activity Log

A record of real Code0 contributions to CampusLoop and how each was verified.

## 1. Malformed `.gitignore` patterns

**What Code0 found:** The `.gitignore` committed in `efab1a6` did not contain ignore patterns. It contained a pasted Windows shell block, so every line was a literal, useless pattern:

```
(
echo node_modules/
echo .env
...
)> .gitignore
```

As a result `node_modules/` and `.env` (credentials) were **not** protected from being committed.

**Independent verification:** I confirmed the problem myself with `git check-ignore` before changing anything, rather than taking the finding on trust.

**Fix:** I corrected `.gitignore` manually so that it contains the real patterns (`node_modules/`, `.env`, `.env.*`, `!.env.example`, `dist/`, `coverage/`, `*.log`). Committed as `13adbdc` ("fix: correct gitignore patterns to protect secrets and dependencies").

**Lesson:** Commands that write files from a terminal can silently produce the wrong content. Check that ignore rules actually apply (`git check-ignore -v <path>`) before trusting them with secrets.

## 2. Application foundation (Milestone 1)

**Who wrote what:** Code0 generated most of the Milestone 1 code and docs. I did not write that code myself. My part was planning review, source review, the extra tests, the startup diagnostics and runtime verification, described below. ChatGPT also helped me review the implementation and suggested the two additional tests.

**Plan and review:** Code0 inspected the repository and proposed a plan: docs, splitting the backend into app/config/server, JSON error handling, npm scripts, `.env.example`, a Vite React client with a dev proxy, and foundation tests. I reviewed the plan and required two corrections before approving it:
1. **Test discovery:** plain `node --test` discovery matches `test-*.js`, so it could have run `server/test-transaction.js` against the live Atlas database. The test script was restricted to `tests/**/*.test.js`, and `verify:transaction` stayed a separate manual command.
2. **Error contract:** errors must follow the agreed `{ error: { code, message, details? } }` format. `HttpError` carries a machine-readable code alongside the HTTP status, unexpected errors must not expose sensitive information, and artificial error-testing routes must not exist in the production app.

Code0 revised the plan and, after I approved it, implemented it:
- `server/src/` (app, config, HttpError, notFound and errorHandler middleware, health route), with `index.js` delegating to `src/server.js`.
- `server/.env.example` with placeholders only.
- `server/tests/app.test.js` with 8 tests. Error-handler cases run on a throwaway app inside the test file.
- The `client/` React + Vite app, with the `/api` proxy to port 5000 and a health status component.

Code0 reported 8/8 tests passing and a successful Vite build.

**Independent review and verification:**
- I reviewed all nine backend source files and the functional React source files.
- I ran the original 8 tests myself, and all passed.
- With ChatGPT's assistance I identified two missing tests: oversized JSON payloads (413 `PAYLOAD_TOO_LARGE`) and a check that artificial error routes are not exposed by the real app. I added both to `server/tests/app.test.js` by hand.
- I ran the full suite myself: **10 passed, 0 failed, 0 skipped**.
- The Vite production build succeeded.
- In the browser I verified React → Vite proxy → Express → MongoDB connectivity. With the backend stopped, the frontend showed HTTP 502, and it recovered once the backend started.
- I improved MongoDB startup diagnostics by hand in `server/src/config/db.js`: a "Connecting to MongoDB Atlas..." message and `serverSelectionTimeoutMS: 10000`.

**Remaining limitations:**
- The exact cause of an earlier backend startup failure is not confirmed.
- There are no client-side automated tests yet.
- There is no isolated replica-set test database yet; it is planned for the ride-operation milestones.
- Milestone 1 is not yet committed or pushed.

## 3. Authentication and security (Milestone 2)

**Who wrote what:** Code0 planned and generated the Milestone 2 code and tests. I did not write that code myself. My part was reviewing and correcting the plans, running the tests independently and checking the running application by hand. ChatGPT assisted me in reviewing the plan.

**What Code0 implemented:**
- **M2.1:** the Mongoose `User` model (display name, unique lowercase email, `passwordHash` with `select: false`, optional contact, `scheduleVersion`, timestamps) and pure registration validation with a field allowlist. When a user is converted to JSON or a plain object, the password hash and internal fields are removed. While running its own tests, Code0 found and fixed a `__proto__` key bug in the validator.
- **M2.2:** `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `PATCH /api/users/me` and `requireAuth` middleware. Passwords are hashed with bcryptjs (cost 10). Sessions are HS256 JWTs with a 24-hour expiry, stored in an httpOnly, SameSite=Lax cookie. State-changing requests must be JSON from an allowed origin. Login and registration are rate-limited, and the server refuses to start with a missing or weak `JWT_SECRET`.
- The user serializer was renamed `toOwnAccount` and documented as own-account only, so it will not be reused for other students' views.

**Gap discovered by Code0:** when reviewing the M2.1 validator before reusing it, Code0 found that display names and contact details accepted control characters and invisible text-direction characters (for example newlines, NUL and U+202E). It proposed rejecting them, and the fix was included in the approved plan with unit tests.

**Human review (with ChatGPT assistance):** reviewing the authentication plan, I required that the 72-byte UTF-8 password limit also be enforced at **login**, before bcrypt comparison. bcrypt only uses the first 72 bytes, so without this check a login with a registered 72-byte password plus extra characters would have been accepted. I also required:
- a regression test for this
- confirmation that the foundation tests still pass with the request guards
- documentation that logout does not revoke an issued JWT
- the own-account serializer to be kept separate from future ride-member views

**Tests:**
- **Regression test for passwords over 72 bytes:** it first shows that bcrypt alone would accept the longer password, then that the API rejects it with 401 and still accepts the exact password.
- **Real uniqueness tests** against an isolated `MongoMemoryReplSet` (a throwaway local MongoDB replica set that never touches Atlas):
  - The unique email index exists in the database.
  - A direct duplicate insert fails with error 11000.
  - Duplicate emails that differ only in case or spaces return 409.
  - Five simultaneous registrations with the same email produce exactly one success and one stored user.

**My independent verification:**
- I ran the full suite myself: **198 passed, 0 failed, 0 skipped**.
- I configured `JWT_SECRET` privately in `server/.env`.
- Against the real application database, I manually checked that registration succeeded and that `GET /api/auth/me` returned my account. After logout, `GET /api/auth/me` returned `UNAUTHENTICATED`.
- Login and profile updates were verified by the automated tests only, not by hand.

**Known limitations:**
- No server-side JWT revocation: logout clears the browser cookie, but a copied token stays valid until it expires (24 hours). A test documents this.
- Rate-limit counts are kept in memory per process and reset on restart. Behind a production reverse proxy, `trust proxy` must be configured.
- No password reset, social login or account deletion (out of scope for P0).

## 4. Ride membership, concurrency and privacy (Milestone 4B + 5)

**Who wrote what:** Code0 planned and generated the Milestone 4B + 5 code, tests and `docs/API.md`. I did not write that code myself. My part was reviewing the plan, requiring corrections before approval, and running the full test suite independently. ChatGPT assisted me in reviewing the plan.

**Transactional join (`POST /api/rides/:id/join`):**
- The join runs inside one MongoDB transaction.
- The first write bumps the student's `scheduleVersion`. That forces a student's concurrent create and join requests to run one at a time, so two overlapping commitments cannot both pass the overlap check.
- After the diagnostic checks (not found, cancelled, departed, already a member, full, schedule overlap), the time is refreshed and ONE conditional `findOneAndUpdate` adds the member.
  - Its filter repeats every guard: the ride is active, departure is later than `$$NOW`, the student is not already a member, and a seat is free.
  - If anything changed between the checks and the write, the update matches nothing. The transaction then aborts and nothing is saved.
- **Code0's own addition (disclosed):** the join body must be exactly `{ "acknowledgeCoordinationOnly": true }`. This records that joining is a coordination commitment between students, not a taxi booking.

**Atomic withdrawal (`POST /api/rides/:id/leave`):**
- Withdrawal changes only the ride document, so it is ONE single-document update pipeline instead of a transaction.
- **Timing:** `$$NOW` (the database server's clock) is used both in the filter, which rejects withdrawal at or after departure, and inside the pipeline, which sets the late flag (60 minutes or less before departure) and the timestamps. There is no gap between reading the time and writing.
- **Reason:** stored with `$literal`, so text that looks like a database expression is saved as plain text. A test covers this.
- **Membership changes, in the same write:**
  - When the organizer leaves, the earliest remaining member becomes organizer.
  - When the last member leaves, the ride is cancelled with an empty member list and cancellation details.

**Concurrency safeguards and tests:**
- **Scenarios:** many students competing for the final seat, one student joining two overlapping rides at once, create vs join, duplicate joins, simultaneous withdrawals, join vs final-member withdrawal, and join vs organizer withdrawal.
- **Approach:** the tests run each race several times against the isolated `MongoMemoryReplSet`.
- **Invariants asserted on the final database state:**
  - never more members than seats
  - never a duplicate member
  - never an active ride without members, or a cancelled ride with members
  - the organizer is always the earliest remaining member

**Privacy race found by Code0:**
- **The bug:** while reviewing ride details, Code0 found that `getRideForViewer` checked membership on one read of the ride and then built the response from a second read. A withdrawal saved between the two reads could produce a response built from a different ride state than the one that was authorized.
- **The fix:** `presentRide()` now decides access and builds the response from the same ride document, in ride details, create, join and My Rides.
- **Regression test:** it forces a withdrawal between the read and the response. It was confirmed to **fail** against the old check-then-re-read code (temporarily restored), and to pass with the fix.
- **Limit of the fix:** it does not take back information already sent to a former member, or a response already on its way.

**Human review (with ChatGPT assistance):** before approval I required:
- `$$NOW` for withdrawal timing, and a refreshed time for the join's final write
- authorization and serialization from the same ride state
- the privacy regression test
- documentation of the join body, including the acknowledgement

**My independent verification:**
- I ran the full backend suite myself: **385 passed, 0 failed, 0 skipped (71 suites)**.
- I have **not** yet verified the complete ride workflow by hand (create, join, withdraw, My Rides) in the running application. That is planned after the Milestone 6 frontend.

**Known limitations:**
- **Probabilistic concurrency tests:** they prove the invariants for the interleavings that actually occurred during the runs, not for every possible ordering. The guarantees rest on the conditional writes and the transaction design; the tests give supporting evidence.
- **Exact boundaries:** the 60-minute and departure boundaries in the database (`$$NOW`) are covered by unit tests of the same rule and by 61 / 59 / 1-minute integration tests, not by an exact-millisecond integration test.
- **Former-member history:** history for students who left a ride is not implemented (deferred).

## 5. Debugging BUG-003: Explore search crash (DRAFT)

> **Status: draft. Not independently verified.** The fix is implemented and unit-tested, but I have not yet re-run the original browser workflow. This entry will be finalised after I do.

**How it was found:** during my own browser testing I created a ride as Student A:
- IIIT Kottayam → Kottayam Railway Station
- 19 Dec 2026, 10:00 IST, 60 minutes, 4 seats, fare ₹1000

As Student B, I searched for it. Clicking Search turned the whole application into a blank screen. The console showed `TypeError: Cannot read properties of undefined (reading 'windowStart') at Results (ExplorePage.jsx:107)`.

**What I asked Code0 to do:**
- Find the precise root cause instead of hiding the exception with optional chaining.
- Compare the backend response, the frontend state and `docs/API.md`.
- Fix the bug with minimal changes and add regression tests.
- Look into two smaller observations: past search dates were accepted, and a redundant Menu button showed on desktop.

**Root cause found by Code0:**
- The backend response matched `docs/API.md`: a search returns `{ mode: "search", criteria: { windowStart, windowEnd, … }, rides }`, and browse returns `{ mode: "browse", windowEnd, rides }`.
- The defect was a stale-render race in `ExplorePage`:
  1. Clicking Search updates the URL, so the next render already treats the page as a search.
  2. The stored results are reset to "loading" only by an effect that runs *after* that render. For one render, the page held a "ready" **browse** response.
  3. `Results` read `data.criteria.windowStart` from a browse response, which has no `criteria`.
- With no error boundary, React unmounted the whole app. The same mismatch could happen when clearing a search or using back/forward.
- Optional chaining would have avoided the crash but briefly shown a browse response as search results, so Code0 did not use it as the fix.

**Why the existing tests missed it:** the M6 frontend tests covered only the pure logic in `src/lib/`, not page state transitions. The decision about what to render was inside the component, where no test reached it.

**Fix:**
- **New pure module `client/src/lib/explore.js`:**
  - Every stored result carries the key of the request that produced it.
  - `exploreView()` treats a result from a different request as "loading".
  - It checks the response against the documented shape and turns an unexpected shape into an error with Retry, never a crash.
- **`ExplorePage.jsx`:** now renders only through `exploreView()`.
- **Past searches:** `validateSearch` rejects a search whose whole window (preferred time + flexibility) has already ended. Partly past windows are still allowed.
- **Menu button:** the desktop rule hiding it was overridden by the general `.btn` rule, which has the same specificity and comes later in the stylesheet. The rule now uses `.navbar .nav-toggle`.
- **No backend changes.**

**Regression tests (Code0):**
- **`explore.test.js`, 14 tests.** The key ones recreate the exact crashing state: a ready browse result while the current request is a search must give "loading", never "ready". The reverse case (clearing a search) and malformed responses (missing `criteria`, wrong `mode`, missing `rides`, `null`) are covered too.
- **`validation.test.js`, 3 new tests:**
  - A fully past window is rejected with its message.
  - A window ending exactly now is rejected; one ending a minute later is accepted.
  - A partly past window is accepted.
- **Limit:** these tests exercise the extracted decision logic, not the React component itself (there are no component or browser tests). The page wiring is checked by the build and by manual re-testing.

**Results (run by Code0):**
- `npm --prefix client test`: 79 passed, 0 failed.
- `npm --prefix client run build`: succeeded.
- `npm --prefix server test`: 385 passed, 0 failed.

**Still to do:** I will re-run the original workflow in the browser (Student A offers the ride, Student B searches) before this defect is marked independently verified.

**Lesson:** state derived from the URL and state loaded by an effect can disagree for one render. Results should be tied to the request that produced them, and response shapes checked before rendering.

## 6. Institutional email verification (A2 + A3) (DRAFT)

> **Status: draft. Not independently verified.** Implemented and tested by Code0 with a fake mailer. I have not yet registered with a real institutional inbox or checked the pages and demo mode in a browser.

**Why:** registration was open to any email address, so nothing tied an account to an IIIT Kottayam student.

**How I worked with Code0:**
- I asked Code0 to inspect the existing auth architecture and plan before writing code.
- It asked me the migration questions it could not answer from the code. I decided:
  - remove unverified registration entirely
  - use a fresh database and keep the old one untouched
  - no legacy account claiming
  - reject unverified accounts everywhere, including existing sessions
  - demo accounts only in an isolated local mode
- Before implementation I added seven binding security clarifications to the plan:
  1. atomic hourly limits
  2. challenge-version binding against delayed SMTP failures
  3. purge times that cannot drop rate-limit counters
  4. a loopback-only demo
  5. no proofs in URLs, logs or browser storage
  6. SMTP timeouts
  7. atomic password changes for A4
- I stopped the run twice when the work branch started from the wrong commit, and reset it before continuing.

**What Code0 built:**
- **Three-step registration** (email → 6-digit code → details).
  - Codes are stored only as HMACs.
  - Single-use, email-bound registration proofs are consumed in the same transaction that creates the account.
  - The "request code" response is identical whether or not an account exists.
- **Login and `requireAuth`** reject any account that is not a verified institutional account.
- **A local demo mode** with fictional accounts, an in-memory database and per-run secrets. It is bound to 127.0.0.1 and refuses to run in production.

**Problems found during implementation (Code0):**
- MongoDB rejects `$expr` in an upsert filter. The atomic "send a code" update was rewritten with plain query operators.
- The test for a delayed SMTP failure initially proved nothing: supertest requests are lazy, so the slow request never started. The test was fixed to start it first.

**Tests (Code0):**
- 111 new server tests, covering:
  - expiry, cooldowns, attempt limits and hourly limits, including concurrent requests
  - replay, wrong email and wrong purpose
  - delayed SMTP failure
  - unverified sessions
  - demo-mode restrictions
- 20 new client tests, including a check that codes and proofs never appear in request URLs.
- **Security review:** Code0's security reviewer found no critical or high issues. Three were confirmed and fixed:
  - email-challenge indexes not built at startup
  - STARTTLS downgrade
  - DNS rebinding against the demo server
- **PR review:** Code0's PR reviewer found two real registration-page bugs, both fixed:
  - countdowns trusted the device clock, so a fast clock could block registration
  - the hourly send limit led to a code step with no usable code
- Results: `npm --prefix server test` 496 passed; `npm --prefix client test` 99 passed; client build succeeded.

**Still to do:**
- Register with a real `@iiitkottayam.ac.in` inbox against a fresh database.
- Try the demo mode on my machine.
- A4 (forgot and change password) starts only after that.
