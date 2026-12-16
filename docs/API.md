# CampusLoop API — frontend reference

Base path: `/api`. All bodies are JSON.

## Conventions

- **Session:** the httpOnly cookie `campusloop_session` is set by register/login (and by demo-login in local demo mode). The frontend never sees the token; send requests with credentials (same origin via the Vite proxy).
- **State-changing requests** (`POST`, `PATCH`, `PUT`, `DELETE`) must send `Content-Type: application/json` and come from an allowed origin.
  - Wrong content type: 415 `UNSUPPORTED_MEDIA_TYPE`.
  - Disallowed origin: 403 `FORBIDDEN_ORIGIN`.
- **Errors** always look like this:
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Invalid ride data.", "details": { "fields": { "capacity": "Capacity must be between 2 and 6." } } } }
  ```
  `details` is optional. Common codes:
  - 400 `VALIDATION_ERROR`, `INVALID_JSON`
  - 401 `UNAUTHENTICATED`
  - 404 `NOT_FOUND`, `RIDE_NOT_FOUND`
  - 413 `PAYLOAD_TOO_LARGE`
  - 429 `RATE_LIMITED`
  - 500 `INTERNAL_ERROR`
- **Times:** send ISO 8601 with an explicit offset, e.g. `2026-12-20T09:30:00+05:30`. Responses give UTC (`departureTime`) and IST (`departureTimeIst`) for every instant.
- **Unknown fields** in bodies and queries are rejected with 400.

## Health and locations

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/health` | no | `{ status: "ok", database }` |
| GET | `/locations` | no | `{ campusLocationId, locations: [{ id, name, aliases, requiresCustomName }], guidance }`. The last entry is `other` with `requiresCustomName: true`; send the custom name as the location text. |

## Auth and account

