# api

Express + TypeScript backend.

- Owner: Arsenii Chan (backend)
- Endpoints: see [CONTRACT.md](../CONTRACT.md)
- Fake data: `src/fixtures/meals.json`

## Run it

Needs Node 20.10 or newer.

```bash
cd api
npm ci          # use ci, not install, so you get the exact locked versions
npm run dev     # http://localhost:3001, restarts on save
```

Then try:

```bash
curl localhost:3001/health
curl "localhost:3001/meals?date=2026-10-26"
curl "localhost:3001/summary/daily?date=2026-10-26"
curl -X POST localhost:3001/meals -H "Content-Type: application/json" \
  -d '{"name":"Greek yogurt","mealType":"snack","calories":150,"proteinG":15}'
curl localhost:3001/profile      # 404 until you save one
curl -X PUT localhost:3001/profile -H "Content-Type: application/json" \
  -d '{"goal":"cut","fitnessLevel":"intermediate","dailyCalorieGoal":2200,"workoutDaysPerWeek":4}'
```

The three fake meals are dated 2026-10-26, so pass `?date=2026-10-26` to see them on any other day.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Runs `src/server.ts` with reload on save |
| `npm run lint` | ESLint (also runs in CI on every PR) |
| `npm test` | Type check, then all tests with a coverage report (fails under 80%) |
| `npm run build` | Compiles to `dist/` |
| `npm start` | Runs the compiled build (what the server should run) |
| `npm run db:slowest` | Slowest queries by mean time (needs `DATABASE_URL` and `pg_stat_statements`). `-- --reset` starts a new window, `-- --json` for raw output. |

The coverage report prints in the terminal and in the CI log for every PR. An HTML version lands in `coverage/index.html`.

## Environment variables

| Name | Default | What |
|---|---|---|
| `PORT` | `3001` | Port to listen on. 3001 so it doesn't clash with Next.js on 3000. |
| `GIT_SHA` | `dev` | Commit being run. `/health` reports the first 7 characters so we can tell which deploy is live. On Render this falls back to `RENDER_GIT_COMMIT`, so it doesn't need setting. |
| `CORS_ORIGIN` | `*` | Which site may call the API from a browser. Production sets it to `https://lockedin-sage.vercel.app` in `render.yaml`. One origin only, so Vercel preview URLs can't call the production API. |
| `SEED_FIXTURES` | `true` | Set to `false` to start with no meals. With Postgres, the sample meals are only added when the table is empty. |
| `DATABASE_URL` | unset | Postgres connection string. When set, meals and the profile are stored in Postgres (tables from CONTRACT.md, created on startup). When unset, they live in memory. |
| `TEST_DATABASE_URL` | unset | Postgres for `npm test`. Each run uses its own schema and drops it after. Without it the Postgres tests are skipped. CI always sets it. |
| `OPENROUTER_API_KEY` | unset | Key for AI workout plans. Unset means `/workouts/plan` returns the rule-based plan and `/workouts/review` returns 503. Set it in your shell locally and in the Render dashboard in production. Never commit it. |

## Code layout

| File | What |
|---|---|
| `src/app.ts` | Routes. `createApp()` builds the app without starting a server, which is what the tests use. |
| `src/server.ts` | Reads env vars and starts listening. Nothing else. |
| `src/store.ts` | `MealStore` interface plus the in-memory version. |
| `src/pg-store.ts` | Postgres version of `MealStore`, used when `DATABASE_URL` is set. Also builds the connection pool both stores share. |
| `src/pg-profile-store.ts` | Postgres version of `ProfileStore`, used when `DATABASE_URL` is set. |
| `scripts/slowest-queries.mjs` | `npm run db:slowest`: slowest queries by mean time from `pg_stat_statements` (metric xiv). |
| `src/validation.ts` | Checks POST bodies and fills in defaults. |
| `src/dates.ts` | Turns `?date=YYYY-MM-DD` into a UTC day range. |
| `src/fixtures.ts` | Loads `meals.json` and validates it on startup. |
| `src/profile-store.ts` | `ProfileStore` interface plus the in-memory version. |
| `src/request-log.ts` | Request ids and the per-request log line. |
| `src/logger.ts` | JSON line logger. |

## Logs

One JSON line per request (`requestId`, `method`, `path`, `status`, `durationMs`), plus one `unhandled error` line with the stack for every 500. Query strings and bodies are never logged. Every response carries `X-Request-Id`, and error bodies include it as `requestId`, so a bug report can be matched to its log line in the Render dashboard.

## Known limits (on purpose for Sprint 1)

- **Calories above about 2.1 billion** pass validation but don't fit the `INTEGER` column, so Postgres returns a 500. Needs a max in CONTRACT.md first.
- **TLS doesn't verify the certificate.** Hosted Postgres connections are encrypted with `rejectUnauthorized: false`, so we don't have to bundle each host's CA certificate. Local hosts (`localhost`, `127.0.0.1`, sockets, names with no dot like `db`) use no TLS. Add `?sslmode=disable` or `?sslmode=require` to the URL to override either way.
- **Seeding assumes one instance.** If two API instances start on an empty table at the same time, both can add the sample meals.
- **Days are UTC.** A meal at 9pm in New York lands on the next day's list. Fix when user profiles add a timezone.
- **One demo user, no auth.** Same as CONTRACT.md.
- **The profile lives in memory without `DATABASE_URL`.** Until it's saved, `/summary/daily` uses a goal of 2500.

## Deploy

Live at **https://csc456-lockedin.onrender.com** (try `/health`). Hosted on Render's free plan, set up by [`render.yaml`](../render.yaml) at the repo root. Every merge to `main` redeploys automatically, and Render checks `/health` before switching traffic to the new version.

- The free plan sleeps after about 15 minutes with no requests, and the first request after that takes 30 to 60 seconds. The uptime monitor (#16) pings `/health` often enough to keep it awake.
- Uptime and response times: [status page](https://stats.uptimerobot.com/duQAuQ575n) (UptimeRobot checks every 5 minutes).
- To see which commit is live: `curl <api-url>/health` and compare `version` to `git log`.
