# How I used Code0 while building CampusLoop

Code0 generated much of the application code and automated tests. I used it to plan milestones, implement approved changes, investigate bugs and review the code. I also used ChatGPT to help evaluate plans, understand technical decisions and diagnose issues. My contribution was defining the requirements, reviewing proposed changes, configuring infrastructure, independently testing the application and making selected manual corrections.

The five activities below are examples from the actual development process.

## 1. Fixing the repository configuration

**Problem:** Code0 found that my initial `.gitignore` contained Windows shell commands instead of ignore patterns. This meant that `.env` and `node_modules/` were not being excluded as intended.

**What I did:** I checked the finding with `git check-ignore`, corrected the file manually and ran the check again. I kept `.env.example` trackable while excluding actual environment files, dependencies, build output and logs.

**Result:** The ignore rules worked. Before publication I also confirmed that `server/.env` was ignored, not tracked and had no recorded commit history at that path. I also searched the committed files for my current credentials and found none, although that check doesn't guarantee nothing sensitive was ever committed.

**What I learned:** Having a `.gitignore` is not enough; its rules need to be tested before adding sensitive configuration.

Related commit: `13adbdc`.

## 2. Setting up the MERN application

**Task:** Build the foundation of the application, including the Express server, React client, database connection, error handling and automated test setup.

**How I used Code0:** It inspected the initial repository, proposed a milestone plan and implemented the app/config/server separation, health endpoint, Vite proxy, error middleware and eight foundation tests.

Before approving the plan, I made two changes with ChatGPT's assistance:

- Restrict test discovery to `tests/**/*.test.js`. Otherwise, the standalone transaction verification script could accidentally run against the live Atlas database.
- Use a consistent `{ error: { code, message, details? } }` error response, hide internal server errors and keep artificial testing routes out of the real application.

**What I verified:** I reviewed the foundation files, added two tests manually (oversized JSON and absence of artificial error routes), and ran all ten tests and the frontend build. I also checked the health endpoint in the browser, observed a 502 when the backend stopped and confirmed recovery when it restarted. Separately, I verified MongoDB transaction commit and rollback and improved the startup diagnostics.

**Result:** Ten foundation tests passed, the build succeeded and the local frontend communicated with the backend and database.

**What I learned:** Tests should be isolated from live infrastructure, and predictable error responses make it easier to debug a full-stack application.

Related commits: `15db03b`, `200c9f9`.

## 3. Verified institutional registration, and a bug the tests missed

**Problem:** The original application accepted unverified email addresses. While testing, I realised that an outsider could register or someone could claim another student's institutional email. Checking the domain alone would not prevent this.

**How I used Code0:** It had already implemented the user model, password hashing, JWT cookie sessions and protected APIs. I asked it to inspect that implementation and plan a verified institutional registration flow before writing code.

Code0's plan included migrating existing accounts. I changed that: I decided to remove unverified registration, use a fresh database without migrating unverified accounts, reject unverified sessions and keep reviewer access in a separate local demo. During planning and review I required atomic hourly limits, protection against delayed SMTP failures, safe retention of rate-limit counters, no registration proofs in URLs or browser storage, bounded SMTP timeouts and a loopback-only demo. Earlier, I also required the bcrypt 72-byte password limit to apply at login, not just registration.

Code0 implemented the six-digit OTP challenge, HMAC storage, five-minute expiry, cooldown and attempt limits, and a ten-minute single-use registration proof. Account creation and proof consumption use one transaction. Code0 also implemented the demo and tests. Its review identified missing startup indexes, SMTP TLS downgrade risk, a demo Host validation gap and registration countdown/limit handling problems; these were addressed during the milestone.

**What I did and verified:** I configured the SMTP sender, generated separate secrets privately and configured the fresh database. I verified SMTP authentication and received a real test email. I independently ran the suites (198 tests at the earlier authentication milestone; later 496 backend and 99 frontend tests after the institutional upgrade).

The automated tests passed, but real registration failed after a valid OTP (BUG-005 in `PROGRESS.md`). The UI indicated that the verification proof had expired or been used. Code0 was not involved in fixing this. I shared the relevant source with ChatGPT, which identified that the submit guard returned a wrapper containing `value`, while the registration handlers read fields directly from that wrapper. Following the path across files explained the symptom. `useSubmitGuard` calls `createSubmitGuard()` in `client/src/lib/session.js`, which returns `{ skipped, value }`. `RegisterPage.jsx` read `result.registrationProof` from that wrapper, got `undefined`, and the final step sent no proof. The backend then correctly rejected the registration. The backend wasn't at fault, so I didn't change it.

I corrected `sendCode()` and `handleCodeSubmit()` in `client/src/pages/RegisterPage.jsx` to use `guarded.value`, leaving the backend rules unchanged. I then successfully registered using my own institutional inbox, created a ride, confirmed session persistence and signed in again. I also tried the reviewer demo with fictional accounts. I reran all 595 tests and the production build with no failures or skipped tests.

**Result and limitation:** Institutional registration worked in the real browser workflow. I did not add a dedicated component regression test for the response-unwrapping bug, or separately confirm the countdown display after fixing it. Email verification does not prove current enrolment. Password recovery/change and server-side JWT revocation remain out of scope.

**What I learned:** Passing backend and helper tests does not establish that the actual UI is wired correctly. The real registration workflow exposed an issue the automated suite missed.

Related commits: `51ae12b`, `1df7838` (original authentication); `0c85563`, `8de3543`, `26b2287`, `08b80f3`, `70098be`, `5e7e395`, `fe0f968` (verified registration and demo); `e96f96b` (my manual fix).

## 4. Handling simultaneous ride requests and protecting private information

**Task:** Make ride joining and withdrawal reliable even when multiple users act at the same time.

