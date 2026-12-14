import { describe, expect, it } from "vitest";
import {
  checkPlan,
  checkRevisedPlan,
  isPlan,
  percentile,
  reviewScenarios,
  sampleProfiles,
  sessionSetRange,
  summarize,
  weekOf,
  type Plan,
  type PlanSample,
  type Profile,
} from "../scripts/workoutQuality.js";

const beginnerCut: Profile = {
  goal: "cut",
  fitnessLevel: "beginner",
  workoutDaysPerWeek: 2,
  equipment: "bodyweight",
};

function plan(exerciseTargets: [string, number][], setsPerDay = 2): Plan {
  return {
    sessions: Array.from({ length: setsPerDay }, (_, index) => ({
      title: `Day ${index + 1}`,
      exercises: exerciseTargets.map(([target, sets], exerciseIndex) => ({
        name: `Exercise ${exerciseIndex + 1}`,
        sets,
        target,
      })),
    })),
  };
}

describe("checkPlan", () => {
  it("passes a plan that meets every rule", () => {
    expect(checkPlan(beginnerCut, plan([["10-12 reps", 2], ["30 seconds", 2]]))).toEqual([]);
  });

  it("flags a plan with the wrong number of sessions", () => {
    const violations = checkPlan(beginnerCut, plan([["10-12 reps", 3]], 1));
    expect(violations).toContain("plan has 1 sessions, expected 2");
  });

  it("flags rep targets outside the goal range", () => {
    const violations = checkPlan(beginnerCut, plan([["5–8 reps", 2], ["10–12 reps", 2]]));
    expect(violations).toEqual([
      'session 1: "Exercise 1" target "5–8 reps" is outside 10-20 reps',
      'session 2: "Exercise 1" target "5–8 reps" is outside 10-20 reps',
    ]);
  });

  it("flags a session whose total sets exceed the level range", () => {
    const fiveAtFourSets = plan(
      [["10-12 reps", 4], ["10-12 reps", 4], ["10-12 reps", 4], ["10-12 reps", 4], ["10-12 reps", 4]],
    );
    const violations = checkPlan(beginnerCut, fiveAtFourSets);
    expect(violations).toContain("session 1: 20 total sets, allowed 4-10");
    expect(violations).toContain("session 2: 20 total sets, allowed 4-10");
  });

  it("exempts time targets from the rep range", () => {
    expect(checkPlan(beginnerCut, plan([["45 seconds", 2], ["45 seconds", 2]]))).toEqual([]);
  });

  it("widens the session set range for a bulk and caps it at 20", () => {
    expect(sessionSetRange({ ...beginnerCut, goal: "bulk" })).toEqual([6, 12]);
    expect(sessionSetRange({ ...beginnerCut, goal: "bulk", fitnessLevel: "advanced" })).toEqual([10, 20]);
  });
});

function sample(overrides: Partial<PlanSample>): PlanSample {
  return {
    profile: beginnerCut,
    source: "ai",
    latencyMs: 100,
    violations: [],
    ...overrides,
  };
}

