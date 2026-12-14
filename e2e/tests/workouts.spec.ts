import { test, expect, type Page, type Route } from "@playwright/test";

// The Workouts page reads the profile saved by /profile (localStorage) and calls
// POST {API}/workouts/plan and POST {API}/workouts/review. Both requests are
// mocked here, so no API, key or network is needed.
const savedProfile = {
  goal: "bulk",
  fitnessLevel: "intermediate",
  dailyCalorieGoal: 2600,
  workoutDaysPerWeek: 4,
};

const profileKey = "lockedin.profile";
const workoutKey = "lockedin.workouts.v1";

type PlanBody = {
  goal: string;
  fitnessLevel: string;
  workoutDaysPerWeek: number;
  equipment: string;
  sessionMinutes: number;
  focus: string;
};

type Plan = {
  source: "ai" | "fallback";
  sessions: { title: string; exercises: { name: string; sets: number; target: string }[] }[];
};

// Matches the saved profile and what the API accepts for it: 4 workout days, so 4
// sessions, and an intermediate bulk needs 8 to 16 sets per session. 9, 9, 8, 8 sets.
const aiPlan: Plan = {
  source: "ai",
  sessions: [
    {
      title: "Lower body strength",
      exercises: [
        { name: "Goblet squat", sets: 3, target: "8–12 reps" },
        { name: "Romanian deadlift", sets: 3, target: "8–12 reps" },
        { name: "Calf raise", sets: 3, target: "10–12 reps" },
      ],
    },
    {
      title: "Upper body strength",
      exercises: [
        { name: "Dumbbell bench press", sets: 3, target: "8–12 reps" },
        { name: "Dumbbell row", sets: 3, target: "8–12 reps" },
        { name: "Dumbbell curl", sets: 3, target: "10–12 reps" },
      ],
    },
    {
      title: "Full body",
      exercises: [
        { name: "Reverse lunge", sets: 3, target: "8–12 reps" },
        { name: "Overhead press", sets: 3, target: "8–12 reps" },
        { name: "Dumbbell swing", sets: 2, target: "10–12 reps" },
      ],
    },
    {
      title: "Core and conditioning",
      exercises: [
        { name: "Plank", sets: 3, target: "30 seconds" },
        { name: "Dead bug", sets: 3, target: "10–12 reps" },
        { name: "Dumbbell thruster", sets: 2, target: "8–10 reps" },
      ],
    },
  ],
};

// An increase_volume revision as the API builds it (#64): +1 set on the two lightest
// sessions, so 9, 9, 8, 8 becomes 9, 9, 9, 9 (34 sets to 36, within the allowed +1 to +2).
const increasedPlan: Plan = {
  source: "ai",
  sessions: [
    { ...aiPlan.sessions[0]!, title: "Lower body volume" },
    aiPlan.sessions[1]!,
    {
      title: "Full body",
      exercises: [
        { name: "Reverse lunge", sets: 3, target: "8–12 reps" },
        { name: "Overhead press", sets: 3, target: "8–12 reps" },
        { name: "Dumbbell swing", sets: 3, target: "10–12 reps" },
      ],
    },
    {
      title: "Core and conditioning",
      exercises: [
        { name: "Plank", sets: 3, target: "30 seconds" },
        { name: "Dead bug", sets: 3, target: "10–12 reps" },
        { name: "Dumbbell thruster", sets: 3, target: "8–10 reps" },
      ],
    },
  ],
};

const setsPerSession = (plan: Plan) =>
  plan.sessions.map((session) => session.exercises.reduce((n, exercise) => n + exercise.sets, 0));

const totalSets = (plan: Plan) =>
  plan.sessions.reduce((sum, session) => sum + session.exercises.reduce((n, exercise) => n + exercise.sets, 0), 0);

const sessionHeading = (page: Page, title: string) =>
  page.getByRole("heading", { level: 3, name: title, exact: true });

// Saves the profile the plan is generated from, then opens the page. The script
// runs on every navigation, so a reload keeps the same profile.
async function openWorkouts(page: Page, profile = savedProfile) {
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [profileKey, JSON.stringify(profile)] as const
  );
  await page.goto("/workouts");
  await expect(page.getByRole("heading", { level: 2, name: "Weekly workout plan" })).toBeVisible();
  // The button only enables once React has hydrated and read the saved profile.
  // Choosing options before that is lost when hydration resets the form.
  await expect(page.getByTestId("generate-workout")).toBeEnabled();
}

async function mockPlan(page: Page, plan: Plan, bodies: PlanBody[] = []) {
  await page.route("**/workouts/plan", async (route: Route) => {
    bodies.push(route.request().postDataJSON() as PlanBody);
    await route.fulfill({ json: plan });
  });
}

