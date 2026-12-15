# CampusLoop — Product Specification

CampusLoop is a campus co-traveller discovery and coordination platform for IIIT Kottayam students. It is **not** a taxi booking service: students find each other, form ride groups and coordinate travel.

Current scope: **campus ride sharing only**. Marketplace and MessCount are deferred.

## P0 requirements

### Accounts
1. Email/password registration and authentication with hashed passwords.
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

## P1 (only after the core is submission-ready)
- Live saved-search ride alerts.
- Ride editing while the organizer is the only member.
- Announcements.
- Additional history views.

## Architecture
- Modular monolith in JavaScript.
- **Backend:** Express, Mongoose, MongoDB Atlas (CommonJS). Application creation is separate from server startup. Shared authentication, validation and error-handling middleware. Pure domain functions where appropriate. Modules: auth, users, rides.
- **API errors:** `{ "error": { "code": "MACHINE_CODE", "message": "Human readable", "details": { } } }`, where `details` is optional. Unexpected errors never expose internal information.
- **Frontend:** React with Vite, reusable components, Vite dev proxy for `/api`.
- **Testing:** Node.js built-in test runner, Supertest, isolated test database, replica-set-backed integration tests for transactions.
