# CampusLoop

**Campus co-traveller discovery and coordination for IIIT Kottayam students.**

CampusLoop is a MERN application designed and developed by Mohammed Suhail Ahmed Khan (B.Tech CSE, IIIT Kottayam) for the Frigga Cloud Software Developer assessment.

## Problem and scope

Students travelling between campus, railway stations, towns and the airport often coordinate shared trips through scattered WhatsApp messages. CampusLoop gives them a structured way to discover compatible trips, join a group and share pickup information. The idea was informed by my own campus travel experience and by Alma Mater at NIT Trichy.

CampusLoop coordinates students; it does not book taxis, provide vehicles, guarantee transportation or process payments.

## Features

- **Institutional registration:** verify ownership of an `@iiitkottayam.ac.in` mailbox using a six-digit emailed code before creating an account. Normal login requires a verified institutional account.
- **Ride creation:** choose a route with campus at one end, departure time, estimated duration, capacity, private pickup instructions and optional total fare and public notes.
- **Discovery:** browse upcoming rides or search by route, preferred departure and time flexibility. Matching rides are ordered by proximity to the requested departure time.
- **Membership:** join available rides after acknowledging that this is coordination, not a guaranteed booking. Atomic updates prevent overbooking and duplicate memberships; transactions prevent overlapping commitments for the same student.
- **Withdrawal:** a reason is required; late withdrawals are identified, the seat is released, the earliest remaining member inherits the organizer role and the ride is cancelled when its last member leaves.
- **Fare estimates and privacy:** calculate equal estimated shares as membership changes; only eligible current members can see pickup instructions, member contact details and activity history, until 24 hours after estimated arrival.
- **My Rides and profile:** view current upcoming and past memberships and update display name or optional contact details.
- **Reviewer demo:** isolated, explicitly launched local environment with fictional accounts and a temporary database.

## Quick start for assessment reviewers

The reviewer demo does not require an institutional email, SMTP credentials or an Atlas account. Use Node.js 24 LTS and npm; an internet connection is needed to install dependencies and download the MongoDB binary on first use. Development was verified on Windows with Node.js 24.24.0.

```sh
git clone https://github.com/Suhail-Khan-06/CampusLoop.git
cd CampusLoop
npm --prefix server ci
npm --prefix client ci
```

Start the demo backend in one terminal:

```sh
npm --prefix server run demo
```

Start the demo frontend in another terminal:

```sh
npm --prefix client run demo
```

Open **http://127.0.0.1:5173/login** and select a fictional account from **Local demo accounts** (Asha Menon, Ravi Kumar or Meera Nair).

### Suggested reviewer walkthrough

1. Sign in as Asha and offer a ride from IIIT Kottayam to Kottayam Railway Station, with a future departure, one-hour duration, four seats, an estimated total fare of ₹1,000 and fictional pickup instructions.
2. In a separate browser profile or private window, sign in as Ravi. Search for the same route and departure time. Before joining, verify that pickup instructions and member activity are not shown.
3. Acknowledge the coordination notice and join. Occupancy should change from 1/4 to 2/4, and the estimated share should become ₹500 per person. Private ride information becomes visible.
4. Open My Rides. Try an overlapping commitment and confirm that it is rejected. Withdraw as a member with a reason and verify the updated seat count.
5. To check organizer succession, have the organizer leave while another member remains. When the last member leaves, the ride is cancelled.

The demo uses per-run secrets and an isolated in-memory MongoDB replica set. Data is temporary and is lost when the demo backend stops. Both demo processes are bound to loopback; the demo refuses production mode. Do not expose either process to the network, including by using Vite's `--host` option or a reverse proxy. Stop the demo before launching normal mode on the same ports.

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

## Technology and architecture

| Layer | Technology |
| --- | --- |
| Frontend | React, React Router, JavaScript, Vite, CSS |
| Backend | Node.js, Express, modular REST API |
| Database | MongoDB, Mongoose; replica-set transactions |
| Authentication | bcryptjs, HS256 JWT, HttpOnly cookies, cryptographic OTP and registration proofs |
| Email | Nodemailer, SMTP over TLS |
| Tests | Node.js test runner, Supertest, MongoMemoryReplSet, fake mailer |

