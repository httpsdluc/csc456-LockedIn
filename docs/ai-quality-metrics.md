# Workout plan quality metrics

`api/scripts/workout-quality.ts` samples `POST /workouts/plan` on a running API,
checks every plan against the training rules in `CONTRACT.md`, and prints a
report. With `--reviews` it also drives `POST /workouts/review` through fixed
scenarios and compares the returned action with the expected one.

The script talks to the API over HTTP only. The API holds its own
`OPENROUTER_API_KEY`; the script never reads, needs, or prints a key.

## Running it

Start the API with the key in your shell environment, in one terminal:

```sh
cd api
OPENROUTER_API_KEY=... npm run dev
```

Then, in another terminal:

```sh
cd api
npm run quality:workouts -- --reviews
```

Flags:

| Flag | Default | Meaning |
| --- | --- | --- |
| `--base-url <url>` | `http://localhost:3001` | API to sample. |
| `--samples <n>` | `9` | How many plans to request, in a fixed order across goal, level, equipment, and 2–5 workout days. |
| `--reviews` | off | Run the review scenarios against the first AI plan received. |
| `--json` | off | Print raw JSON instead of the markdown report. |

Requests run one at a time with a 40 s timeout. Exit code is 0 normally and 1
when the API cannot be reached or the flags are invalid.

## Reading the numbers

- **AI plans** — share of responses with `source: "ai"`. A low share means the
  model is failing validation and users are getting the fallback plan.
- **AI plans passing all rules** — of the AI plans, how many had zero violations.
  This is the main quality signal: the API replaces an invalid plan with the
  fallback, so a violation here means a rule the API does not enforce.
- **All plans passing** — includes the fallback plans, which are deterministic
  and should always pass; anything below 100% is usually a bug in the API rules.
- **Latency p50 / p95 / max** — end-to-end response time for the plan requests.
- **Request errors** — non-200 responses. 502 means the upstream provider failed;
  400 means the profile the script sent was rejected.
- **Review scenarios** — five scripts of check-ins with a known expected action
  (three too easy → `increase_volume`, everything completed → `keep_plan`, two
  too hard → `reduce_volume`, the same session conflicted in two weeks →
  `adjust_schedule`, one too hard → `keep_plan`). A mismatch is either a prompt
  weakness or a low-confidence decision that fell back to `keep_plan`.

Failing plans are listed below the summary with the exact rules they broke.

The markdown table is a snapshot, not a threshold: read it per branch by running
`--samples 18` before and after a prompt change.

## Secrets

`OPENROUTER_API_KEY` belongs in the environment of the process that starts the
API; the API does not read `.env` files. Never commit a key, and never paste one
into an issue, a PR, or a report from this script.

## First measurement (Dec 12)

`--samples 9 --reviews` against a local API with a real key (note: the first 9
samples are `bodyweight` only, as `equipment` cycles every 9 samples):

| Branch | AI plans passing all rules | Review scenarios matching | Plan latency p50 / p95 |
| --- | --- | --- | --- |
| Fallback plan (#62) | 9/9 | 4/5: "three sessions too easy" returned 502 | 1230 / 1717 ms |
| Reliable volume increases (#64) | 9/9 | 5/5 | 1262 / 2770 ms |

On #62 the "too easy" scenario failed 3 of 5 times. On #64 it passed 5 of 5,
and every scenario passed in all 5 runs.
