# CampusLoop

A website for IIIT Kottayam students to find co-travellers and coordinate shared trips.

Built by Mohammed Suhail Ahmed Khan, B.Tech CSE, IIIT Kottayam, for the Frigga Cloud Software Developer assessment, using the MERN stack and AI-assisted development.

## Why CampusLoop?

At IIIT Kottayam, most shops and restaurants are around 8–9 km away from campus, in Pala. For things like visiting a mall, getting a laptop serviced at an authorised service centre or catching a train, we often have to travel to Kottayam.

During weekends, festive holidays and semester breaks, many students travel to Kottayam Railway Station or Cochin International Airport. Taking a bus with luggage isn't always convenient, so we usually try to find other students travelling to the same place and share a cab.

Most of this coordination happens through WhatsApp groups. Messages like “Anyone going to Kottayam Railway Station on 20 December around 10 AM?” are quite common. When a lot of students post their plans, older messages get buried. Someone travelling to the same destination at the same time might miss an existing message and post another one. There could already be enough students to share a cab, but they simply haven't found each other.

I wanted to make this process easier by building a small website where students can post their travel plans and search for others travelling around their preferred time, instead of repeatedly going through WhatsApp messages.

I took inspiration from Alma Mater at NIT Trichy. My goal wasn't to invent a new concept, but to build something useful for students at my own college.

CampusLoop helps students coordinate their journeys. It is not a taxi booking service and does not arrange vehicles or collect payments.

## What you can do

- Register with a verified IIIT Kottayam email address.
- Browse upcoming rides or search by route and flexible departure time.
- Offer a ride with an estimated journey duration, capacity, pickup instructions and optional fare.
- Join or withdraw from a ride and see estimated fare shares. After joining, you can see the pickup instructions and any contact details other members have chosen to share, so you can arrange the trip outside the app.
- View upcoming and past memberships in My Rides and manage your profile.

## Try CampusLoop locally (reviewer demo)

CampusLoop is not publicly deployed, so the way to try it is to run it locally. The reviewer demo does not require an institutional email, SMTP credentials or an Atlas account. You need Node.js and npm, and an internet connection to install dependencies and download the MongoDB binary on first use. I developed and tested it on Windows with Node.js 24.24.0. Other recent Node.js versions may work, but I haven't tested them.

```sh
git clone https://github.com/Suhail-Khan-06/CampusLoop.git
cd CampusLoop
npm --prefix server ci
npm --prefix client ci
```

From the repository root, start the demo backend in one terminal:

```sh
npm --prefix server run demo
```

In a second terminal, also from the repository root:

```sh
npm --prefix client run demo
```

Open **http://127.0.0.1:5173/login** and select a fictional account from **Local demo accounts** (Asha Menon, Ravi Kumar or Meera Nair).

Normal registration doesn't work in demo mode, because the demo has no email service to send verification codes. Use the demo account buttons instead of **Create an account**.

### Suggested reviewer walkthrough

The session is stored in a browser cookie, so one browser profile can only be signed in as one account at a time. To keep two accounts signed in at once, use a normal window and a private window, or two different browsers. For the third account, sign out in one of them and sign in as the next student.

1. **Asha creates a ride.** Sign in as Asha and open **Offer a ride**: IIIT Kottayam to Kottayam Railway Station, departing **at least two hours from now**, one-hour duration, 4 seats, estimated total fare ₹1,000 and some fictional pickup instructions.
2. **Ravi finds it.** In a second browser session, sign in as Ravi. On **Explore rides**, search for the same route and departure time, then open the ride. As a non-member, Ravi sees the route, time, seats and a projected share of about ₹500, but not the pickup instructions, member list or activity.
3. **Ravi joins.** Tick the coordination acknowledgement and join. Seats change from 1 of 4 to 2 of 4, the share becomes about ₹500 each, and the members-only section appears.
4. **Ravi tries an overlapping ride.** As Ravi, open **Offer a ride** and create a ride whose time overlaps Asha's, for example the same departure time.
5. **Ravi's ride is rejected, and he withdraws.** The form rejects it as a schedule conflict. Go back to Asha's ride (via **My Rides**) and withdraw with a reason. Seats return to 1 of 4 and the members-only section disappears for Ravi.
6. **Meera joins.** In that session, sign out and sign in as Meera. Find the same ride and join it.
7. **Asha withdraws.** In Asha's session, withdraw with a reason. Meera becomes the organizer.
8. **Meera withdraws.** As Meera, withdraw with a reason. She was the last member, so the ride is cancelled.