describe("summarize", () => {
  it("computes AI share, pass rates and latency percentiles", () => {
    const summary = summarize({
      plans: [
        sample({ latencyMs: 100 }),
        sample({ latencyMs: 200, violations: ["bad"] }),
        sample({ source: "fallback", latencyMs: 300 }),
        sample({ source: "fallback", latencyMs: 400 }),
      ],
    });

    expect(summary).toMatchObject({
      plans: 4,
      ai: 2,
      fallback: 2,
      planErrors: 0,
      aiShare: 50,
      fallbackShare: 50,
      aiPassing: 1,
      aiPassRate: 50,
      passing: 3,
      passRate: 75,
      latency: { p50: 200, p95: 400, max: 400 },
      reviews: { total: 0, matched: 0, matchRate: 0, errors: 0 },
    });
  });

  it("leaves request errors out of the latency and pass maths", () => {
    const summary = summarize({
      plans: [
        sample({ latencyMs: 50 }),
        sample({ source: "error", latencyMs: 40_000, error: "HTTP 502" }),
        sample({ source: "error", latencyMs: 10, error: "timeout" }),
      ],
      reviews: [
        { name: "a", expected: "keep_plan", action: "keep_plan" },
        { name: "b", expected: "reduce_volume", action: "increase_volume" },
        { name: "c", expected: "adjust_schedule", action: null, error: "HTTP 502" },
      ],
    });

    expect(summary.latency).toEqual({ p50: 50, p95: 50, max: 50 });
    expect(summary.passRate).toBe(100);
    expect(summary.planErrors).toBe(2);
    expect(summary.reviews).toEqual({ total: 3, matched: 1, matchRate: 33.3, errors: 1 });
  });

  it("uses nearest-rank percentiles and returns 0 for no samples", () => {
    expect(percentile([40, 10, 30, 20], 50)).toBe(20);
    expect(percentile([40, 10, 30, 20], 95)).toBe(40);
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("reviewScenarios", () => {
  const now = new Date("2026-10-28T09:00:00Z");
  const target: Plan = { sessions: [{ title: "A", exercises: [] }, { title: "B", exercises: [] }] };

  it("computes the last three Mondays from now", () => {
    expect([weekOf(now, 0), weekOf(now, 1), weekOf(now, 2)]).toEqual(["2026-10-26", "2026-10-19", "2026-10-12"]);
  });

  it("covers the five expected actions", () => {
    const scenarios = reviewScenarios(target, now);
    expect(scenarios.map((scenario) => scenario.expected)).toEqual([
      "increase_volume",
      "keep_plan",
      "reduce_volume",
      "adjust_schedule",
      "keep_plan",
    ]);
  });

  it("places every check-in on a Monday in the accepted window", () => {
    const scenarios = reviewScenarios(target, now);
    const thisMonday = Date.parse("2026-10-26T00:00:00Z");
    for (const scenario of scenarios) {
      const keys = new Set<string>();
      for (const entry of scenario.checkIns) {
        const timestamp = Date.parse(`${entry.week}T00:00:00Z`);
        expect(new Date(timestamp).getUTCDay()).toBe(1);
        expect(timestamp).toBeLessThanOrEqual(thisMonday);
        expect(timestamp).toBeGreaterThanOrEqual(thisMonday - 21 * 24 * 60 * 60 * 1000);
        expect(entry.session).toBeGreaterThanOrEqual(1);
        expect(entry.session).toBeLessThanOrEqual(target.sessions.length);
        const key = `${entry.week}/${entry.session}`;
        expect(keys.has(key)).toBe(false);
        keys.add(key);
      }
    }
  });
});

describe("sampleProfiles", () => {
  it("cycles goal, level, equipment and days deterministically", () => {
    const profiles = sampleProfiles(6);
    expect(profiles[0]).toEqual({
      goal: "cut",
      fitnessLevel: "beginner",
      equipment: "bodyweight",
      workoutDaysPerWeek: 2,
    });
    expect(profiles.map((profile) => profile.goal)).toEqual(["cut", "maintain", "bulk", "cut", "maintain", "bulk"]);
    expect(profiles.map((profile) => profile.workoutDaysPerWeek)).toEqual([2, 3, 4, 5, 2, 3]);
    expect(profiles[3]!.fitnessLevel).toBe("intermediate");
  });
});

describe("checkRevisedPlan", () => {
  const original = plan([["12 reps", 2], ["12 reps", 2]]);

  it("checks the change across the whole week even when only one session changes", () => {
    const revised = structuredClone(original);
    const first = revised.sessions[0]!.exercises[0]!;
    first.sets = 3;
    expect(checkRevisedPlan(beginnerCut, "increase_volume", revised, original)).toEqual([]);
    first.sets = 1;
    expect(checkRevisedPlan(beginnerCut, "reduce_volume", revised, original)).toEqual([]);
  });

  it("allows two extra sets across the week above the baseline range", () => {
    const baseline = plan([["12 reps", 4], ["12 reps", 4], ["12 reps", 2]]);
    const revised = plan([["12 reps", 4], ["12 reps", 4], ["12 reps", 3]]);
    expect(checkRevisedPlan(beginnerCut, "increase_volume", revised, baseline)).toEqual([]);
  });

  it("rejects reversed, unchanged and excessive volume changes", () => {
    const less = plan([["12 reps", 3]]);
    const more = plan([["12 reps", 3], ["12 reps", 3]]);
    for (const revised of [less, original, more]) {
      expect(checkRevisedPlan(beginnerCut, "increase_volume", revised, original))
        .toContainEqual(expect.stringContaining("expected +1 or +2"));
    }
    for (const revised of [original, more]) {
      expect(checkRevisedPlan(beginnerCut, "reduce_volume", revised, original))
        .toContainEqual(expect.stringContaining("expected a decrease"));
    }
  });

  it("still flags invalid exercise sets or rep targets on volume revisions", () => {
    const badExerciseSets = plan([["12 reps", 5]]);
    expect(checkRevisedPlan(beginnerCut, "increase_volume", badExerciseSets, original)).toEqual([
      'session 1: "Exercise 1" has 5 sets, allowed 1-4',
      'session 2: "Exercise 1" has 5 sets, allowed 1-4',
    ]);
  });

  it("allows adjust_schedule to shrink sessions but rejects empty or expanded schedules", () => {
    const shrunk = plan([["12 reps", 3], ["12 reps", 3]], 1);
    expect(checkRevisedPlan(beginnerCut, "adjust_schedule", shrunk, original)).toEqual([]);

    const empty: Plan = { sessions: [] };
    expect(checkRevisedPlan(beginnerCut, "adjust_schedule", empty, original)).toEqual([
      "plan has 0 sessions, expected 1-2",
    ]);

    const expanded = plan([["12 reps", 3], ["12 reps", 3]], 3);
    expect(checkRevisedPlan(beginnerCut, "adjust_schedule", expanded, original)).toEqual([
      "plan has 3 sessions, expected 1-2",
    ]);
  });
});

describe("isPlan", () => {
  it.each([
    null,
    4,
    "plan",
    {},
    { sessions: null },
    { sessions: [null] },
    { sessions: [{ title: "Day 1", exercises: null }] },
    { sessions: [{ title: "Day 1", exercises: [null] }] },
    { sessions: [{ title: "Day 1", exercises: [{ name: "A", sets: "2", target: "12 reps" }] }] },
  ])("rejects malformed payload %j", (candidate) => {
    expect(isPlan(candidate)).toBe(false);
  });
});
