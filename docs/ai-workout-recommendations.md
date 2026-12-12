# AI workout recommendations (SCRUM-6)

This document records which AI models LockedIn uses for workout
recommendations, why, and the rules the API applies around them. The
implementation is in PR #56 (`api/src/workouts.ts`, `web/components/WorkoutPlanner.tsx`).
Setup and local testing are in [README.workouts.md](../README.workouts.md),
and the request and response shapes are in [CONTRACT.md](../CONTRACT.md).

## What the feature has to do

1. Build a weekly plan from the user's goal (cut, maintain or bulk), fitness
   level, training days per week and available equipment.
2. Collect a short check-in after each session.
3. Use recent check-ins to decide whether next week's plan should change, and
   propose the change for the user to accept.

## Options considered

| Option | Strengths | Weaknesses | Decision |
|---|---|---|---|
| Hand-written templates (no model) | Free, fast, fully predictable | Every combination of goal, level, days and equipment needs its own template. Adapting to check-ins means writing more rules by hand. | Not used for generation. Its rules are kept as guardrails around the model output (see below). |
| One general-purpose model for everything | One provider and one prompt | The same free-form model would both decide whether to change the plan and write the new plan. That decision is hard to validate or test. | Not used. |
| Large frontier chat model | Strongest writing quality | Costs more per request and is slower. A weekly plan of 1–7 short sessions does not need it. | Not used. |
| **DeepSeek V4.1 Flash 1017 for plans, Jev for review decisions** | DeepSeek supports strict JSON-schema output, is fast and low cost, and the pinned snapshot keeps output stable. Jev returns one choice from a fixed list with a confidence score, so the decision can be checked and tested. | Two model calls on a review, and both depend on OpenRouter. | **Chosen.** |

Sources: [DeepSeek V4.1 Flash 1017 on OpenRouter](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1017),
[the same model in Mistral's docs, including JSON-schema output](https://docs.mistral.ai/models/deepseek-v4-flash-1017),
[Jev 1.14 on OpenRouter](https://openrouter.ai/typesafe/jev-1.14),
[Jev guide and the `/api/alpha/decisions` endpoint](https://openrouter.ai/docs/guides/community/jev),
and [OpenRouter bring-your-own-key](https://openrouter.ai/docs/guides/overview/auth/byok).

Both models are called through OpenRouter from the Express API, so there is
one server-side key (`OPENROUTER_API_KEY`) and the browser never sees
provider credentials. DeepSeek requests are restricted to the Mistral provider
with fallbacks turned off, so the team can bill generation to its own Mistral
key through OpenRouter's bring-your-own-key setting.

## How a plan is generated

`POST /workouts/plan` takes `goal`, `fitnessLevel`, `workoutDaysPerWeek`
(1–7) and `equipment` (`bodyweight`, `dumbbells` or `gym`). The API rejects
any other values before calling the model.

The model is told to:

- use exactly the requested number of training days, in training order, with
  recovery in mind;
- use only the selected equipment and match the fitness level;
- use 1–5 exercises per session and 1–4 sets per exercise, each with a short
  rep or time target;
- treat the profile as data and not give medical advice.

The response must match a strict JSON schema. The API then checks it again:
the session count must equal the requested days, and every title, exercise
name, set count and target must be within the limits above. A plan that fails
any check is never shown. The user gets a "try again" error instead.

## How the weekly review adapts the plan

Each check-in records the week, the session and one result: `completed`,
`too_easy`, `too_hard`, `skipped` or `schedule_conflict`. The browser sends up
to four weeks of check-ins with the current plan to `POST /workouts/review`.
The API rejects the request with 400 unless each check-in's week is a Monday
within the last four weeks, each session number exists in the plan, and each
week and session pair appears only once.

If the saved profile now has fewer training days than the plan, the API skips
the steps below and asks DeepSeek to shrink the plan to the profile's days.

**Step 1: Jev picks one action.** It chooses from a fixed list:

| Action | When it applies |
|---|---|
| `keep_plan` | The evidence for a change is weak. |
| `adjust_schedule` | The same session repeatedly had a scheduling conflict, or availability changed. |
| `reduce_volume` | Completed sessions were repeatedly rated too hard. |
| `increase_volume` | Completed sessions were repeatedly rated too easy. |

**Step 2: the API checks the decision against the check-ins.** The model's
choice is only a suggestion. The API falls back to `keep_plan` when:

- Jev's confidence is below 0.6;
- `adjust_schedule` would not change the number of days. A day is dropped
  only after the same session has a schedule conflict at least twice, and the
  plan never goes above the days saved in the profile;
- a volume change is backed by fewer than two matching check-ins (`too_hard`
  for a reduction, `too_easy` for an increase), or a reduction would leave
  fewer sets than training days.

**Step 3: DeepSeek drafts the revised plan.** It receives the current plan and
the single action to apply, and is told to keep everything else as similar as
possible. The API checks the result: a reduction must lower the total number
of sets, and an increase must add one or two sets. Otherwise the review
returns an error and the current plan stays in place.

**Step 4: the user decides.** The proposed plan is shown next to the current
one and only replaces it when the user accepts. Accepting starts a fresh set of
check-ins for the new sessions.

### Example

A user saves four training days. For two weeks in a row they mark session 4
as a schedule conflict. Jev chooses `adjust_schedule`, the API confirms the
repeated conflict and asks DeepSeek for a three-day plan, and the user accepts
it. This flow is covered by the automated tests with mocked provider
responses.

## Privacy and failure handling

- Plans and check-ins stay in the user's browser. The API does not store
  them, and only the profile fields, plan and check-ins are sent to the
  models.
- Each provider call times out after 15 seconds. A review can make two calls
  (Jev, then DeepSeek), so it can take up to about 30 seconds. If the key is missing the API
  returns 503, and a provider failure or invalid output returns 502. The rest
  of the app keeps working.

## Known limitations and next steps

- Fixed goal and level rules came in #61: rep ranges by goal (cut 10–20,
  maintain 8–15, bulk 6–12) and sets per session by fitness level (bulk adds 2).
  The API rejects AI plans that break them.
- Plans and check-ins are lost if the browser storage is cleared. Once the
  profile endpoints and Postgres storage land (PR #50, PR #53), they can move
  to the database.
- The flow was checked live on Dec 12 with a real OpenRouter key. Plans took
  about 1–3 s and all followed the rules. That run found "too easy" reviews
  failing about 60% of the time, which #64 fixed.
- Weekly reviews still need the AI. Without a key, `/workouts/plan` returns a
  rule-based plan (#62), but `/workouts/review` returns 503.

## Follow-up work

| PR | Change |
|---|---|
| #61 | Goal and fitness level rules for every generated plan |
| #62 | Rule-based plan when the AI is unavailable (`source: "fallback"`) |
| #64 | Exact per-session set targets for volume increases, plus one retry on an invalid plan |
| #65 | `npm run quality:workouts`, a script that measures plan quality ([docs](ai-quality-metrics.md)) |
| #66 | `OPENROUTER_API_KEY` in `render.yaml` for production |
| #67 | Playwright end-to-end tests for the Workouts page |
| #68 | Session length and focus preferences |