Registration requires proving ownership of an institutional address at exactly `@iiitkottayam.ac.in` (no subdomains). There is no unverified registration path.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/auth/options` | — | 200 `{ institutionalDomain, otp: { length, ttlSeconds, resendCooldownSeconds, maxAttempts }, demoMode, demoAccounts? }`. `demoAccounts` (`[{ id, displayName }]`) appears only in local demo mode. |
| POST | `/auth/register/request-code` | `{ email }` | 202 `{ message, expiresAt, resendAvailableAt, expiresInSeconds, resendAvailableInSeconds }`. The `…InSeconds` durations are measured on the server's clock, so clients should count down from them rather than compare the absolute times with a device clock that may be wrong. Emails a 6-digit code. The response is identical when an account already exists (that owner gets a notice instead of a code). Requesting a new code invalidates the previous one. |
| POST | `/auth/register/verify-code` | `{ email, code }` | 200 `{ registrationProof, proofExpiresAt, proofExpiresInSeconds }`. The proof is single-use, bound to this email and to registration, and valid for 10 minutes. |
| POST | `/auth/register` | `{ email, registrationProof, displayName, password, contact? }` | 201 `{ user }` + session cookie. The proof is consumed in the same transaction that creates the account. |
| POST | `/auth/login` | `{ email, password }` | 200 `{ user }` + cookie. Bad credentials: 401 `INVALID_CREDENTIALS` (same response for unknown email, wrong password and unverified accounts). Non-institutional email: 400 `INSTITUTIONAL_EMAIL_REQUIRED`. |
| POST | `/auth/demo-login` | `{ accountId }` | **Local demo mode only** (404 otherwise). 200 `{ user }` + cookie. 403 `DEMO_LOCAL_ONLY` unless the request arrives directly on loopback with no forwarding headers. |
| POST | `/auth/logout` | `{}` | 204. Clears the cookie; does **not** revoke an already-issued token. |
| GET | `/auth/me` | — | 200 `{ user }` |
| PATCH | `/users/me` | `{ displayName?, contact? }` (`contact: null` or `""` removes it) | 200 `{ user }` |

Verification rules and errors:

- Codes: 6 digits, valid 5 minutes, at most 5 attempts each, a new code at most every 60 seconds.
- Per email address, per rolling hour: at most 5 codes sent and 10 verification attempts. A successful verification also uses one unit of the attempt budget (a conservative, documented choice: the budget is reserved before the code is checked).
- Per IP address: `request-code` 10 per 15 minutes, `verify-code` 30 per 15 minutes (429 `RATE_LIMITED`).
- Codes, proofs and passwords travel only in JSON bodies, never in URLs, and are never logged. Codes and proofs are stored only as HMACs.

| Status | Code | When |
|---|---|---|
| 400 | `INSTITUTIONAL_EMAIL_REQUIRED` | The email is not at exactly `@iiitkottayam.ac.in`. |
| 429 | `OTP_RESEND_COOLDOWN` | A code was sent less than 60 s ago. `details.retryAfterSeconds`. |
| 429 | `OTP_SEND_LIMIT` | Hourly send limit reached. `details.retryAfterSeconds`. |
| 503 | `EMAIL_DELIVERY_FAILED` | The email could not be sent. The code is discarded and the cooldown released, so the user can retry at once. |
| 503 | `EMAIL_UNAVAILABLE` | The server has no email transport configured. |
| 400 | `OTP_INVALID` | Wrong code, or no active code. `details.attemptsRemaining` when known. |
| 400 | `OTP_EXPIRED` | The code is older than 5 minutes. |
| 429 | `OTP_ATTEMPTS_EXCEEDED` | 5 wrong attempts on this code; request a new one. |
| 429 | `OTP_VERIFY_LIMIT` | Hourly verification budget used. `details.retryAfterSeconds`. |
| 400 | `REGISTRATION_PROOF_INVALID` | The proof is missing, wrong, expired, already used, or for another email. |
| 409 | `EMAIL_TAKEN` | An account already exists. |

Only verified institutional accounts can sign in or use protected endpoints; any other account (including one with a previously issued session cookie) gets 401.

`user` (own account only) has this shape:

```
{ id, displayName, email, contact?, createdAt, updatedAt }
```

## Ride objects

All ride endpoints below require a session.

**Public ride:** every signed-in student sees this.

```json
{
  "id": "…", "origin": { "key": "iiit-kottayam", "name": "IIIT Kottayam", "isCustom": false },
  "destination": { "key": "kottayam-railway-station", "name": "Kottayam Railway Station", "isCustom": false },
  "departureTime": "2026-12-20T04:00:00.000Z", "departureTimeIst": "2026-12-20T09:30:00+05:30",
  "arrivalTime": "…", "arrivalTimeIst": "…", "durationMinutes": 60,
  "capacity": 4, "occupancy": 2, "seatsLeft": 2,
  "status": "open | full | departed | cancelled",
  "notes": "string | null",
  "organizer": { "displayName": "…" },
  "fare": { "estimatedTotal": 300, "perPerson": 150, "perPersonIfYouJoin": 100 },
  "cancelledAt": "ISO | null",
  "viewer": { "isMember": false, "isOrganizer": false, "hasScheduleConflict": false },
  "createdAt": "…"
}
```

Field notes:

- `organizer` is `null` for a cancelled (empty) ride.
- `fare` values are `null` when there is no estimate:
  - `perPerson` is `null` for cancelled or empty rides.
  - `perPersonIfYouJoin` is only set for non-members of an `open` ride.
- `departed` only means the scheduled time has passed. The API never claims a ride was completed.

**Private ride:** for current members only, until estimated arrival + 24 h. It is the public ride plus:

```json
"private": {
  "pickupInstructions": "…",
  "members": [{ "id": "…", "displayName": "…", "contact": "…", "joinedAt": "…", "joinedAtIst": "…", "isOrganizer": true }],
  "activity": [{ "type": "created | joined | withdrew | promoted | cancelled", "at": "…", "atIst": "…",
                 "user": { "displayName": "…" }, "reason": "…", "isLate": true }],
  "cancellationReason": "string | null",
  "accessUntil": "…", "accessUntilIst": "…"
}
```

- `contact` appears only if the member has set one.
- `reason` appears only on withdrew and cancelled entries; `isLate` only on withdrew entries.
- The organizer is always `members[0]`.

Privacy guarantee: the access decision and the response are built from the **same** ride state, so a request made after a withdrawal has been saved never returns private data. This cannot take back information already returned, or a response already on its way, before the withdrawal.

## Rides

### `POST /rides` — create

Request body:

```json
{ "origin": "IIIT Kottayam", "destination": "Kottayam Railway Station",
  "departureTime": "2026-12-20T09:30:00+05:30", "durationMinutes": 60, "capacity": 4,
  "pickupInstructions": "Main gate", "notes": "optional", "estimatedFare": 300 }