```mermaid
flowchart TD
    A[React client] -->|Same-origin HTTP /api| B[Express API]
    B --> C[Auth and request middleware]
    C --> D[Auth, users, locations and rides modules]
    D --> E[Services and domain logic]
    E --> F[(MongoDB replica set)]
    E --> G[SMTP mailer]
```

The client uses a Vite development proxy. The backend separates validation, services, persistence and serialization; centralized middleware provides consistent errors and authentication checks. Database indexes enforce uniqueness and support route and membership queries. A per-user `scheduleVersion` write inside create/join transactions serializes competing schedule additions, and a conditional ride update prevents two students from taking the same final seat. Withdrawal updates membership and derived organizer/cancellation state atomically in the ride document.

Passwords are hashed with bcrypt. Registration codes are generated with cryptographic randomness and stored as keyed hashes, expire in five minutes, have a 60-second resend cooldown and limited attempts. A successful verification yields a short-lived, single-use proof bound to the email and purpose. Account creation and proof consumption happen in one transaction. Existing unverified accounts cannot sign in or use protected APIs. The reviewer mode is separate from this institutional authentication path.

See [API contract](docs/API.md), [application specification](docs/SPEC.md) and [development progress](docs/PROGRESS.md) for implementation details.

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

## Verification

```sh
npm --prefix server test
npm --prefix client test
npm --prefix client run build
```

Independent final regression run on 16 December 2026, after the manual registration fix:

| Check | Result |
| --- | --- |
| Backend | 496 passed, 0 failed, 0 skipped |
| Frontend | 99 passed, 0 failed, 0 skipped |
| Total | **595 passed** |
| Vite production build | Successful |

Backend tests use an isolated local replica set and fake mailer: they never touch Atlas or send real email. Coverage includes OTP expiry, rate limits, proof replay and concurrency, session checks, ride capacity, overlapping commitments, withdrawal, organizer succession and privacy. Frontend tests exercise pure helpers and API contracts rather than full React components.

Manual verification included real institutional OTP registration, rejection of personal-email registration/login, session restoration, logout/login and ride creation in the verified database. Earlier core workflows were also tested across two browser sessions, including joining, overlapping-ride rejection, withdrawal, organizer succession, cancellation and the Explore search fix. After the authentication upgrade, the local reviewer demo was manually exercised with separate fictional accounts: create, search, join, updated fare, members-only details and My Rides.

The live registration test uncovered a frontend response-unwrapping bug not caught by the automated suite. I corrected the two handlers and independently verified successful registration and re-ran the suite. See the [Code0 activity log](docs/CODE0_LOG.md).

## AI-assisted development

Code0 was used for implementation planning, code generation, debugging, test design and security review. I reviewed important design decisions, configured the development infrastructure, independently ran tests and browser workflows, and applied manual fixes. ChatGPT assisted with planning, reviewing Code0 output and diagnosing issues. The [Code0 activity log](docs/CODE0_LOG.md) records five specific activities, the contribution of each tool and the independently observed outcomes. Earlier milestones are retained in the Git history.

## Known limitations and future work

- Institutional email verification proves control of a mailbox, not current enrollment or student identity beyond that mailbox.
- Password recovery, password change and server-side session revocation are not implemented. Logout clears the cookie; a copied JWT may remain usable until its 24-hour expiry.
- Per-IP limits are in-memory and reset on process restart. Deployment behind a trusted reverse proxy requires deliberate configuration; otherwise clients may share an IP-based limit. Email challenge limits are stored in the database.
- SMTP delivery depends on the configured provider. Concurrent tests cover observed interleavings, not every theoretical ordering. There are no automated full-browser tests; the registration fix was retested manually, and the countdown display was not separately reconfirmed after the fix.
- No payments, taxi dispatch, maps, chat, notifications, account deletion or automated ride-completion verification. Former-member history and post-publication editing are deferred.
- This is a pre-release assessment project, not a deployed production service. The legacy development database is retained separately rather than migrated. A real production rollout would require further operational and security hardening.