test.describe("workout planner", () => {
  test("generating a plan sends the chosen profile and equipment, and the plan survives a reload", async ({ page }) => {
    const bodies: PlanBody[] = [];
    await mockPlan(page, aiPlan, bodies);

    await openWorkouts(page);
    await page.getByLabel("Available equipment").selectOption("dumbbells");
    await page.getByLabel("Session length").selectOption("30");
    await page.getByLabel("Focus").selectOption("upper_body");
    await page.getByTestId("generate-workout").click();

    await expect(page.getByTestId("workout-sessions")).toBeVisible();
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toBeVisible();
    await expect(sessionHeading(page, "Workout 2 · Upper body strength")).toBeVisible();
    await expect(page.getByTestId("workout-sessions")).toContainText("Goblet squat · 3 sets × 8–12 reps");

    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0]).toEqual({
      goal: "bulk",
      fitnessLevel: "intermediate",
      workoutDaysPerWeek: 4,
      equipment: "dumbbells",
      sessionMinutes: 30,
      focus: "upper_body",
    });

    await page.reload();
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toBeVisible();
    await expect(sessionHeading(page, "Workout 2 · Upper body strength")).toBeVisible();
    const saved = await page.evaluate((key) => window.localStorage.getItem(key), workoutKey);
    expect(JSON.parse(saved ?? "null")).toMatchObject({ equipment: "dumbbells", plan: aiPlan });
  });

  test("a fallback plan says it was built from the profile", async ({ page }) => {
    await mockPlan(page, { ...aiPlan, source: "fallback" });

    await openWorkouts(page);
    await page.getByTestId("generate-workout").click();

    await expect(page.getByTestId("workout-sessions")).toBeVisible();
    await expect(page.getByRole("status")).toContainText("standard plan built from your profile");
    await expect(page.getByTestId("workout-error")).toHaveCount(0);
  });

  test("a weekly review proposes more volume, and accepting it replaces the plan", async ({ page }) => {
    // Keep the mocks honest: one session per workout day, every session inside the
    // 8 to 16 sets an intermediate bulk allows, and the increase adds 1 to 2 sets.
    expect(aiPlan.sessions).toHaveLength(savedProfile.workoutDaysPerWeek);
    expect(setsPerSession(aiPlan)).toEqual([9, 9, 8, 8]);
    expect(setsPerSession(aiPlan).every((sets) => sets >= 8 && sets <= 16)).toBe(true);
    expect(setsPerSession(increasedPlan)).toEqual([9, 9, 9, 9]);
    expect(totalSets(increasedPlan) - totalSets(aiPlan)).toBe(2);

    const bodies: PlanBody[] = [];
    const reviews: Record<string, unknown>[] = [];
    await mockPlan(page, aiPlan, bodies);
    await page.route("**/workouts/review", async (route: Route) => {
      reviews.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ json: { action: "increase_volume", plan: increasedPlan } });
    });

    await openWorkouts(page);
    await page.getByLabel("Available equipment").selectOption("dumbbells");
    await page.getByTestId("generate-workout").click();
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toBeVisible();

    // The API only raises volume after 2 or more too_easy check-ins.
    await page.getByLabel("Workout 1 check-in").selectOption("too_easy");
    await page.getByLabel("Workout 2 check-in").selectOption("too_easy");

    const current = page.locator('section[aria-labelledby="active-workout"]');
    const proposed = page.locator('section[aria-labelledby="proposed-workout"]');
    const reviewButton = page.getByRole("button", { name: "Review my week" });
    await expect(reviewButton).toBeEnabled();
    await reviewButton.click();

    // Both the current plan and the proposal render a workout-sessions list.
    await expect(page.getByTestId("workout-sessions")).toHaveCount(2);
    await expect(proposed.getByRole("heading", { level: 2 })).toHaveText("Proposed plan · Increase training volume");
    await expect(sessionHeading(page, "Workout 1 · Lower body volume")).toBeVisible();
    await expect(current.getByTestId("workout-sessions")).toContainText("Workout 1 · Lower body strength");

    await expect.poll(() => reviews.length).toBe(1);
    expect(reviews[0]).toMatchObject({
      goal: "bulk",
      fitnessLevel: "intermediate",
      workoutDaysPerWeek: 4,
      equipment: "dumbbells",
      plan: aiPlan,
    });
    expect(reviews[0].checkIns).toHaveLength(2);
    expect((reviews[0].checkIns as { session: number; result: string }[]).map((entry) => [entry.session, entry.result]))
      .toEqual([[1, "too_easy"], [2, "too_easy"]]);

    await proposed.getByRole("button", { name: "Accept updated plan" }).click();

    await expect(page.getByTestId("workout-sessions")).toHaveCount(1);
    await expect(sessionHeading(page, "Workout 1 · Lower body volume")).toBeVisible();
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toHaveCount(0);
    const saved = await page.evaluate((key) => window.localStorage.getItem(key), workoutKey);
    expect(JSON.parse(saved ?? "null")).toMatchObject({ plan: increasedPlan, checkIns: [] });
  });

  test("a failed review shows the API error and keeps the plan and check-ins", async ({ page }) => {
    // /workouts/plan falls back to a rule-based plan when the AI fails, so the
    // error path a user can still hit is a failed review.
    await mockPlan(page, aiPlan);
    await page.route("**/workouts/review", async (route: Route) => {
      await route.fulfill({ status: 502, json: { error: "UPSTREAM_ERROR", message: "The AI provider is unavailable." } });
    });

    await openWorkouts(page);
    await page.getByTestId("generate-workout").click();
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toBeVisible();
    await page.getByLabel("Workout 1 check-in").selectOption("completed");
    await page.getByLabel("Workout 2 check-in").selectOption("too_easy");
    await page.getByRole("button", { name: "Review my week" }).click();

    await expect(page.getByTestId("workout-error")).toHaveText("The AI provider is unavailable.");
    await expect(page.locator('section[aria-labelledby="proposed-workout"]')).toHaveCount(0);
    await expect(sessionHeading(page, "Workout 1 · Lower body strength")).toBeVisible();
    await expect(page.getByLabel("Workout 2 check-in")).toHaveValue("too_easy");
    const saved = await page.evaluate((key) => window.localStorage.getItem(key), workoutKey);
    const workout = JSON.parse(saved ?? "null") as { plan: Plan; checkIns: { session: number; result: string }[] };
    expect(workout.plan).toEqual(aiPlan);
    expect(workout.checkIns.map((entry) => [entry.session, entry.result])).toEqual([[1, "completed"], [2, "too_easy"]]);
  });
});
