# Code0 Activity Log

Five selected activities from the development of CampusLoop, with the AI contribution, my decisions and independently verified outcomes. This is a summary of actual work, not a claim that I wrote all generated code myself. Code0 generated much of the implementation and its tests; ChatGPT assisted with planning, reviewing designs, diagnostics and manual fixes. I approved decisions, configured infrastructure and ran the application and tests independently.

## 1. Repository setup: malformed `.gitignore`

**Task:** Check the initial repository's ignore rules before configuring secrets or installing dependencies.

**Code0 contribution:** Code0 found that `.gitignore` contained literal Windows shell commands rather than ignore patterns (initial commit `efab1a6`). As a result, `.env` and `node_modules/` were not protected by the intended rules.

**My verification and action:** I inspected the file and used `git check-ignore` to confirm that the rules were not working. I manually replaced the shell block with actual ignore patterns for `node_modules/`, `.env`, `.env.*`, `dist/`, `coverage/` and logs, preserving the `.env.example` exception. I verified the corrected rules and committed the fix as `13adbdc`.

**Outcome:** Local environment credentials and installed dependencies are excluded by the corrected rules. Later, before setting up SMTP, I independently confirmed `git check-ignore -v server/.env` matched the ignore rule and `git ls-files server/.env` returned nothing.

**Lesson:** An ignore file's existence does not prove its rules work; verify it before adding sensitive configuration. Ignore rules do not remove secrets already committed in history.

## 2. Application foundation and API error handling

**Task:** Establish the modular MERN foundation, dev proxy, database connection and repeatable tests.

**Code0 contribution:** Code0 proposed and implemented the Express app/config/server separation, health endpoint, error middleware, `.env.example`, React/Vite client, proxy and eight foundation tests. The implementation appears in the milestone commits, including `15db03b`.

**My decisions and actions (with ChatGPT assistance):** I required test discovery to be restricted to `tests/**/*.test.js` so the separate live Atlas transaction script would not accidentally run as part of the suite. I required a consistent `{ error: { code, message, details? } }` API error contract and no exposed artificial testing routes. I added two tests by hand: oversized JSON should return 413, and artificial error routes must not exist in the real app. I improved the database startup diagnostics and added a bounded connection timeout.

**Independent verification:** I ran all ten foundation tests and the Vite build successfully. I confirmed the MongoDB connection and manually exercised commit and rollback in a live transaction check, separate from automated tests. The browser health page showed the connection through React, Vite, Express and MongoDB. I observed HTTP 502 when the backend was unavailable and recovery when it was restarted.

**Outcome:** A functioning application foundation, predictable errors and isolated test discovery. Foundation verification and documentation were committed as `200c9f9`.

**Lesson:** Separate application construction from server startup, and distinguish live infrastructure checks from reproducible automated tests.

## 3. Authentication: from password login to verified institutional registration

**Task:** Build authentication and improve account ownership verification without institutional approval or integration.

**Code0 contribution:** In M2, Code0 implemented the user model, registration validation, password hashing, JWT cookie sessions, protected APIs, profile update, request protections and authentication tests. It identified unsafe invisible/control characters in names and contact fields and a prototype-key validation issue. During A2/A3, it inspected the existing architecture, proposed and implemented the three-step institutional email registration workflow, the email challenge service, single-use proof consumption, verified-account enforcement and the isolated local demo.

**My decisions (with ChatGPT assistance):**

- Require bcrypt's 72-byte password limit at login as well as registration; avoid leaking own-account fields into ride-member responses.
- Remove unverified registration completely. Use a fresh database, retain the old development data separately and reject unverified accounts and old sessions without transferring legacy account ownership.
- Require atomic per-email limits, challenge-version binding for late SMTP failures, retention of rate-limit counters, loopback-only demo, no proof in URLs/logs/storage, and bounded SMTP timeouts. Keep password reset/change and session revocation out of the final submission.
- Set up the SMTP sender myself, protect credentials in the ignored environment file, confirm SMTP authentication and receive a real test email in my institutional inbox. Generate a separate OTP secret and configure the new database privately.

**Code0 implementation and review:** Six-digit random codes are stored as HMACs, expire after five minutes and have a 60-second resend cooldown and attempt limits. Single-use proofs are valid for ten minutes and bound to email and purpose; consuming the proof and creating the verified account happen in one transaction. Code0 fixed an unsupported `$expr` in an upsert filter and a lazy Supertest request in a concurrency test. Its review also found and addressed missing startup challenge indexes, potential SMTP TLS downgrade, a local demo Host validation gap, reliance on device-clock time and the hourly-send-limit UI dead end. The reviewer mode uses fictional accounts, separate per-run secrets and an isolated temporary replica set. Relevant commits include `51ae12b`, `1df7838`, `0c85563`, `8de3543`, `26b2287`, `08b80f3`, `5e7e395` and `fe0f968`.

**Independent verification and BUG-005:**

