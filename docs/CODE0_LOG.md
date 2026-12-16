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
