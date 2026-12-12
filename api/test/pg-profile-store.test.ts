import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PgProfileStore } from "../src/pg-profile-store.js";
import { MemoryProfileStore } from "../src/profile-store.js";
import type { Profile } from "../src/types.js";
import { buildApp } from "./helpers.js";

// Runs against a real Postgres when TEST_DATABASE_URL is set (CI sets it).
// Own schema per run, separate from the meal store tests, so it never touches real data.
const url = process.env.TEST_DATABASE_URL;
const schema = `lockedin_profile_test_${process.pid}`;

const cut: Profile = {
  goal: "cut",
  fitnessLevel: "intermediate",
  dailyCalorieGoal: 2200,
  workoutDaysPerWeek: 4,
  updatedAt: "2026-12-11T21:00:00Z",
};
const bulk = { goal: "bulk", fitnessLevel: "advanced", dailyCalorieGoal: 3200, workoutDaysPerWeek: 6 } as const;

describe.skipIf(!url)("PgProfileStore", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let store: PgProfileStore;

  const newPool = () => new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = newPool();
    store = new PgProfileStore(pool);
    await store.migrate();
  });

  beforeEach(async () => {
    await admin.query(`TRUNCATE ${schema}.profiles`);
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it("can migrate more than once", async () => {
    await expect(store.migrate()).resolves.toBeUndefined();
  });

  it("returns null before the first save", async () => {
    expect(await store.get()).toBeNull();
  });

  it("saves and returns the profile in the CONTRACT.md shape", async () => {
    expect(await store.save(cut)).toEqual(cut);
    expect(await store.get()).toEqual(cut);
  });

  it("keeps one row and replaces every field on the next save", async () => {
    await store.save(cut);
    const next: Profile = { ...bulk, updatedAt: "2026-12-12T09:30:00Z" };
    expect(await store.save(next)).toEqual(next);
    expect(await store.get()).toEqual(next);
    const { rows } = await admin.query<{ count: string }>(`SELECT count(*) FROM ${schema}.profiles`);
    expect(rows[0]?.count).toBe("1");
  });

  it("keeps millisecond timestamps", async () => {
    const saved = await store.save({ ...cut, updatedAt: "2026-12-11T21:00:00.250Z" });
    expect(saved.updatedAt).toBe("2026-12-11T21:00:00.250Z");
  });

  it("rejects values outside the CONTRACT.md limits even if validation is skipped", async () => {
    // The API validates first. The table's CHECK constraints are the second line.
    await expect(store.save({ ...cut, dailyCalorieGoal: 999 })).rejects.toThrow();
    await expect(store.save({ ...cut, workoutDaysPerWeek: 8 })).rejects.toThrow();
    expect(await store.get()).toBeNull();
  });

  it("keeps the profile when the API restarts", async () => {
    await request(buildApp({ profileStore: store }).app).put("/profile").send(bulk);

    // A new pool and app over the same table, like a new deploy on Render.
    const restartedPool = newPool();
    try {
      const restarted = buildApp({ profileStore: new PgProfileStore(restartedPool) }).app;
      const res = await request(restarted).get("/profile");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject(bulk);
    } finally {
      await restartedPool.end();
    }
  });

  it("serves the same /profile and /summary/daily responses as the memory store", async () => {
    const pgApp = buildApp({ profileStore: store }).app;
    const memoryApp = buildApp({ profileStore: new MemoryProfileStore() }).app;
    const both = async (send: (app: typeof pgApp) => request.Test) => {
      const [fromPg, fromMemory] = await Promise.all([send(pgApp), send(memoryApp)]);
      expect(fromPg.status).toBe(fromMemory.status);
      // requestId is a new UUID on every request, so compare everything else.
      expect({ ...fromPg.body, requestId: null }).toEqual({ ...fromMemory.body, requestId: null });
      return fromPg;
    };

    expect((await both((app) => request(app).get("/profile"))).status).toBe(404);
    expect((await both((app) => request(app).put("/profile").send({ ...bulk, dailyCalorieGoal: 999 }))).status).toBe(400);
    expect((await both((app) => request(app).put("/profile").send(bulk))).status).toBe(200);
    expect((await both((app) => request(app).get("/profile"))).body).toMatchObject(bulk);
    const summary = await both((app) => request(app).get("/summary/daily?date=2026-10-26"));
    expect(summary.body).toMatchObject({ goalCalories: 3200, remainingCalories: 3200 - 1150 });
  });
});
