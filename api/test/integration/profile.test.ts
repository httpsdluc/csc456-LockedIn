import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { MemoryProfileStore } from "../../src/profile-store.js";
import type { Profile } from "../../src/types.js";
import { buildApp } from "../helpers.js";

const cut = { goal: "cut", fitnessLevel: "intermediate", dailyCalorieGoal: 2200, workoutDaysPerWeek: 4 } as const;

describe("GET /profile", () => {
  it("is 404 until a profile is saved", async () => {
    const res = await request(buildApp().app).get("/profile");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "NOT_FOUND", message: "no profile saved yet", requestId: expect.any(String) });
  });

  it("returns the saved profile", async () => {
    const saved: Profile = { ...cut, updatedAt: "2026-11-01T12:00:00Z" };
    const { app } = buildApp({ profileStore: new MemoryProfileStore(saved) });
    const res = await request(app).get("/profile");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(saved);
  });
});

describe("PUT /profile", () => {
  it("saves the profile and stamps updatedAt with the server time", async () => {
    const { app } = buildApp();
    const res = await request(app).put("/profile").send(cut);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...cut, updatedAt: "2026-10-26T18:00:00Z" });
    expect((await request(app).get("/profile")).body).toEqual(res.body);
  });

  it("replaces the whole profile on a second save", async () => {
    const { app } = buildApp();
    await request(app).put("/profile").send(cut);
    const bulk = { goal: "bulk", fitnessLevel: "advanced", dailyCalorieGoal: 3200, workoutDaysPerWeek: 6 };
    const res = await request(app).put("/profile").send(bulk);
    expect(res.body).toMatchObject(bulk);
    expect((await request(app).get("/profile")).body).toMatchObject(bulk);
  });

  it("ignores unknown fields and a client-sent updatedAt", async () => {
    const res = await request(buildApp().app)
      .put("/profile")
      .send({ ...cut, updatedAt: "1999-01-01T00:00:00Z", isAdmin: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...cut, updatedAt: "2026-10-26T18:00:00Z" });
  });

  it("rejects a bad body with 400 and keeps the old profile", async () => {
    const { app } = buildApp();
    await request(app).put("/profile").send(cut);
    const res = await request(app).put("/profile").send({ ...cut, dailyCalorieGoal: 99999 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "VALIDATION_ERROR",
      message: "dailyCalorieGoal must be a whole number from 1000 to 6000",
      requestId: expect.any(String),
    });
    expect((await request(app).get("/profile")).body.dailyCalorieGoal).toBe(2200);
  });

  it("rejects a missing body", async () => {
    const res = await request(buildApp().app).put("/profile");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("request body must be a JSON object");
  });

  it("rejects body that isn't JSON", async () => {
    const res = await request(buildApp().app)
      .put("/profile")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("VALIDATION_ERROR");
  });

  it("rejects partial replacements without changing the profile or daily goal", async () => {
    const { app } = buildApp();
    const saved = await request(app).put("/profile").send(cut).expect(200);
    const invalid = await request(app).put("/profile").send({ dailyCalorieGoal: 3200 }).expect(400);
    expect(invalid.body.error).toBe("VALIDATION_ERROR");
    await request(app).get("/profile").expect(200, saved.body);
    const summary = await request(app).get("/summary/daily").expect(200);
    expect(summary.body.goalCalories).toBe(cut.dailyCalorieGoal);
  });

  it("rejects an oversized body before creating a profile", async () => {
    const { app } = buildApp();
    const res = await request(app).put("/profile").send({ ...cut, extra: "x".repeat(10 * 1024) }).expect(413);
    expect(res.body.error).toBe("PAYLOAD_TOO_LARGE");
    await request(app).get("/profile").expect(404);
  });
});

describe("profile storage failures", () => {
  it.each([
    ["GET", "/profile"],
    ["GET", "/summary/daily"],
    ["PUT", "/profile"],
  ])(
    "%s %s returns 500 without exposing storage details",
    async (method, path) => {
      const profileStore = new MemoryProfileStore();
      const { app } = buildApp({ profileStore });
      const writing = method === "PUT";
      vi.spyOn(profileStore, writing ? "save" : "get").mockRejectedValueOnce(new Error("disk full"));
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const res = writing ? await request(app).put(path).send(cut) : await request(app).get(path);
        expect(res.status).toBe(500);
        // Every error carries the request's id (#26), so a 500 can be matched to its log line.
        expect(res.body).toEqual({ error: "INTERNAL_ERROR", message: "something went wrong", requestId: expect.any(String) });
      } finally {
        log.mockRestore();
      }
    },
  );
});

describe("GET /summary/daily with a profile", () => {
  it("recalculates remaining calories when the goal changes between logging and deleting a meal", async () => {
    const { app } = buildApp();
    await request(app).put("/profile").send(cut).expect(200);
    const meal = await request(app).post("/meals").send({ name: "Toast", mealType: "snack", calories: 150 }).expect(201);
    const before = await request(app).get("/summary/daily").expect(200);
    expect(before.body).toMatchObject({ calories: 1300, mealCount: 4, goalCalories: 2200, remainingCalories: 900 });

    await request(app).put("/profile").send({ ...cut, dailyCalorieGoal: 1200 }).expect(200);
    const after = await request(app).get("/summary/daily").expect(200);
    expect(after.body).toEqual({ ...before.body, goalCalories: 1200, remainingCalories: -100 });

    await request(app).delete(`/meals/${meal.body.id}`).expect(204);
    const final = await request(app).get("/summary/daily").expect(200);
    expect(final.body).toMatchObject({ calories: 1150, mealCount: 3, goalCalories: 1200, remainingCalories: 50 });
  });
  it("uses the profile's dailyCalorieGoal instead of 2500", async () => {
    const { app } = buildApp();
    await request(app).put("/profile").send(cut);
    const res = await request(app).get("/summary/daily?date=2026-10-26");
    // Fixture day is 1150 calories (CONTRACT.md).
    expect(res.body).toMatchObject({ calories: 1150, goalCalories: 2200, remainingCalories: 1050 });
  });

  it("goes negative when the day is over the profile goal", async () => {
    const { app } = buildApp();
    await request(app).put("/profile").send({ ...cut, dailyCalorieGoal: 1000 });
    const res = await request(app).get("/summary/daily?date=2026-10-26");
    expect(res.body).toMatchObject({ goalCalories: 1000, remainingCalories: -150 });
  });

  it("still uses the configured default when no profile is saved", async () => {
    const res = await request(buildApp({ goalCalories: 2000 }).app).get("/summary/daily?date=2026-10-26");
    expect(res.body).toMatchObject({ goalCalories: 2000, remainingCalories: 850 });
  });
});
