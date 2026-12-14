# API contract

The single source of truth for how `web`, `api`, and `e2e` talk to each other.
Change this file in its own PR before changing the code on either side.

Sprint 1 covers meal and calorie logging for a single demo user (no login yet).
Sprint 3 adds the user profile (goal, fitness level, daily calorie goal, workout days)
for that same demo user. Adaptive workout plans are described at the end of this file.

## Errors

Every error response has the same shape, whatever the route:

```json
{"error":"VALIDATION_ERROR","message":"calories must be a number >= 0","requestId":"5f0c2a8e-3b1d-4c7e-9a52-1d2e3f4a5b6c"}
```

| `error` | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Bad query string, bad body, or body that isn't JSON |
| `NOT_FOUND` | 404 | No such meal, no saved profile, or no such route |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 10 kB |
| `INTERNAL_ERROR` | 500 | Anything else. The message is always `something went wrong`; details go to the server log only |
| `UPSTREAM_ERROR` | 502 | The workout plan provider failed or returned an invalid plan |
| `UNAVAILABLE` | 503 | Workout plans aren't configured on this server |

`requestId` is also sent back in the `X-Request-Id` header on every response, errors or not.
A client may send its own `X-Request-Id` (letters, digits, `-` and `_`, up to 64 characters);
otherwise the server makes one. Quote it when reporting a bug so the matching server log line can be found.

## Meal shape

| Field | Type | Notes |
|---|---|---|
| `id` | number | Set by the server |
| `name` | string | Required, e.g. `"Oatmeal with banana"` |
| `mealType` | string | `breakfast`, `lunch`, `dinner`, or `snack` |
| `calories` | number | Required, whole number ≥ 0 |
| `proteinG` | number | Grams, optional (default 0) |
| `carbsG` | number | Grams, optional (default 0) |
| `fatG` | number | Grams, optional (default 0) |
| `eatenAt` | string | ISO 8601 timestamp, defaults to now |

## GET /health

```http
GET /health
→ 200 {"status":"ok","db":"ok","version":"a1b2c3d","uptimeSec":3600}
```

## GET /meals

Meals for one day, oldest first. `date` defaults to today.

```http
GET /meals?date=2026-10-26
→ 200 [{"id":1,"name":"Oatmeal with banana","mealType":"breakfast","calories":350,"proteinG":12,"carbsG":60,"fatG":7,"eatenAt":"2026-10-26T08:00:00Z"}]
```

## POST /meals

```http
POST /meals
{"name":"Greek yogurt","mealType":"snack","calories":150,"proteinG":15,"carbsG":10,"fatG":4}
→ 201 {"id":4,"name":"Greek yogurt","mealType":"snack","calories":150,"proteinG":15,"carbsG":10,"fatG":4,"eatenAt":"2026-10-26T16:00:00Z"}
→ 400 {"error":"VALIDATION_ERROR","message":"calories must be a number >= 0","requestId":"..."}
```

## DELETE /meals/:id

```http
DELETE /meals/4
→ 204
→ 404 {"error":"NOT_FOUND","message":"meal 4 not found","requestId":"..."}
```

## Profile shape

| Field | Type | Notes |
|---|---|---|
| `goal` | string | `cut`, `maintain`, or `bulk` |
| `fitnessLevel` | string | `beginner`, `intermediate`, or `advanced` |
| `dailyCalorieGoal` | number | Whole number from 1000 to 6000 |
| `workoutDaysPerWeek` | number | Whole number from 0 to 7 |
| `updatedAt` | string | ISO 8601 timestamp, set by the server |

These are the same fields and limits as `web/lib/profile.ts`.

## GET /profile

The demo user's profile. 404 until one has been saved, so the web app can show
"set your goal" instead of made-up values.

```http
GET /profile
→ 200 {"goal":"cut","fitnessLevel":"intermediate","dailyCalorieGoal":2200,"workoutDaysPerWeek":4,"updatedAt":"2026-11-23T17:00:00Z"}
→ 404 {"error":"NOT_FOUND","message":"no profile saved yet","requestId":"..."}
```

## PUT /profile

Creates or replaces the whole profile. All four fields are required; unknown fields are ignored.

```http
PUT /profile
{"goal":"cut","fitnessLevel":"intermediate","dailyCalorieGoal":2200,"workoutDaysPerWeek":4}
→ 200 {"goal":"cut","fitnessLevel":"intermediate","dailyCalorieGoal":2200,"workoutDaysPerWeek":4,"updatedAt":"2026-11-23T17:00:00Z"}
→ 400 {"error":"VALIDATION_ERROR","message":"dailyCalorieGoal must be a whole number from 1000 to 6000","requestId":"..."}
```

## GET /summary/daily

Totals for one day. `goalCalories` is the profile's `dailyCalorieGoal`, or 2500 when no profile is saved.

```http
GET /summary/daily?date=2026-10-26
→ 200 {"date":"2026-10-26","calories":1150,"proteinG":87,"carbsG":136,"fatG":25,"goalCalories":2500,"remainingCalories":1350,"mealCount":3}
```

## GET /summary/weekly

Totals for the 7 days ending on `end`, oldest first. `end` defaults to today. Days are UTC, the same as
`/summary/daily`. `goalCalories` is the profile's `dailyCalorieGoal`, or 2500 when no profile is saved.
A day is `onTrack` when it has at least one meal and its calories are from 90% to 110% of `goalCalories`.
`days` always has exactly 7 entries, including days with no meals.

