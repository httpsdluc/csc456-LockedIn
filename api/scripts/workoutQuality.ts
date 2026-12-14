// Pure checks and aggregates for the workout quality script.
//
// The training rules are re-implemented here on purpose instead of imported from
// src/workouts.ts: the script measures what the API actually returns, so a bug in
// the API's own rule check must not be able to hide behind the same code.

export type Goal = "cut" | "maintain" | "bulk";
export type FitnessLevel = "beginner" | "intermediate" | "advanced";
export type Equipment = "bodyweight" | "dumbbells" | "gym";
export type Action = "keep_plan" | "adjust_schedule" | "reduce_volume" | "increase_volume";
export type CheckInResult = "completed" | "too_easy" | "too_hard" | "skipped" | "schedule_conflict";

export type Profile = {
  goal: Goal;
  fitnessLevel: FitnessLevel;
  workoutDaysPerWeek: number;
  equipment: Equipment;
};

export type Exercise = { name: string; sets: number; target: string };
export type Session = { title: string; exercises: Exercise[] };
export type Plan = { sessions: Session[] };
export type CheckIn = { week: string; session: number; result: CheckInResult };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check the response shape before running the training rules. */
export function isPlan(value: unknown): value is Plan & { source?: unknown } {
  return isRecord(value) && Array.isArray(value.sessions) && value.sessions.every((session) =>
    isRecord(session) && typeof session.title === "string" && Array.isArray(session.exercises) &&
    session.exercises.every((exercise: unknown) =>
      isRecord(exercise) && typeof exercise.name === "string" &&
      typeof exercise.sets === "number" && typeof exercise.target === "string"),
  );
}

const goals: readonly Goal[] = ["cut", "maintain", "bulk"];
const levels: readonly FitnessLevel[] = ["beginner", "intermediate", "advanced"];
const equipmentOptions: readonly Equipment[] = ["bodyweight", "dumbbells", "gym"];

const repRanges: Record<Goal, readonly [number, number]> = {
  cut: [10, 20],
  maintain: [8, 15],
  bulk: [6, 12],
};

const levelSets: Record<FitnessLevel, readonly [number, number]> = {
  beginner: [4, 10],
  intermediate: [6, 14],
  advanced: [8, 18],
};

/** Total sets allowed per session. A bulk adds 2 to both ends, capped at 20. */
export function sessionSetRange(profile: Profile): readonly [number, number] {
  const [min, max] = levelSets[profile.fitnessLevel];
  const extra = profile.goal === "bulk" ? 2 : 0;
  return [min + extra, Math.min(max + extra, 20)];
}

/** "10-12 reps" and "10–12 reps" both parse; anything without a rep count is a time target. */
const repPattern = /(\d+)(?:\s*[–-]\s*(\d+))?\s*reps?\b/i;

export type CheckPlanOptions = {
  /** Allow fewer sessions than profile.workoutDaysPerWeek (e.g. adjust_schedule). */
  allowShrunkSchedule?: boolean;
  /** Skip the baseline sessionSetRange check (e.g. increase_volume / reduce_volume). */
  allowVolumeOutsideRange?: boolean;
};

/** Every training rule a plan must meet, as human-readable violations. Empty means the plan passes. */
export function checkPlan(profile: Profile, plan: Plan, options: CheckPlanOptions = {}): string[] {
  const violations: string[] = [];
  const sessions = Array.isArray(plan?.sessions) ? plan.sessions : [];

  if (options.allowShrunkSchedule) {
    if (sessions.length < 1 || sessions.length > profile.workoutDaysPerWeek) {
      violations.push(`plan has ${sessions.length} sessions, expected 1-${profile.workoutDaysPerWeek}`);
    }
  } else if (sessions.length !== profile.workoutDaysPerWeek) {
    violations.push(`plan has ${sessions.length} sessions, expected ${profile.workoutDaysPerWeek}`);
  }

  const [minReps, maxReps] = repRanges[profile.goal];
  const [minSets, maxSets] = sessionSetRange(profile);

  sessions.forEach((session, index) => {
    const label = `session ${index + 1}`;
    const exercises = Array.isArray(session.exercises) ? session.exercises : [];
    if (exercises.length < 1 || exercises.length > 5) {
      violations.push(`${label}: ${exercises.length} exercises, allowed 1-5`);
    }

    let totalSets = 0;
    for (const exercise of exercises) {
      totalSets += exercise.sets;
      if (!Number.isInteger(exercise.sets) || exercise.sets < 1 || exercise.sets > 4) {
        violations.push(`${label}: "${exercise.name}" has ${exercise.sets} sets, allowed 1-4`);
      }

      const reps = repPattern.exec(exercise.target ?? "");
      if (!reps) continue;
      const counts = [reps[1], reps[2]]
        .filter((value): value is string => value !== undefined)
        .map(Number);
      if (counts.some((count) => count < minReps || count > maxReps)) {
        violations.push(
          `${label}: "${exercise.name}" target "${exercise.target}" is outside ${minReps}-${maxReps} reps`,
        );
      }
    }

    if (!options.allowVolumeOutsideRange && (totalSets < minSets || totalSets > maxSets)) {
      violations.push(`${label}: ${totalSets} total sets, allowed ${minSets}-${maxSets}`);
    }
  });

  return violations;
}

