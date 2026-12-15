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
