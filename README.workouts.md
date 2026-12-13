# Adaptive Workouts

The Workouts page adds weekly workout plans to LockedIn. It uses the saved
profile’s fitness goal, fitness level, and training days, plus the equipment
selected on the Workouts page. The dashboard, meal logging, and profile retain
their existing routes and behavior.

## What changed

- `POST /workouts/plan` uses DeepSeek V4.1 Flash 1017 through OpenRouter’s
  Mistral endpoint. The Express API validates the returned plan before
  displaying it.
- The goal sets the rep range (cut 10–20, maintain 8–15, bulk 6–12) and the
  fitness level sets the total sets per session, with extra volume for a
  bulk. The API sends these rules to the model and rejects any plan that
  breaks them.
- The Workouts page lets users pick a session length (20/30/45/60 minutes,
  which caps exercises per session at 3/4/5/5) and a focus (balanced, upper
  body, or lower body). Both are sent with plan and review requests and are
  optional with backward-compatible defaults.
- The Workouts page saves the active plan and weekly session check-ins in
  browser storage. Users can record completion, difficulty, skips, or
  scheduling conflicts.
- `POST /workouts/review` sends the current plan and up to four calendar weeks
  of check-ins to Jev. Jev chooses whether to keep the plan, change the
  schedule, or adjust training volume. The API checks the recommendation
  before asking DeepSeek to draft a replacement. Users review and accept the
  proposed plan before it takes effect.
- When increasing volume, the API sends the model exact per-session set targets and retries once if the drafted plan misses them.
- If the saved profile now has fewer training days than the plan, the review
  shrinks the plan to the profile's days without asking Jev.
- `POST /workouts/plan` falls back to a deterministic, rule-based plan when
  the AI is not configured, the provider fails, or its plan is invalid. The
  response includes `"source": "ai"` or `"source": "fallback"` so the page can
  say which one it shows. The fallback uses only the selected equipment, rotates
  full-body, upper-body and lower-body sessions, and passes the same rep and set
  rules as the model.
- Each provider call times out after 15 seconds. A review makes one call to
  decide, then one to revise the plan. When the decision is `increase_volume`,
  an invalid revised plan gets one retry, so a review can take up to about
  45 seconds, and the page says so. Nothing else is retried.
- **Start a new plan** generates a replacement, for example after changing
  the goal, training days or equipment. It replaces the current plan and its
  check-ins.
- Accepting a replacement starts a fresh set of check-ins for its sessions.
  Plans and check-ins are scoped to the current browser.

The request and response shapes are in [CONTRACT.md](CONTRACT.md).

## Run locally

1. Run `npm ci` in both `api/` and `web/`.
2. In the API shell, set `OPENROUTER_API_KEY` in the environment and run
   `npm run dev` from `api/`. The default port is 3001.
3. To use your own Mistral credits, add your Mistral provider key in
   [OpenRouter’s workspace BYOK settings](https://openrouter.ai/settings/integrations).
   The API routes workout generation to Mistral. Jev is billed to the
   OpenRouter account. To require your own Mistral key, disable shared
   capacity fallback for the model in the BYOK settings.
4. In `web/`, set `NEXT_PUBLIC_API_URL=http://localhost:3001` in
   `.env.local`, then run `npm run dev`.
5. Open `/profile`, save a profile with at least one training day, and open
   `/workouts`. Select equipment and generate a plan. Record check-ins and
   select **Review my week** to request an adaptation.

Use a spend-limited OpenRouter key for a demo. Keep OpenRouter credentials in
the API environment. The frontend only needs the LockedIn API URL.

## Verify the flow

Run `npm test` in `api/` and `web/`. The workout tests mock provider
responses and cover generation, check-in persistence, invalid responses,
and adapting a four-day plan to three days after recurring schedule
conflicts. The UI test also verifies that the active plan changes only when
the user accepts the proposal. These tests run without provider credentials.

When the API has no AI key, `POST /workouts/review` returns 503 and the
workouts page shows a friendly status note instead of an error; plans saved
from the fallback generator carry a "Standard plan" label on the current
plan.