Because the departure is more than an hour away, none of these withdrawals count as late.

No `.env` file is needed for this demo. The demo uses per-run secrets and an isolated in-memory MongoDB replica set. Data is temporary and is lost when the demo backend stops. Both demo processes are bound to loopback; the demo refuses production mode. Do not expose either process to the network, including by using Vite's `--host` option or a reverse proxy. Stop the demo before launching normal mode on the same ports.

## Screenshots

All screenshots below use fictional demo accounts. Dates, fares and pickup instructions are illustrative test data, not actual transportation offers.

<details open>
<summary>Ride discovery and search</summary>

![Ride discovery and search](docs/screenshots/01-explore-rides.png)

</details>
<details>
<summary>Ride details before joining</summary>

![Public ride details](docs/screenshots/02-ride-details-public.png)

</details>
<details>
<summary>Ride details after joining</summary>

![Members-only ride details](docs/screenshots/03-ride-details-member.png)

</details>
<details>
<summary>My Rides</summary>

![My Rides](docs/screenshots/04-my-rides.png)

</details>
<details>
<summary>Offer a ride</summary>

![Ride creation form](docs/screenshots/05-offer-ride.png)

</details>
<details>
<summary>Local reviewer sign-in</summary>

![Demo login](docs/screenshots/06-demo-login.png)

</details>

## Decisions I made during development

### 1. Who should be allowed to register?

Initially, anyone with an email address and password could register. While testing, I realised that this was a problem for a college-only application. Outsiders could view travel plans, join rides, access members-only information or take up seats without intending to travel.

Even restricting the email domain would not be enough. For example, Rahul could enter Suhail's college email address, choose his own password and prevent Suhail from creating an account with that address. Checking the email format doesn't prove ownership.

I decided to require a six-digit OTP sent to an `@iiitkottayam.ac.in` mailbox before creating an account. This was feasible without access to the college's student database. It verifies mailbox ownership, not the student's name or current enrolment.

I also needed reviewers without a college email to be able to try the application. Instead of allowing a bypass in normal registration, I added a separate local demo with fictional students and a temporary database.

### 2. Finding a ride without an exact time match

A student who wants to leave at 10 AM might be willing to leave at 9:30 AM if it means finding someone to share a cab with. I chose search windows of ±30, ±60, ±120 and ±240 minutes and sort matches by closeness to the preferred time. Common destinations are predefined, with aliases for recognised names and an option to enter other destinations.

### 3. Direct joining and overlapping trips

I considered an organizer approval system, but it would introduce delays whenever the organizer was unavailable. I chose direct joining with an acknowledgement that joining is a coordination commitment, not a confirmed taxi booking.

That creates two backend problems: two students could compete for the final seat, and one student could try to join two overlapping rides. I use a conditional database update to enforce capacity, and a transaction with a per-user `scheduleVersion` write to serialize competing create/join requests from the same student. Journey duration is used to calculate the expected arrival time, so conflicts are checked using intervals rather than just departure times.

### 4. When someone changes their plans

I considered locking withdrawals close to departure because last-minute changes can increase the fare for everyone else. However, students can have genuine emergencies. The final rule requires a withdrawal reason, marks withdrawals within 60 minutes of departure as late, and does not allow withdrawals at or after departure.

If the organizer leaves, the earliest remaining member automatically takes over. If the last member leaves, the ride is cancelled. The membership change, organizer assignment and cancellation state are updated atomically.

### 5. Fare estimates and privacy

An optional total fare helps students estimate their contribution before joining. The share is recalculated as membership changes, and prospective members can see a projected share. It is an estimate, not a confirmed cab fare.

Authenticated users can see the route, time and availability. Pickup instructions, contact details and membership activity are restricted to eligible current members. Someone who leaves loses access on subsequent requests; current-member access to private details ends 24 hours after the estimated arrival.

## Technology and architecture

| Layer | Technology |
| --- | --- |
| Frontend | React 19.3, React Router 7.18, Vite 8.4, JavaScript, CSS |
| Backend | Node.js (tested on 24.24.0), Express 5.3, express-rate-limit 8.7, cookie-parser 1.4 |
| Database | MongoDB with Mongoose 9.13: Atlas in normal mode, in-memory replica set (mongodb-memory-server 12.0) in demo and tests |
| Authentication | bcryptjs 3.0, jsonwebtoken 9.0 (JWT in HttpOnly cookies), email OTP |
| Email | Nodemailer 10.6, SMTP over TLS |
| Testing | Node.js built-in test runner, Supertest 7.3, fake mailer |
| Version control | Git, GitHub |