```http
GET /summary/weekly?end=2026-10-26
→ 200 {"end":"2026-10-26","goalCalories":2500,"daysOnTrack":0,"days":[
        {"date":"2026-10-20","calories":0,"proteinG":0,"carbsG":0,"fatG":0,"mealCount":0,"onTrack":false},
        ...
        {"date":"2026-10-26","calories":1150,"proteinG":87,"carbsG":136,"fatG":25,"mealCount":3,"onTrack":false}]}
→ 400 {"error":"VALIDATION_ERROR","message":"end must be a real date in YYYY-MM-DD format","requestId":"..."}
```

## Database

```sql
CREATE TABLE meals (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  calories INTEGER NOT NULL CHECK (calories >= 0),
  protein_g NUMERIC(6,1) NOT NULL DEFAULT 0,
  carbs_g NUMERIC(6,1) NOT NULL DEFAULT 0,
  fat_g NUMERIC(6,1) NOT NULL DEFAULT 0,
  eaten_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX meals_eaten_at_idx ON meals (eaten_at);

-- One row for the demo user until login exists. Then id becomes user_id.
CREATE TABLE profiles (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  goal TEXT NOT NULL CHECK (goal IN ('cut', 'maintain', 'bulk')),
  fitness_level TEXT NOT NULL CHECK (fitness_level IN ('beginner', 'intermediate', 'advanced')),
  daily_calorie_goal INTEGER NOT NULL CHECK (daily_calorie_goal BETWEEN 1000 AND 6000),
  workout_days_per_week INTEGER NOT NULL CHECK (workout_days_per_week BETWEEN 0 AND 7),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

The API returns camelCase (`proteinG`); the database uses snake_case (`protein_g`).

## Fake data

Keep these two files identical. The daily summary example above is the total of these three meals.

- `api/src/fixtures/meals.json`
- `web/lib/fixtures.ts`

## Adaptive workout plans (SCRUM-6)

The browser supplies the saved fitness profile and keeps its active plan and
check-ins in local storage, scoped to that browser. The API does not persist
this data. These endpoints use server-side OpenRouter credentials. DeepSeek
V4.1 Flash 1017 drafts plans through Mistral. Jev selects a review action from
a fixed list using the current plan and recent check-ins.

### POST /workouts/plan

Request a plan with `goal` (`cut`, `maintain`, or `bulk`), `fitnessLevel`
(`beginner`, `intermediate`, or `advanced`), `workoutDaysPerWeek` (integer
from 1 to 7), and optional `equipment` (`bodyweight`, `dumbbells`, or
`gym`, default `bodyweight`). Two more optional fields control the session:
`sessionMinutes` (`20`, `30`, `45`, or `60`, default `45`) caps the exercises
per session at 3, 4, 5, and 5 respectively, and `focus` (`balanced`,
`upper_body`, or `lower_body`, default `balanced`) biases sessions toward
that area while keeping at least one full-body or opposite-area session per
week when there are 2+ workout days. A saved profile with zero workout days does
not generate a plan.

Returns 200 with `sessions` and `source`. `source` is `ai` when the model
plan passed validation, or `fallback` when AI is not configured, the provider
fails, or its plan is invalid; the fallback is a deterministic plan built from
the profile's goal, level, equipment and days. `sessions` has exactly one entry per requested
workout day, in training order. Each session has a title and one to five
exercises. Each exercise has a name, 1 to 4 sets, and a short target such
as "8–12 reps" or "30 seconds".

The goal sets the allowed rep range: 10–20 reps for `cut`, 8–15 for
`maintain`, and 6–12 for `bulk`. Time targets are allowed for any goal. The
fitness level sets each session's total sets: 4–10 for `beginner`, 6–14 for
`intermediate`, and 8–18 for `advanced`, with 2 more at both ends for `bulk`
(at most 20). A model plan outside these limits is replaced by the fallback
plan. The session length is enforced the same way: a session with more
exercises than `maxExercisesPerSession` (3 for 20 minutes, 4 for 30, 5 for
45 and 60) is invalid. A review that changes volume keeps the rep range but may move outside the
set range.

```json
{"sessions":[{"title":"Full body","exercises":[{"name":"Bodyweight squat","sets":3,"target":"10–12 reps"},{"name":"Plank","sets":3,"target":"30 seconds"}]}],"source":"ai"}
```

### POST /workouts/review

Send the same top-level profile fields, the accepted `plan` in the shape
above, and up to 28 `checkIns` from the last four weeks. Each check-in
contains a UTC Monday `week` (YYYY-MM-DD), a one-based `session` index in the
accepted plan, and a `result` of `completed`, `too_easy`, `too_hard`,
`skipped`, or `schedule_conflict`. Each week/session pair must be unique.

Returns 200 with `action` and `plan`. The action is `keep_plan`,
`adjust_schedule`, `reduce_volume`, or `increase_volume`. For
`keep_plan`, `plan` is null. Otherwise it is a proposed replacement that
the user can accept. The saved profile determines the maximum number of
training days. Repeated schedule conflicts on the same session can remove
one day, down to a minimum of one. A lower-confidence recommendation
keeps the current plan. For `increase_volume`, the API sends the model exact
per-session set targets (+1 set on the lowest-set sessions) and retries once
when the returned plan is invalid. A session can hold at most 4 sets per allowed
exercise (12 for 20 minutes, 16 for 30, 20 otherwise); if every session is
already full, the plan is kept.

Both endpoints return a 400 for invalid input. `POST /workouts/review` also
returns 503 when workout AI is unconfigured and 502 when an upstream request or
response fails; `POST /workouts/plan` returns the fallback plan in those cases.
Errors use the API's standard `{error, message}` shape.
