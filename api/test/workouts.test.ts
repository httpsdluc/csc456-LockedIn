import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./helpers.js";

const profile = { goal: "maintain", fitnessLevel: "beginner", workoutDaysPerWeek: 4 };
const exercise = { name: "Squat", sets: 2, target: "8 reps" };
const makePlan = (days: number, sets = 3, target = exercise.target, count = 2) => ({
  sessions: Array.from({ length: days }, (_, i) => ({
    title: `Strength ${i + 1}`,
    exercises: Array.from({ length: count }, (_, j) =>
      j === 0 ? { ...exercise, sets, target } : { name: `Hold ${j}`, sets, target: "30 seconds" }),
  })),
});
const plan = makePlan(4);
const checkIns = ["2026-10-19", "2026-10-26"].map((week) => ({
  week, session: 4, result: "schedule_conflict",
}));
const review = { ...profile, plan, checkIns };
const invalidPlan = { sessions: [null] };
const app = () => buildApp({ openRouterApiKey: "test-key" }).app;
const completion = (output: unknown) => Response.json({
  choices: [{ message: { content: JSON.stringify(output) } }],
});
const decision = (choice: string, confidence = 0.9) => Response.json({
  answers: { adaptation: { type: "choice", choice, confidence } },
});
const stubFetch = () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const planWithTotals = (totals: number[]) => ({
  sessions: totals.map((total, i) => ({
    title: `Strength ${i + 1}`,
    exercises: [
      { ...exercise, sets: Math.ceil(total / 2) },
      { ...exercise, name: "Hold", sets: total - Math.ceil(total / 2), target: "30 seconds" },
    ],
  })),
});
const tooEasy = checkIns.map((entry) => ({ ...entry, result: "too_easy" }));

afterEach(() => vi.unstubAllGlobals());

