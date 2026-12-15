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
