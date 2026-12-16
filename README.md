# CampusLoop
Campus co-traveller discovery and coordination platform for IIIT Kottayam students.

## Running locally

1. `npm --prefix server install` and `npm --prefix client install`.
2. Copy `server/.env.example` to `server/.env` and fill in every placeholder:
   - `JWT_SECRET` and a **different** `OTP_SECRET`.
   - `MONGODB_URI`, pointing at a **fresh** database name for the verified application. The old development database is never migrated or deleted.
   - The `SMTP_*` and `MAIL_FROM_NAME` settings used to send verification codes.

   The server refuses to start while any of these is missing or invalid.
3. `npm --prefix server run dev` (or `start`), then `npm --prefix client run dev`, and open http://localhost:5173.

Registration needs an `@iiitkottayam.ac.in` address: a 6-digit code is emailed to it. See `docs/API.md`.

## Reviewer demo (no email, no real database)

```
npm --prefix server run demo
npm --prefix client run demo
```

Then open http://127.0.0.1:5173 and use the "Local demo accounts" panel on the sign-in page.
- The demo uses an in-memory database, per-run secrets and three fictional students.
- Everything is bound to 127.0.0.1, and the demo refuses to run with `NODE_ENV=production`.
- The first run downloads a MongoDB binary.
- Do not expose the dev server (for example with `--host`) while the demo is running.

## Tests

```
npm --prefix server test
npm --prefix client test
```

Server tests use an in-memory MongoDB and a fake mailer, so they never touch a real database or send email.