Versions are the ones installed from the committed `package-lock.json` files.

I chose MERN as required by the assessment. I kept the frontend and backend separate and placed the important business rules on the server, rather than trusting the browser to enforce capacity, authentication or privacy.

```mermaid
flowchart TD
    A[React client] -->|HTTP /api via Vite proxy| B[Express API]
    B --> C[Request guards and authentication]
    C --> D[Auth, users, locations and rides modules]
    D --> E[Services and domain logic]
    E --> F[(MongoDB replica set)]
    E --> G[SMTP mailer]
```

The backend separates routes, validation, services, models and response serialization. Multi-document changes such as account creation with proof consumption or ride joining with schedule conflict checks use transactions. Single-document membership changes use atomic updates. OTPs are stored as keyed hashes rather than plaintext; verification produces a short-lived, single-use proof that is consumed in the account creation transaction.

### Following one request through the code

Joining a ride shows how the pieces connect:

1. `client/src/pages/RideDetailsPage.jsx` shows the coordination checkbox and only enables Join once it is ticked.
2. `rides.join()` in `client/src/lib/endpoints.js` calls `apiRequest()` in `client/src/lib/api.js`, which sends a same-origin `/api` request with the session cookie and turns error responses into an `ApiError` with the backend's error code.
3. The Vite proxy forwards it to Express. `requestGuard` checks the content type and origin, `requireAuth` checks the JWT cookie and that the account is a verified institutional account, and `ride.routes.js` validates the ride id.
4. `joinRide()` in `server/src/modules/rides/ride.service.js` runs a MongoDB transaction: it increments the user's `scheduleVersion` first, checks the ride and looks for an overlapping ride, then adds the member with one conditional `findOneAndUpdate` that repeats the capacity, status and departure checks.
5. `presentRide()` builds the response from the document returned by that update, so the private details are decided from the same state that was written.
6. Back in the page, error codes such as `RIDE_FULL` or `SCHEDULE_CONFLICT` become specific messages and the ride is refreshed.

Knowing this path helped during debugging. The registration bug I describe below was at one of these boundaries: the page read the API result directly, but the submit guard in `client/src/lib/session.js` returns `{ skipped, value }`.

### How the work was organised

I split the project into milestones. For each one, Code0 inspected the repository and proposed a plan, which I reviewed and corrected before approving it:

| Milestone | Commits |
| --- | --- |
| Environment, `.gitignore` fix, Express + Atlas transaction check (manual) | `efab1a6`, `13adbdc`, `083530d` |
| Application foundation | `15db03b` (Code0), `200c9f9` (my tests, diagnostics and docs) |
| User model and authentication | `51ae12b`, `1df7838` |
| Locations, ride creation and search | `19aa532` |
| Joining, withdrawal, privacy and My Rides | `7c7fec8` |
| React frontend | `1250f54`, `971bbee`, `62eb9c7` |
| Explore page bug fix (BUG-003) | `b6a55df`, `6535ddd`, `f4a01c5` |
| Verified institutional registration and reviewer demo | `f61dde7`, `0c85563` to `fe0f968` |
| Registration bug fix (BUG-005, manual) | `e96f96b` |

Code0 worked on a separate `code0/...` branch for each plan and committed each approved task separately. Its commits carry a `Co-authored-by: Code-Zero` trailer, which marks the contributions Code0 recorded. A commit without that trailer isn't necessarily free of AI help, because I also used ChatGPT. Who did what in each task is described in the [Code0 activity log](docs/CODE0_LOG.md), not inferred from trailers.

`.code0/tasks/` holds the task notes Code0 wrote when each plan was approved. I've left them as historical records, so some describe decisions I later changed (for example, migrating existing accounts) or show checkboxes that were never updated after the work was committed.

For more detail, see [API contract](docs/API.md), [application specification](docs/SPEC.md) and [development progress](docs/PROGRESS.md).

## Running normal institutional mode

For real email verification, create your own MongoDB Atlas cluster (or transaction-capable MongoDB replica set), database user and SMTP sender. If using Atlas, permit only the necessary client IP addresses and use database-scoped access.