/** Validate a revised plan returned by POST /workouts/review against the contract for `action`. */
export function checkRevisedPlan(profile: Profile, action: Action, plan: Plan, original: Plan): string[] {
  if (action === "keep_plan") return [];
  const violations = checkPlan(profile, plan, {
    allowShrunkSchedule: action === "adjust_schedule",
    allowVolumeOutsideRange: action === "increase_volume" || action === "reduce_volume",
  });
  if (action === "increase_volume" || action === "reduce_volume") {
    const totalSets = (candidate: Plan) => candidate.sessions.reduce(
      (sum, session) => session.exercises.reduce((total, exercise) => total + exercise.sets, sum), 0,
    );
    const delta = totalSets(plan) - totalSets(original);
    if (action === "increase_volume" && (delta < 1 || delta > 2)) {
      violations.push(`increase_volume changed total sets by ${delta}, expected +1 or +2`);
    }
    if (action === "reduce_volume" && delta >= 0) {
      violations.push(`reduce_volume changed total sets by ${delta}, expected a decrease`);
    }
  }
  return violations;
}

export type PlanSource = "ai" | "fallback" | "error";
export type PlanSample = {
  profile: Profile;
  source: PlanSource;
  latencyMs: number;
  violations: string[];
  error?: string;
};

export type ReviewSample = {
  name: string;
  expected: Action;
  /** null when the request failed or returned no action. */
  action: Action | null;
  error?: string;
};

export type Summary = {
  plans: number;
  ai: number;
  fallback: number;
  planErrors: number;
  /** Percentages, one decimal place. */
  aiShare: number;
  fallbackShare: number;
  aiPassing: number;
  aiPassRate: number;
  passing: number;
  passRate: number;
  /** Milliseconds over the samples that produced a plan. */
  latency: { p50: number; p95: number; max: number };
  reviews: { total: number; matched: number; matchRate: number; errors: number };
};

function rate(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}

/** Nearest-rank percentile; returns 0 for an empty list. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)]!;
}

export function summarize(
  { plans, reviews = [] }: { plans: PlanSample[]; reviews?: ReviewSample[] },
): Summary {
  const answered = plans.filter((sample) => sample.source !== "error");
  const aiPlans = plans.filter((sample) => sample.source === "ai");
  const fallbackPlans = plans.filter((sample) => sample.source === "fallback");
  const passing = answered.filter((sample) => sample.violations.length === 0);
  const aiPassing = aiPlans.filter((sample) => sample.violations.length === 0);
  const latencies = answered.map((sample) => Math.round(sample.latencyMs));
  const matched = reviews.filter((sample) => sample.error === undefined && sample.action === sample.expected);

  return {
    plans: plans.length,
    ai: aiPlans.length,
    fallback: fallbackPlans.length,
    planErrors: plans.filter((sample) => sample.source === "error").length,
    aiShare: rate(aiPlans.length, plans.length),
    fallbackShare: rate(fallbackPlans.length, plans.length),
    aiPassing: aiPassing.length,
    aiPassRate: rate(aiPassing.length, aiPlans.length),
    passing: passing.length,
    passRate: rate(passing.length, answered.length),
    latency: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: latencies.length === 0 ? 0 : Math.max(...latencies),
    },
    reviews: {
      total: reviews.length,
      matched: matched.length,
      matchRate: rate(matched.length, reviews.length),
      errors: reviews.filter((sample) => sample.error !== undefined || sample.action === null).length,
    },
  };
}

/**
 * Round-robin profiles for a sample run: goal and level change every sample,
 * equipment every nine, and workout days cycle 2-5.
 */
export function sampleProfiles(count: number): Profile[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => ({
    goal: goals[index % goals.length]!,
    fitnessLevel: levels[Math.floor(index / goals.length) % levels.length]!,
    equipment: equipmentOptions[Math.floor(index / (goals.length * levels.length)) % equipmentOptions.length]!,
    workoutDaysPerWeek: 2 + (index % 4),
  }));
}

const weekMs = 7 * 24 * 60 * 60 * 1000;

/** The UTC Monday of the week containing `now`, `weeksAgo` weeks back, as YYYY-MM-DD. */
export function weekOf(now: Date, weeksAgo = 0): string {
  const monday = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() - (now.getUTCDay() + 6) % 7,
  );
  return new Date(monday - weeksAgo * weekMs).toISOString().slice(0, 10);
}

export type Scenario = { name: string; expected: Action; checkIns: CheckIn[] };

function checkIn(week: string, session: number, result: CheckInResult): CheckIn {
  return { week, session, result };
}

/**
 * Fixed review scenarios with the action each should produce. Weeks are the last
 * three Mondays, which is the window the review endpoint accepts.
 */
export function reviewScenarios(plan: Plan, now: Date): Scenario[] {
  const sessionCount = Math.max(1, plan.sessions.length);
  const sessionAt = (index: number) => (index % sessionCount) + 1;
  const week = (weeksAgo: number) => weekOf(now, weeksAgo);

  return [
    {
      name: "three sessions too easy",
      expected: "increase_volume",
      checkIns: [0, 1, 2].map((index) => checkIn(week(index), sessionAt(index), "too_easy")),
    },
    {
      name: "every session completed",
      expected: "keep_plan",
      checkIns: Array.from({ length: sessionCount }, (_, index) => checkIn(week(0), index + 1, "completed")),
    },
    {
      name: "two sessions too hard",
      expected: "reduce_volume",
      checkIns: [0, 1].map((index) => checkIn(week(index), sessionAt(index), "too_hard")),
    },
    {
      name: "same session conflicted twice",
      expected: "adjust_schedule",
      checkIns: [0, 1].map((index) => checkIn(week(index), 1, "schedule_conflict")),
    },
    {
      name: "one session too hard",
      expected: "keep_plan",
      checkIns: [checkIn(week(0), 1, "too_hard")],
    },
  ];
}
