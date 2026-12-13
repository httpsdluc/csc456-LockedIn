import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { needsTls, PgMealStore } from "../src/pg-store.js";

// No database needed: these run on every `npm test`.

describe("needsTls", () => {
  it.each([
    "postgres://localhost:5432/lockedin",
    "postgres://postgres@localhost:5432/lockedin",
    "postgres://u:p@127.0.0.1:5432/x",
    "postgres://u:p@[::1]:5432/x",
    "postgresql:///lockedin",
    "postgres://u:p@db:5432/x",
  ])("is off for local database %s", (url) => {
    expect(needsTls(url)).toBe(false);
  });

  it.each([
    "postgres://u:p@dpg-abc123-a.oregon-postgres.render.com/lockedin",
    "postgres://u:p@ep-cool-name.us-east-2.aws.neon.tech/neondb",
  ])("is on for hosted database %s", (url) => {
    expect(needsTls(url)).toBe(true);
  });
});

describe("PgMealStore pool errors", () => {
  it("logs an idle client error instead of crashing the process", () => {
    const pool = new pg.Pool({ connectionString: "postgres://localhost:1/none" });
    new PgMealStore(pool);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    // With no "error" listener, emit() throws, which is what kills Node.
    expect(() => pool.emit("error", new Error("terminating connection"))).not.toThrow();
    expect(log).toHaveBeenCalledWith("postgres idle client error:", "terminating connection");

    log.mockRestore();
  });
});
