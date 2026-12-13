# metrics

Scripts that collect sprint report numbers (PRs, reviews, reviews per PR).

- Owner: Diana

## error-counts.mjs (#20)

Counts errors by type for the sprint report.

- **Build errors:** reads the logs of every failed GitHub Actions job in the window and counts TypeScript errors (by code), ESLint errors, unit test failures, Playwright failures and flaky tests, and npm errors (by code). A failed job with none of those counts as "Step failed: <step>", so every failure shows up.
- **Service errors:** pass the API log with `--service-log`. Download it from the Render dashboard (service > Logs). It counts JSON request logs by HTTP status and unhandled errors by name, plus plain stack traces (`TypeError`, ...) and dropped Postgres connections.

```bash
node scripts/metrics/error-counts.mjs --since 2026-11-24 --until 2026-12-07 --service-log render.log
node scripts/metrics/error-counts.mjs --json            # raw output, last 14 days
node --test scripts/metrics/error-counts.test.mjs       # tests, no network needed
```

Needs the GitHub CLI (`gh auth login`). GitHub keeps job logs for 90 days; older failures still count, as "Step failed".
