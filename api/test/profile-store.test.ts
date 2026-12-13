import { describe, expect, it } from "vitest";
import { MemoryProfileStore } from "../src/profile-store.js";
import type { Profile } from "../src/types.js";

const cut = { goal: "cut", fitnessLevel: "intermediate", dailyCalorieGoal: 2200, workoutDaysPerWeek: 4 } as const;

describe("MemoryProfileStore", () => {
  it("hands out copies so callers can't change stored data", async () => {
    const store = new MemoryProfileStore();
    const input: Profile = { ...cut, updatedAt: "2026-11-01T12:00:00Z" };
    const saved = await store.save(input);
    input.dailyCalorieGoal = 1;
    saved.dailyCalorieGoal = 2;
    const read = await store.get();
    read!.dailyCalorieGoal = 3;
    expect((await store.get())?.dailyCalorieGoal).toBe(2200);
  });
});