```

- 201 `{ ride: <private ride>, warnings: string[] }`. `warnings` are non-blocking notices, e.g. about contact details in public text.
- 409 `SCHEDULE_CONFLICT` with `details: { conflictingRideId }`.

### `GET /rides` — browse or search

- **Browse:** no query. Returns `{ mode: "browse", windowEnd, rides: [<public ride>] }`: active rides in the next 7 days.
- **Search:** `?origin=…&destination=…&preferredTime=…&flexibility=30|60|120|240` (default 60). Returns `{ mode: "search", criteria: { …, windowStart, windowEnd }, rides: [<public ride>] }`: available rides only, closest departure first.

### `GET /rides/:id` — details

`{ ride, privateAccess: boolean }`. `ride` is the private ride if `privateAccess` is true, otherwise the public ride.

### `POST /rides/:id/join` — join (direct, no approval)

Exact request body:

```json
{ "acknowledgeCoordinationOnly": true }
```

The UI must show an explicit confirmation and only send this after the student ticks it:

> I understand that joining is a coordination commitment with other students, not a guaranteed taxi reservation.

Any other body (missing, `false`, `"true"`, extra fields) returns 400 `VALIDATION_ERROR` with `details.fields.acknowledgeCoordinationOnly`.

| Result | Response |
|---|---|
| Success | 200 `{ ride: <private ride>, privateAccess: true }` |
| Errors | 404 `RIDE_NOT_FOUND`, 409 `RIDE_CANCELLED`, 409 `RIDE_DEPARTED`, 409 `ALREADY_MEMBER`, 409 `RIDE_FULL`, 409 `SCHEDULE_CONFLICT` (`details.conflictingRideId`), 409 `RIDE_UNAVAILABLE` (lost a race, e.g. the last seat) |

A failed join changes nothing.

### `POST /rides/:id/leave` — withdraw

Request body:

```json
{ "reason": "My exam was rescheduled." }
```

`reason` is required: a non-blank string, at most 300 characters. Line breaks are allowed.

| Result | Response |
|---|---|
| Success | 200 `{ ride: <public ride>, privateAccess: false, withdrawal: { isLate: boolean } }` |
| Errors | 400 `VALIDATION_ERROR`, 404 `RIDE_NOT_FOUND`, 403 `NOT_A_MEMBER`, 409 `RIDE_CANCELLED`, 409 `RIDE_DEPARTED` (at or after departure), 409 `WITHDRAWAL_CONFLICT` (rare; retry) |

Behaviour:

- `isLate` is `true` when withdrawing 60 minutes or less before departure (exactly 60 counts as late). The server clock decides this at the moment of the write.
- If the organizer leaves, the earliest remaining member becomes organizer.
- If the last member leaves, the ride becomes `cancelled` with no members.
- There are no penalties, no refunds, and no removing other members.

## My Rides

### `GET /me/rides?view=upcoming|past`

Default view is `upcoming`. Returns:

```
{ view, rides: [ride] }
```

Each `ride` is private or public depending on whether access is still valid. Check `"private" in ride`.

- `upcoming`: departure in the future, soonest first.
- `past`: departure at or before now, most recent first.
- Only rides the student currently belongs to. Rides they left and cancelled rides are not listed; former-member history is not available yet.
- At most 100 rides.
- Any other `view`, or an unknown parameter, returns 400.