describe("workout plans", () => {
  it("drafts and validates a personalized plan through Mistral", async () => {
    const fetch = stubFetch().mockResolvedValueOnce(completion(plan));
    const res = await request(app()).post("/workouts/plan").send(profile);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...plan, source: "ai" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer test-key" });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "deepseek/deepseek-v4.1-flash-1017",
      provider: { only: ["mistral"], allow_fallbacks: false },
      response_format: { type: "json_schema" },
    });
    expect(JSON.parse(JSON.parse(String(init?.body)).messages[1].content).profile)
      .toEqual({ ...profile, equipment: "bodyweight", sessionMinutes: 45, focus: "balanced" });
    expect(JSON.parse(JSON.parse(String(init?.body)).messages[1].content).rules)
      .toEqual({ repRange: [8, 15], setsPerSession: [4, 10], maxExercisesPerSession: 5 });
  });

  it.each([
    [{ goal: "cut", fitnessLevel: "beginner" }, { repRange: [10, 20], setsPerSession: [4, 10], maxExercisesPerSession: 5 }, 2],
    [{ goal: "bulk", fitnessLevel: "intermediate" }, { repRange: [6, 12], setsPerSession: [8, 16], maxExercisesPerSession: 5 }, 3],
    [{ goal: "bulk", fitnessLevel: "advanced" }, { repRange: [6, 12], setsPerSession: [10, 20], maxExercisesPerSession: 5 }, 4],
  ])("sends goal and level rules to the model %#", async (fields, rules, count) => {
    const fetch = stubFetch().mockResolvedValueOnce(completion(makePlan(4, 3, "10 reps", count)));
    expect((await request(app()).post("/workouts/plan").send({ ...profile, ...fields })).status).toBe(200);
    expect(JSON.parse(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).messages[1].content).rules).toEqual(rules);
  });

  it.each([[20, 3], [30, 4], [45, 5], [60, 5]] as const)(
    "caps exercises per session by the session length %#", async (sessionMinutes, cap) => {
      const fetch = stubFetch().mockResolvedValueOnce(completion(makePlan(4, 3, "10 reps", cap)));
      expect((await request(app()).post("/workouts/plan")
        .send({ ...profile, fitnessLevel: "advanced", sessionMinutes })).status).toBe(200);
      expect(JSON.parse(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).messages[1].content).rules)
        .toEqual({ repRange: [8, 15], setsPerSession: [8, 18], maxExercisesPerSession: cap });
    });

  it.each([
    ["too few sets for the level", makePlan(4, 1)],
    ["too many sets for the level", makePlan(4, 3, exercise.target, 4)],
    ["reps outside the goal range", makePlan(4, 3, "3–5 reps")],
    ["a rep range that ends outside the goal range", makePlan(4, 3, "12–20 reps")],
  ])("falls back when the model plan has %s", async (_, output) => {
    stubFetch().mockResolvedValueOnce(completion(output));
    const res = await request(app()).post("/workouts/plan").send(profile);
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
  });

  it("falls back when a session has more exercises than the session length allows", async () => {
    stubFetch().mockResolvedValueOnce(completion(makePlan(4, 2, exercise.target, 4)));
    const res = await request(app()).post("/workouts/plan").send({ ...profile, sessionMinutes: 20 });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
  });

  it.each([{}, { ...profile, workoutDaysPerWeek: 0 }, { ...profile, equipment: "pool" },
    { ...profile, fitnessLevel: "new" }, { ...profile, sessionMinutes: 25 },
    { ...profile, sessionMinutes: "45" }, { ...profile, focus: "arms" }, { ...profile, focus: 5 },
    null])("rejects invalid profiles %#", async (body) => {
    expect((await request(app()).post("/workouts/plan").send(body ?? "null")).status).toBe(400);
  });

  it("returns a fallback plan when AI is unconfigured", async () => {
    const { app: unconfigured } = buildApp();
    const res = await request(unconfigured).post("/workouts/plan").send(profile);
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
    expect(res.body.sessions).toHaveLength(profile.workoutDaysPerWeek);
    expect((await request(unconfigured).post("/workouts/review").send(review)).status).toBe(503);
  });

  it("puts the request id on workout errors, like every other error (#26)", async () => {
    const invalid = await request(app()).post("/workouts/plan").set("X-Request-Id", "workout-test-1").send({});
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "VALIDATION_ERROR", message: expect.any(String), requestId: "workout-test-1" });

    const unavailable = await request(buildApp().app).post("/workouts/review").send(review);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.requestId).toBe(unavailable.headers["x-request-id"]);
  });

  const goals = ["cut", "maintain", "bulk"] as const;
  const levels = ["beginner", "intermediate", "advanced"] as const;
  const equipment = ["bodyweight", "dumbbells", "gym"] as const;
  const sessionOptions = [20, 30, 45, 60] as const;
  const focusOptions = ["balanced", "upper_body", "lower_body"] as const;
  const repLimits = { cut: [10, 20], maintain: [8, 15], bulk: [6, 12] } as const;
  const setLimits = { beginner: [4, 10], intermediate: [6, 14], advanced: [8, 18] } as const;
  const exerciseCaps = { 20: 3, 30: 4, 45: 5, 60: 5 } as const;
  const focusRotations = {
    balanced: ["Full body", "Upper body", "Lower body"],
    upper_body: ["Upper body", "Full body"],
    lower_body: ["Lower body", "Full body"],
  } as const;
  const combos = goals.flatMap((goal) => levels.flatMap((fitnessLevel) => equipment.flatMap((equip) =>
    sessionOptions.flatMap((sessionMinutes) => focusOptions.map((focus) =>
      ({ goal, fitnessLevel, equipment: equip, sessionMinutes, focus }))))));

  it.each(combos)("builds a fallback plan that follows the rules %#", async (body) => {
    const { app: unconfigured } = buildApp();
    for (let workoutDaysPerWeek = 1; workoutDaysPerWeek <= 7; workoutDaysPerWeek++) {
      const res = await request(unconfigured).post("/workouts/plan").send({ ...body, workoutDaysPerWeek });
      expect(res.status).toBe(200);
      expect(res.body.source).toBe("fallback");
      expect(res.body.sessions).toHaveLength(workoutDaysPerWeek);
      const bulk = body.goal === "bulk" ? 2 : 0;
      const [minSets, maxSets] = setLimits[body.fitnessLevel];
      const [minReps, maxReps] = repLimits[body.goal];
      const rotation = focusRotations[body.focus];
      res.body.sessions.forEach((session: { title: string; exercises: { sets: number; target: string }[] }, index: number) => {
        expect(session.title).toBe(`Day ${index + 1}: ${rotation[index % rotation.length]}`);
        expect(session.exercises.length).toBeGreaterThanOrEqual(1);
        expect(session.exercises.length).toBeLessThanOrEqual(exerciseCaps[body.sessionMinutes]);
        const total = session.exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
        expect(total).toBeGreaterThanOrEqual(minSets + bulk);
        expect(total).toBeLessThanOrEqual(Math.min(maxSets + bulk, 20));
        for (const exercise of session.exercises) {
          expect(exercise.sets).toBeGreaterThanOrEqual(1);
          expect(exercise.sets).toBeLessThanOrEqual(4);
          expect(exercise.target).toBe(`${minReps}–${maxReps} reps`);
        }
      });
    }
  });

  it.each([
    {},
    { sessions: [] },
    makePlan(3),
    { sessions: [null, ...plan.sessions.slice(1)] },
    { sessions: [{ title: "Strength", exercises: [] }, ...plan.sessions.slice(1)] },
    { sessions: [{ title: "", exercises: [exercise] }, ...plan.sessions.slice(1)] },
    { sessions: [{ title: "Strength", exercises: [null] }, ...plan.sessions.slice(1)] },
    { sessions: [{ title: "Strength", exercises: [{ ...exercise, name: "" }] }, ...plan.sessions.slice(1)] },
    makePlan(4, 12),
    { sessions: [{ title: "Strength", exercises: [{ ...exercise, target: "" }] }, ...plan.sessions.slice(1)] },
  ])("falls back on malformed model output %#", async (output) => {
    stubFetch().mockResolvedValueOnce(completion(output));
    const res = await request(app()).post("/workouts/plan").send(profile);
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
  });

  it.each([Response.json({}), new Response(null, { status: 429 })])(
    "falls back on upstream errors %#", async (response) => {
      stubFetch().mockResolvedValueOnce(response);
      const res = await request(app()).post("/workouts/plan").send(profile);
      expect(res.status).toBe(200);
      expect(res.body.source).toBe("fallback");
    },
  );
});

