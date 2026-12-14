import request from "supertest";
import { describe, expect, it } from "vitest";
import { MemoryProfileStore } from "../../src/profile-store.js";
import { MemoryMealStore } from "../../src/store.js";
import { buildApp } from "../helpers.js";

/** Logs one meal at noon UTC on the given day. */
async function logMeal(app: Parameters<typeof request>[0], date: string, calories: number, proteinG = 0) {
  const res = await request(app)
    .post("/meals")
    .send({ name: "Meal", mealType: "lunch", calories, proteinG, eatenAt: `${date}T12:00:00Z` });
  expect(res.status).toBe(201);
}

describe("GET /summary/weekly", () => {
  it("returns the 7 days ending today, oldest first, with the fixture day last", async () => {
    const res = await request(buildApp().app).get("/summary/weekly");

    expect(res.status).toBe(200);
    expect(res.body.end).toBe("2026-10-26");
    expect(res.body.goalCalories).toBe(2500);
    expect(res.body.days.map((d: { date: string }) => d.date)).toEqual([
      "2026-10-20",
      "2026-10-21",
      "2026-10-22",
      "2026-10-23",
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
    ]);
    // Same totals as /summary/daily for the fixture day (CONTRACT.md example).
    expect(res.body.days[6]).toEqual({
      date: "2026-10-26",
      calories: 1150,
      proteinG: 87,
      carbsG: 136,
      fatG: 25,
      mealCount: 3,
      onTrack: false,
    });
  });

  it("always has 7 days, with zeros for days without meals", async () => {
    const res = await request(buildApp().app).get("/summary/weekly?end=2026-01-07");

    expect(res.body.days).toHaveLength(7);
    for (const day of res.body.days) {
      expect(day).toMatchObject({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0, mealCount: 0, onTrack: false });
    }
    expect(res.body.daysOnTrack).toBe(0);
  });

  it("counts a day as on track from exactly 90% to exactly 110% of the goal", async () => {
    const { app } = buildApp({ store: new MemoryMealStore() });
    await logMeal(app, "2026-10-20", 2249); // just under 90% of 2500
    await logMeal(app, "2026-10-21", 2250); // exactly 90%
    await logMeal(app, "2026-10-22", 2500); // on goal
    await logMeal(app, "2026-10-23", 2750); // exactly 110%
    await logMeal(app, "2026-10-24", 2751); // just over 110%

    const res = await request(app).get("/summary/weekly?end=2026-10-26");

    expect(res.body.days.map((d: { onTrack: boolean }) => d.onTrack)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(res.body.daysOnTrack).toBe(3);
  });

  it("uses the saved profile's calorie goal", async () => {
    const profileStore = new MemoryProfileStore();
    const { app } = buildApp({ store: new MemoryMealStore(), profileStore });
    await request(app)
      .put("/profile")
      .send({ goal: "cut", fitnessLevel: "beginner", dailyCalorieGoal: 2000, workoutDaysPerWeek: 3 });
    await logMeal(app, "2026-10-26", 2000);

    const res = await request(app).get("/summary/weekly");

    expect(res.body.goalCalories).toBe(2000);
    expect(res.body.days[6].onTrack).toBe(true);
    expect(res.body.daysOnTrack).toBe(1);
  });

  it("groups meals by UTC day and adds them up", async () => {
    const { app } = buildApp({ store: new MemoryMealStore() });
    await request(app).post("/meals").send({ name: "Late", mealType: "snack", calories: 100, eatenAt: "2026-10-25T23:59:59Z" });
    await request(app).post("/meals").send({ name: "Early", mealType: "breakfast", calories: 200, eatenAt: "2026-10-26T00:00:00Z" });
    await logMeal(app, "2026-10-26", 300, 0.1);
    await logMeal(app, "2026-10-26", 300, 0.2);

    const res = await request(app).get("/summary/weekly");

    expect(res.body.days[5]).toMatchObject({ date: "2026-10-25", calories: 100, mealCount: 1 });
    expect(res.body.days[6]).toMatchObject({ date: "2026-10-26", calories: 800, mealCount: 3, proteinG: 0.3 });
  });

  it("leaves out meals from before the week and after the end day", async () => {
    const { app } = buildApp({ store: new MemoryMealStore() });
    await logMeal(app, "2026-10-19", 500);
    await logMeal(app, "2026-10-27", 500);

    const res = await request(app).get("/summary/weekly?end=2026-10-26");

    expect(res.body.days.every((d: { mealCount: number }) => d.mealCount === 0)).toBe(true);
  });

  it("works across a month boundary", async () => {
    const res = await request(buildApp().app).get("/summary/weekly?end=2026-03-03");
    expect(res.body.days[0].date).toBe("2026-02-25");
    expect(res.body.days[6].date).toBe("2026-03-03");
  });

  it.each(["2026-02-30", "12/13/2026", "yesterday", "2026-1-1"])("rejects end=%s with the error shape", async (end) => {
    const res = await request(buildApp().app).get(`/summary/weekly?end=${encodeURIComponent(end)}`);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: "VALIDATION_ERROR",
      message: "end must be a real date in YYYY-MM-DD format",
    });
  });
});