**How I used Code0:** I asked it to plan the membership implementation and integration tests. I required the capacity check and write to be atomic, concurrent schedule additions to be serialized, withdrawal timing to use the database clock and organizer succession to be part of the same membership update. I also required tests against an isolated replica set rather than mocks alone.

Code0 implemented create/join transactions that increment a user's `scheduleVersion` before checking overlapping commitments. Joining uses a conditional ride update that checks capacity, membership, status and departure. Withdrawal uses one update pipeline, database `$$NOW` for timing and `$literal` for the reason; it also handles organizer succession and cancellation when the final member leaves.

During review, Code0 found a privacy race: membership was checked using one database read, but the response was built from a second read. A withdrawal between those reads could make the response inconsistent with the authorization decision. It changed the code to authorize and serialize from the same document, and reported a regression test failing against the temporarily restored old code. I independently ran the corrected suite, not that old-code experiment.

**What I verified:** I ran the 385 backend tests at this milestone. The integration tests cover final-seat competition, simultaneous overlapping commitments, duplicate joins, concurrent withdrawals and join-versus-withdrawal races. In separate browser sessions, I checked creating and finding rides, joining, fare changes, overlapping-ride rejection, withdrawal, removal of private access, organizer succession and final-member cancellation. I later repeated the basic create/search/join workflow in the reviewer demo.

**Result and limitation:** The executed concurrency tests preserved the expected membership and capacity invariants. They do not cover every possible interleaving, and privacy restrictions cannot recall information already delivered to a former member.

**What I learned:** Checking a rule before a database write is not enough when another request can change the data. The write itself must enforce the rule, and private responses must be built from the same state used to authorize them.

Related commits: `19aa532`, `7c7fec8`.

## 5. Debugging the Explore page

**Problem:** During browser testing, I offered a ride as one student and tried to find it as another. Clicking Search gave a blank screen. The console showed `TypeError: Cannot read properties of undefined (reading 'windowStart')` in `ExplorePage.jsx`.

**How I used Code0:** I asked it to identify the root cause by comparing the backend contract with frontend state, rather than just suppressing the exception. It found that the URL switched to search mode before the effect reset the previous browse response. The search renderer was reading `criteria.windowStart` from a response that did not contain `criteria`.

Code0 introduced request-keyed results and response-shape validation in `client/src/lib/explore.js`, so outdated data is treated as loading rather than displayed in the wrong mode. It added 14 Explore tests. It also fixed two smaller issues I reported: a fully past search window was accepted, and an unnecessary desktop Menu button was visible. Three additional tests cover the past-window validation.

**What I verified:** I repeated the original two-account search workflow and confirmed that the matching ride appeared instead of a blank screen. I checked clearing the search, rejection of an entirely past window and the navigation layout. I independently ran 385 backend tests, 79 frontend tests and the build at this stage. The suites continued to pass after the authentication upgrade.

**Result:** The browser workflow that originally failed worked after the fix. The added tests exercise extracted logic, not an automated React/browser interaction.

**What I learned:** A change in URL state and the arrival of fetched data do not necessarily happen in the same render. Results need to be associated with the request that produced them.

Related commits: `b6a55df`, `6535ddd`, `f4a01c5`.

## My experience using Code0

**What worked well**

- **Repository exploration and planning.** Code0 read the existing code before proposing changes and broke the work into plans with separate tasks (listed in `.code0/tasks/`). Getting a plan first meant I could correct it before any code was written, for example the test-discovery restriction in Activity 2 and dropping account migration in Activity 3.
- **Tests and debugging.** It wrote most of the test suite, including integration tests against an in-memory replica set. For the Explore crash it traced the root cause instead of guarding against `undefined`.
- **Security and concurrency review.** Its reviews found real problems in its own code: missing startup indexes, an SMTP TLS downgrade, a DNS-rebinding gap in the demo and the privacy race in Activity 4.

**Problems I ran into**

- **Wrong branch.** When I started the institutional authentication plan, Code0 created its branch from `main`, which only had the Milestone 1 foundation, not from the branch with all the ride and frontend work. Before Code0 switched branches, it had also committed leftover work directly to `main` (`bbf3055`, "Work in progress on main"). I noticed the missing work and reset the new branch to the latest branch before any commits were made on it. The git reflog shows the branch "Created from main" and then "Reset to" the earlier branch five minutes later.
- **Outdated task progress.** The task checklists didn't always match what had been committed. `.code0/tasks/6b2185e0d7eb80308e132718.md` still shows its only task unchecked, although that work was committed in `7c7fec8`. The A2/A3 docs task in `6b225cf3a25f3964b64b30b6.md` is unchecked even though `fe0f968` exists. I used git history and test runs to check progress, not the checklists.
- **Tool-call limits.** During the institutional authentication milestone, Code0 reached its daily tool-call limit partway through. Before continuing, I had to check which commits had actually been made and whether the tests still passed.
- **Passing tests aren't enough.** All 595 tests passed while real registration was broken (Activity 3). The tests covered the backend and the frontend helpers, but not how the registration page used the helper's return value. Only a real registration in the browser exposed it.

**What came from where**

- **Code0:** repository inspection, plans, most of the implementation and tests, its security and PR review agents, and the root-cause analysis in Activities 4 and 5.
- **ChatGPT:** comparing alternatives during planning, reviewing Code0's plans before I approved them, and diagnosing the registration bug.
- **Claude Code:** reviewing this documentation against the code before submission.
- **Me:** the product rules and design decisions, corrections to plans, Atlas and SMTP setup, running the tests myself, browser testing with multiple accounts, and the manual fixes: the `.gitignore`, two foundation tests, database startup diagnostics and the registration fix.