describe("workout review", () => {
  it("uses Jev and drafts a three-day proposal after repeated conflicts", async () => {
    const revised = makePlan(3);
    const fetch = stubFetch()
      .mockResolvedValueOnce(decision("adjust_schedule"))
      .mockResolvedValueOnce(completion(revised));

    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: [...checkIns].reverse() });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ action: "adjust_schedule", plan: revised });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "typesafe/jev-1.14",
      state: { plan, checkIns },
    });
  });

  it.each([
    [decision("keep_plan"), checkIns],
    [decision("adjust_schedule", 0.25), checkIns],
    [decision("adjust_schedule"), checkIns.slice(0, 1)],
    [decision("increase_volume"), checkIns],
    [decision("reduce_volume"), [{ ...checkIns[0]!, result: "too_hard" }, checkIns[1]!]],
  ])("retains the plan without regenerating when evidence does not support a change %#",
    async (response, history) => {
      const fetch = stubFetch().mockResolvedValueOnce(response);
      const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: history });
      expect(res.body).toEqual({ action: "keep_plan", plan: null });
      expect(fetch).toHaveBeenCalledTimes(1);
    });

  it.each([
    ["reduce_volume", "too_hard", makePlan(4, 1), 200],
    ["reduce_volume", "too_hard", plan, 502],
    ["increase_volume", "too_easy", makePlan(4, 3), 502],
  ] as const)("validates a %s proposal against the current set count", async (action, result, revision, status) => {
    // Only increase_volume retries an invalid output, so it gets the same revision twice.
    stubFetch().mockResolvedValueOnce(decision(action))
      .mockResolvedValueOnce(completion(revision))
      .mockResolvedValueOnce(completion(revision));
    const history = checkIns.map((entry) => ({ ...entry, result }));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: history });
    expect(res.status).toBe(status);
  });

  it("sends exact per-session set targets when increasing volume", async () => {
    const revised = planWithTotals([7, 7, 6, 6]);
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"))
      .mockResolvedValueOnce(completion(revised));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: tooEasy });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ action: "increase_volume", plan: revised });
    expect(JSON.parse(JSON.parse(String(fetch.mock.calls[1]![1]?.body)).messages[1].content).rules.sessionSets)
      .toEqual([7, 7, 6, 6]);
  });

  it("targets the lowest-set sessions first when increasing volume", async () => {
    const current = planWithTotals([8, 6, 6, 6]);
    const revised = planWithTotals([8, 7, 7, 6]);
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"))
      .mockResolvedValueOnce(completion(revised));
    const res = await request(app()).post("/workouts/review").send({ ...review, plan: current, checkIns: tooEasy });
    expect(res.status).toBe(200);
    expect(JSON.parse(JSON.parse(String(fetch.mock.calls[1]![1]?.body)).messages[1].content).rules.sessionSets)
      .toEqual([8, 7, 7, 6]);
  });

  it("accepts a valid plan on the second attempt after an invalid one", async () => {
    const revised = planWithTotals([7, 7, 6, 6]);
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"))
      .mockResolvedValueOnce(completion(planWithTotals([7, 7, 7, 6])))
      .mockResolvedValueOnce(completion(revised));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: tooEasy });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ action: "increase_volume", plan: revised });
    expect(fetch).toHaveBeenCalledTimes(3);
    const retry = JSON.parse(String(fetch.mock.calls[2]![1]?.body));
    expect(retry.messages.at(-1).content).toContain("Previous session totals: 7, 7, 7, 6");
    expect(retry.messages.at(-1).content).toContain("in order: 7, 7, 6, 6");
  });

  it("rejects the revision after two invalid plans", async () => {
    stubFetch().mockResolvedValueOnce(decision("increase_volume"))
      .mockResolvedValueOnce(completion(planWithTotals([7, 7, 7, 6])))
      .mockResolvedValueOnce(completion(planWithTotals([7, 7, 7, 6])));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: tooEasy });
    expect(res.status).toBe(502);
  });

  it("does not retry an invalid new plan; it serves the rule-based plan after one call", async () => {
    const fetch = stubFetch().mockResolvedValueOnce(completion(invalidPlan));
    const res = await request(app()).post("/workouts/plan").send(profile);
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["reduce_volume", checkIns.map((entry) => ({ ...entry, result: "too_hard" }))],
    ["adjust_schedule", checkIns],
  ] as const)("does not retry an invalid %s revision", async (action, history) => {
    const fetch = stubFetch().mockResolvedValueOnce(decision(action))
      .mockResolvedValueOnce(completion(invalidPlan));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: history });
    expect(res.status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry when the provider request fails", async () => {
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const res = await request(app()).post("/workouts/review").send({ ...review, checkIns: tooEasy });
    expect(res.status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the plan when every session is already at 20 sets", async () => {
    const maxed = {
      sessions: Array.from({ length: 4 }, (_, i) => ({
        title: `Strength ${i + 1}`,
        exercises: Array.from({ length: 5 }, () => ({ ...exercise, sets: 4 })),
      })),
    };
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"));
    const res = await request(app()).post("/workouts/review").send({ ...review, plan: maxed, checkIns: tooEasy });
    expect(res.body).toEqual({ action: "keep_plan", plan: null });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the plan when 20-minute sessions already hold 3 exercises of 4 sets", async () => {
    const full = {
      sessions: Array.from({ length: 4 }, (_, i) => ({
        title: `Short ${i + 1}`,
        exercises: Array.from({ length: 3 }, () => ({ ...exercise, sets: 4 })),
      })),
    };
    const fetch = stubFetch().mockResolvedValueOnce(decision("increase_volume"));
    const res = await request(app()).post("/workouts/review")
      .send({ ...review, sessionMinutes: 20, plan: full, checkIns: tooEasy });
    expect(res.body).toEqual({ action: "keep_plan", plan: null });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { checkIns: null },
    { checkIns: [] },
    { plan: invalidPlan },
    { checkIns: [null] },
    { checkIns: [checkIns[0], checkIns[0]] },
    { checkIns: [{ ...checkIns[0], week: "2026-10-25" }] },
    { checkIns: [{ ...checkIns[0], week: "2026-09-28" }] },
    { checkIns: [{ ...checkIns[0], week: "2026-11-02" }] },
    { checkIns: [{ ...checkIns[0], session: 5 }] },
    { checkIns: [{ ...checkIns[0], result: "reroute" }] },
  ])("rejects invalid review data %#", async (override) => {
    const fetch = stubFetch();
    expect((await request(app()).post("/workouts/review").send({ ...review, ...override })).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shrinks the plan to the profile's days without asking Jev", async () => {
    const revised = makePlan(3);
    const fetch = stubFetch().mockResolvedValueOnce(completion(revised));
    const res = await request(app()).post("/workouts/review").send({ ...review, workoutDaysPerWeek: 3 });
    expect(res.body).toEqual({ action: "adjust_schedule", plan: revised });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  });

  it("rejects an unknown Jev action", async () => {
    stubFetch().mockResolvedValueOnce(decision("unexpected"));
    expect((await request(app()).post("/workouts/review").send(review)).status).toBe(502);
  });
});