After installing dependencies, copy `server/.env.example` to `server/.env` and configure the values privately. On Windows CMD:

```cmd
copy server\.env.example server\.env
```

- `MONGODB_URI`: connection string including a fresh database name. Earlier unverified development data is not migrated or deleted.
- `JWT_SECRET` and `OTP_SECRET`: two independently generated strong secrets. For each one, run `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"` locally and paste the result into the corresponding variable.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM_NAME`: configure a valid SMTP sender. The development verification used Gmail SMTP with an App Password. Never commit actual credentials.
- Use the remaining settings documented in `.env.example`.

Start the backend and frontend in separate terminals:

```sh
npm --prefix server run dev
```

```sh
npm --prefix client run dev
```

Open http://localhost:5173. Register using an institutional mailbox you control. The backend health endpoint is http://localhost:5000/api/health. Normal mode requires valid infrastructure and credentials; demo mode is the easiest way to review without these dependencies.

## Testing and verification

```sh
npm --prefix server test
npm --prefix client test
npm --prefix client run build
```

I ran the final regression suite on 16 December 2026, after fixing a registration bug found during browser testing.

| Check | Result |
| --- | --- |
| Backend | 496 passed |
| Frontend | 99 passed |
| Total | **595 passed, 0 failed, 0 skipped** |
| Frontend production build | Successful |

The backend tests use an isolated MongoDB replica set and fake mailer. They do not need Atlas or send real emails. Important cases include simultaneous attempts to take the last seat, overlapping commitments, organizer succession, final-member withdrawal, private data access, OTP expiry, replay and rate limits.

I also tested the application with separate browser sessions. I checked the main create, search, join and withdrawal flows, fare changes, organizer succession and cancellation. After the authentication upgrade, I registered using my own institutional inbox, checked login and session persistence and repeated the main ride discovery and joining workflow using the local demo.

Manual testing mattered: it uncovered a blank screen when switching from browse to search, and later a registration failure even though the OTP was accepted. The latter came from reading the wrong level of a wrapped API response. I corrected the registration handlers with ChatGPT's help, successfully registered and reran the tests and build.

The frontend tests mainly cover helper logic and API contracts, not full browser workflows. I did not add a dedicated component regression test for the registration bug or separately reconfirm its countdown display after the fix.

## How I used AI during development

Code0 generated much of the implementation and automated tests. I used ChatGPT to help plan the project, compare alternatives, review proposed changes and diagnose issues. My work included defining the product rules, approving or correcting implementation plans, setting up Git, Atlas and SMTP, independently running tests, checking the application in the browser and making some manual fixes.

I didn't approve Code0's plans as they were. For example, I restricted test discovery so a standalone script could never run against the live database. I also dropped the migration of existing accounts that the authentication plan included and used a fresh database instead. I required withdrawal timing to use the database clock rather than the server's.

The five tasks where I used Code0:

1. **Repository configuration:** Code0 found that my `.gitignore` held shell commands instead of patterns; I fixed and tested it.
2. **MERN foundation:** Code0 planned and built the Express/React structure and first tests; I changed the plan and added two tests.
3. **Verified registration:** Code0 implemented email OTP registration and a local demo to my requirements. Its review found security issues, which were fixed. My browser test then found a bug the automated tests missed.
4. **Concurrency and privacy:** Code0 implemented transactional joining and atomic withdrawal, and its review found a privacy race, which it fixed.
5. **Explore page crash:** Code0 traced a blank screen to a render-timing issue rather than hiding the error.

Details, including what I verified myself and feedback on the tool: [Code0 activity log](docs/CODE0_LOG.md).

## Known limitations

- Email verification confirms mailbox ownership, not current enrolment or legal identity.
- Password recovery, password change and server-side JWT revocation are not implemented. Logout clears the cookie, but a copied JWT may remain usable until its 24-hour expiry.
- Per-IP rate limits reset on process restart. A production reverse proxy requires appropriate configuration. Email challenge limits are stored in the database.
- Students who withdraw do not have a separate former-member ride history. Published ride details cannot be edited in this version.
- Concurrency tests cover the interleavings observed during execution, not every theoretical ordering. Full browser automation is not implemented.
- No taxi dispatch, payments, chat, maps, notifications or confirmed ride completion. CampusLoop is a locally tested assessment project, not a deployed production service.

If I continue developing the project, I would prioritise feedback from students, destination-based notifications and account recovery before expanding its scope.
