# CampusLoop — Product Specification

CampusLoop is a campus co-traveller discovery and coordination platform for IIIT Kottayam students. It is **not** a taxi booking service: students find each other, form ride groups and coordinate travel.

Scope: **campus ride sharing**. "P0" below means the scope built and verified for this submission. Anything outside it is listed under [Possible future work](#possible-future-work).

## P0 requirements

### Accounts
1. Email/password registration (institutional email verified by one-time code) and authentication with hashed passwords.
2. JWT authentication using httpOnly cookies.
3. One account type; "organizer" is a contextual role within a ride, not an account type.

### Rides
4. Predefined locations plus normalized custom locations.
5. One end of every ride must be IIIT Kottayam.
6. Departure timestamp and estimated journey duration.
7. Group capacity of 2–6 students, excluding the driver.
8. Direct joining, with no organizer approval.
9. Matching by route and a flexible departure-time window.

### Consistency rules
10. Prevent duplicate membership, seat overbooking and overlapping travel periods.
11. Operations that add travel commitments use MongoDB transactions and a per-user `scheduleVersion` for coordination.
12. Ride updates are atomic and conditional.

### Membership lifecycle
13. The organizer is derived from the first member in the ordered membership array.
14. When the organizer leaves, the earliest remaining member is promoted automatically.
15. A ride with no remaining members is cancelled.
16. Members may withdraw before departure; every withdrawal requires a reason.
17. A withdrawal within the final 60 minutes is a **late withdrawal** and shows a prominent warning.
18. Membership changes are blocked at or after departure.
19. Organizers cannot remove other passengers or cancel groups that contain other members.
20. No ride editing in P0.

### Information and display
21. Contact details, pickup instructions and activity history are visible to members only.
22. Optional estimated fare, with equal shares calculated automatically.
23. Upcoming and past rides views.
24. Timestamps are stored in UTC and converted to IST explicitly for display.
25. Responsive React frontend.
26. Automated unit, integration and genuine concurrency tests.

## Detailed rules

### Authentication
- Registration requires verifying an institutional email at exactly `@iiitkottayam.ac.in` with a 6-digit one-time code (5-minute validity, 60-second resend cooldown, 5 attempts per code, per-email hourly send and verification limits, per-IP limits). A successful verification yields a single-use registration proof (10 minutes, bound to the email and purpose) that is consumed atomically with account creation. The old unverified registration path has been removed.
- Login and every protected endpoint reject accounts that are not verified institutional accounts, including sessions issued before verification existed.
- The verified application uses a fresh database. Older development data is preserved separately and is never migrated or deleted automatically.
- A reviewer demo mode (`npm --prefix server run demo`) runs only on loopback with an in-memory database, fictional accounts and per-run secrets. It is off by default and refuses to start in production.
- Emails are normalized to lowercase and must be unique.
- Passwords are hashed with bcryptjs at cost factor 10. Minimum length is 8, and bcrypt's 72-byte input limit is enforced at both registration and login, so longer input is rejected rather than silently truncated.
- JWT with a 24-hour expiry, sent in an httpOnly cookie with `SameSite=Lax` and `Secure` in production.
- Failed login returns one generic invalid-credentials error, without revealing whether the email exists.
- Per-IP rate limits apply to login, registration, code requests and code verification. They are kept in memory, so they reset on restart. Per-email limits are stored in the database.
- The server refuses to start with a missing or weak `JWT_SECRET` or `OTP_SECRET`, identical secrets, or invalid SMTP settings. SMTP without implicit TLS must use STARTTLS.
- Contact information is optional.
- Logout clears the cookie. No server-side token revocation.
- Password recovery and password change (planned as "A4") were not implemented.

### Locations
- Predefined: IIIT Kottayam, Pala, Kottayam Town, Kottayam Railway Station, Ettumanoor Railway Station, Kochi, Cochin International Airport, Ernakulam Junction, Other.
- Custom locations are normalized by trimming, collapsing whitespace and normalizing case.
- Explicit aliases are supported. Kochi city and Cochin International Airport are distinct locations.
- No fuzzy matching.
- Origin and destination must differ, and one of them must be IIIT Kottayam.

### Ride creation
- Departure between 15 minutes and 60 days in the future.
- Journey duration between 15 minutes and 8 hours.
- The server calculates arrival time (departure + duration).
- Capacity is 2–6 students including the organizer, excluding the driver.
- Pickup instructions: 5–300 characters, private.
- Public notes: at most 300 characters.
- Optional estimated total fare: an integer number of rupees, 1–20,000.
- Timestamps are stored in UTC, and times are interpreted and displayed explicitly in IST.

### Search
- Matches on normalized origin and destination.
- Preferred departure time with a flexibility of 30, 60, 120 or 240 minutes (default 60). Window boundaries are inclusive.
- Results are sorted by absolute time difference, then earlier departure, then ID.
- Cancelled, departed and full rides are excluded from available matches.
- Results flag rides that conflict with the user's schedule and rides the user already belongs to.
- Browse view: upcoming rides for the next seven days.

### Concurrency
- Prevent duplicate membership, overbooking and overlapping travel periods.
- Two travel periods overlap when `existingDeparture < newArrival AND existingArrival > newDeparture`. Periods that only touch at their endpoints do not conflict.
- Conflict checks include departed rides whose estimated arrival is still in the future.
- Create and join use real MongoDB transactions.
- Inside the transaction, the user's `scheduleVersion` is updated first, so concurrent additions to the same user's schedule are serialized.
- All queries in the transaction use the same session.
- Rides are updated conditionally, so capacity, membership, status and departure restrictions are enforced atomically.
- Genuine parallel operations are tested against an isolated replica-set database.

### Withdrawal and organizer succession
- Every withdrawal requires a reason.
- Withdrawal is allowed only before departure. Within 60 minutes of departure it is classified as late, with a warning.
- The seat is released atomically.
- The organizer is the first member of the ordered membership array. When they leave, the earliest remaining member is promoted automatically.
- When the final member leaves, the ride is cancelled atomically.
- Activity history is preserved.
- Not in P0: removing other members, penalties, refunds, organizer-controlled cancellation while other members remain, and ride editing.

### Privacy and status
- Public ride information excludes contact details, pickup instructions, member lists and activity history.
- Private information is available only to current members, until estimated arrival plus 24 hours.
- Former members lose private access immediately.
- Stored status: `active` / `cancelled`. Derived status: `open` / `full` / `departed`.
- Past rides are read-only, and ride history is preserved.
- The app never claims a journey was completed, because actual travel cannot be verified.

### Fare
- Optional estimated total fare.
- Approximate equal shares are calculated automatically, rounded up to the nearest rupee, and recalculated as membership changes.
- No payments and no guaranteed fare obligations.

## Possible future work

These features are not implemented. They are ideas for later, not unfinished assessment requirements.

- Password recovery, password change and server-side session revocation.
- Ride history for students who withdrew, and for cancelled rides.
- Ride editing while the organizer is the only member.
- Saved-search ride alerts and destination-based notifications.
- Announcements within a ride group.

Out of scope: taxi dispatch, GPS tracking, payments and in-app chat.

## Architecture
- Modular monolith in JavaScript.
- **Backend:** Express, Mongoose and MongoDB (CommonJS): Atlas or another replica set in normal mode, an in-memory replica set in demo mode and tests. Application creation (`src/app.js`) is separate from server startup (`src/server.js`) and the demo entry point (`src/demo.js`). Shared authentication, validation and error-handling middleware. Pure domain functions where appropriate.
- **Modules:** `auth` (sessions, email verification, mailer, reviewer demo), `users` (account model and profile), `locations` (predefined locations, aliases and custom-name normalization) and `rides` (creation, search, membership, privacy and My Rides).
- **API errors:** `{ "error": { "code": "MACHINE_CODE", "message": "Human readable", "details": { } } }`, where `details` is optional. Unexpected errors never expose internal information.
- **Frontend:** React with Vite, reusable components, Vite dev proxy for `/api`.
- **Testing:** Node.js built-in test runner, Supertest, isolated test database, replica-set-backed integration tests for transactions.
