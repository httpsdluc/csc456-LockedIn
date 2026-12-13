# e2e

Playwright UI tests for SCRUM-35.

- Owner: Atif Tausif

## Run the UI tests

```bash
cd e2e
npm install
npx playwright install chromium   # first time only
npm test                          # starts demo and API-mode web apps on ports 3100 and 3101
npm test -- profile               # only the profile checks on desktop and mobile
npm run pass-rate                 # prints the pass rate from results/results.json
```

- `BASE_URL=https://... npm test` runs against an already-running site instead of starting `../web`.
- `WEB_DIR=path/to/web` points at a different copy of the web app.
- Tests live in `tests/`. CI runs them in the `e2e` job and posts the pass rate to the run summary (metric xiii).
- The full suite runs 10 dashboard, 7 profile and 4 workouts scenarios on desktop and mobile Chromium (42 checks).
- Covers dashboard totals, progress, macros, meal rows, adding/deleting meals, and invalid-calorie feedback.
- On port 3100, dashboard and `profile.spec.ts` tests use demo mode (`NEXT_PUBLIC_API_URL` empty). Profile checks cover creating and editing a profile, reloading saved values, validation, and dashboard calorie calculations.
- On port 3101, `profile-api.spec.ts` uses a separate Next.js dev server with its own build directory (`.next-api`). Playwright intercepts GET and PUT requests to the test API to check first saves, stale data removal, and recovery from load and save errors. No backend or credentials are needed.
- On port 3102, `workouts.spec.ts` covers the Workouts page (plan generation, fallback notice, weekly review, a failed review that keeps the plan and check-ins) on its own dev server (`.next-workouts`), with `page.route` mocks, so no API or key is needed.
- External sites must use demo mode. Setting `BASE_URL` excludes the mocked API and Workouts projects.
- CI fails if the frontend is missing, runs the suite, publishes the pass rate even on test failures, and uploads JSON/HTML reports.
- Pass-rate reporting returns a failure for zero tests, failures, flaky tests, skipped tests, or runner errors, after writing the results and summary.
- Production heartbeat and API integration tests are separate from this UI suite.