- I ran M2 tests independently (198 passed) and verified the initial register, current-account and logout API flow manually. For A2/A3 I independently ran 496 backend tests and 99 frontend tests with no failures or skips, plus a successful build.
- Real browser testing showed personal-email login and registration were rejected. A real institutional OTP was accepted, but the final account creation failed with a misleading expiry/used-proof error. The countdowns were also missing or immediately appeared expired.
- I shared the relevant source files with ChatGPT, which identified a likely mismatch between the registration handlers and the submission guard's wrapped return value. I manually corrected both `sendCode()` and `handleCodeSubmit()` in `client/src/pages/RegisterPage.jsx` to read `guarded.value` rather than the wrapper. The backend security rules and shared guard were unchanged.
- After the fix, I successfully registered using my institutional email, created a ride, saw it in My Rides, confirmed session persistence after refresh, and logged out and signed in again. I re-ran all 595 existing tests and the production build successfully. The dedicated countdown display was not separately reconfirmed, and no new component-level regression test was added for this bug.
- I also ran the local demo and manually signed in using fictional accounts, created and discovered a ride, joined it and checked the private view and My Rides. No real student data is needed for the demo.

**Outcome:** Verified registration and login work in the real institutional environment, and the reviewer demo works locally. Code0's automated backend and helper tests alone had not caught the real registration failure; my manual check and subsequent correction were necessary.

**Limitations:** Email ownership is not proof of current enrollment. Password recovery/change and server-side JWT revocation remain unimplemented. Per-IP limits reset on restart; reverse-proxy deployment needs explicit configuration. The security review is not a claim of a complete independent security audit.

## 4. Ride membership, concurrency and privacy

**Task:** Implement safe ride joining, withdrawal, organizer succession and privacy when users act concurrently.

**Code0 contribution:** Code0 planned and implemented the transactional membership service, atomic withdrawal pipeline, serializers and integration tests. The ride creation and joining transactions first increment the student's `scheduleVersion`, serializing competing schedule additions. A conditional ride update checks capacity, current membership, status and a refreshed departure-time check before appending the new member. Withdrawal is a single-document update, uses database `$$NOW` for timing and `$literal` for user-supplied reasons, and derives organizer succession and final-member cancellation from the same change. Relevant commits include `19aa532` and `7c7fec8`.

**My decisions:** I required concurrent integration tests against a replica set rather than mocks alone, consistent timing, atomic organizer succession and cancellation, mandatory withdrawal reasons, and private-data access based on the same ride state as the returned response. I accepted the explicit coordination acknowledgement requirement.

**Privacy bug and fix:** Code0 found a check-then-reread pattern in `getRideForViewer`: a withdrawal between authorization and a second database read could cause the returned data to represent a different membership state. It changed serialization to use the same document for both decisions and added a regression test forcing the interleaving. Code0 reported confirming the test failed against the temporarily restored old code; I independently ran the corrected suite, not the old-code failure experiment.

**Independent verification:** I ran 385 backend tests with no failures or skips at this milestone. Tests include last-seat races, overlapping commitments, duplicate joins, simultaneous withdrawals and join-versus-withdrawal scenarios. In two browser sessions I created and searched for rides, joined, observed fare and occupancy changes, rejected an overlapping commitment, withdrew and verified private access disappeared, saw organizer succession, cancelled the ride through final-member withdrawal and checked full-ride discovery behavior. I later repeated create/search/join and member privacy checks in the isolated demo after the authentication upgrade.

**Outcome:** Capacity and membership invariants held in the executed concurrency tests; the major membership workflows worked in browser tests. Concurrency tests are supporting evidence for the transaction design, not proof of all possible interleavings. Former-member history remains deferred, and already delivered private information cannot be recalled.

## 5. Debugging the Explore search crash (BUG-003)

**Task:** Diagnose a blank-screen failure in the real frontend and fix it without hiding the underlying state mismatch.

**How I found it:** In browser testing, I offered a ride as one student and searched for it as another. Clicking Search produced a blank screen; the browser console showed `TypeError: Cannot read properties of undefined (reading 'windowStart') at Results (ExplorePage.jsx:107)`. I also noticed an entirely past search window could be submitted and a redundant Menu button appeared on desktop.

**Code0 contribution:** Code0 compared the API contract and frontend state and found that the URL had already switched to search mode, while an effect had not yet reset the earlier browse response. The search renderer attempted to read `criteria.windowStart`, which browse results do not contain. It introduced request-keyed results and response-shape validation in `client/src/lib/explore.js`, made the page render only matching responses, rejected fully past search windows and fixed the desktop navigation CSS. It added 14 Explore regression/helper tests and three search-validation tests. Relevant commits: `b6a55df`, `6535ddd`, `f4a01c5`.

**My verification:** I repeated the original two-account search workflow and confirmed the matching ride was displayed rather than a blank screen. Clearing the search also worked; an entirely past date produced an error, and refresh preserved the expected application state. The desktop menu was hidden and the mobile menu was visible in subsequent checks. At that checkpoint I independently ran 385 backend tests, 79 frontend tests and a successful production build. All of those suites continued passing during the later authentication upgrade.

**Outcome:** The reported search crash was fixed, and the two additional usability defects were corrected. The regression tests exercise the extracted decision logic, not an automated full browser. The final application has 595 independently passing automated tests; real browser checks were necessary to verify the integration.

**Lesson:** URL-derived state and fetched data can temporarily disagree. Bind results to the request that produced them, validate the response shape and use real browser workflows to check component integration.
