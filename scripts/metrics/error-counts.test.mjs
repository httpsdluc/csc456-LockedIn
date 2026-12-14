// Run with: node --test scripts/metrics/error-counts.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyBuildLog, countServiceLog } from "./error-counts.mjs";

const ts = (line) => `2026-12-12T17:10:11.8144041Z ${line}`;

test("counts Playwright failures from the summary line, not each retry", () => {
  const log = [
    ts("  ✘  21 [workouts-desktop] › tests/workouts.spec.ts:83:7 › generating a plan (1.3s)"),
    ts("  ✘  27 [workouts-mobile] › tests/workouts.spec.ts:83:7 › generating a plan (1.3s)"),
    ts("    Error: expect(received).toEqual(expected) // deep equality"),
    ts("  2 failed"),
    ts("  27 passed (40.2s)"),
    ts("##[error]Process completed with exit code 1."),
  ].join("\n");
  assert.deepEqual(classifyBuildLog(log, "UI tests"), { "UI (Playwright) test failure": 2 });
});

test("counts npm errors once per error code", () => {
  const log = [
    ts("npm error code EUSAGE"),
    ts("npm error"),
    ts("npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync."),
  ].join("\n");
  assert.deepEqual(classifyBuildLog(log, "Install"), { "npm EUSAGE": 1 });
});

test("counts TypeScript errors by code, ESLint errors and Vitest failures", () => {
  const log = [
    ts("src/pg-store.ts(1,16): error TS2307: Cannot find module 'pg'"),
    ts("src/app.ts(9,3): error TS2307: Cannot find module 'x'"),
    ts("src/app.ts(72,23): error TS7006: Parameter 'err' implicitly has an 'any' type."),
    ts("  12:5  error  'x' is assigned a value but never used  no-unused-vars"),
    ts("      Tests  3 failed | 90 passed (93)"),
  ].join("\n");
  assert.deepEqual(classifyBuildLog(log), {
    "TypeScript TS2307": 2,
    "TypeScript TS7006": 1,
    "ESLint error": 1,
    "Unit test failure": 3,
  });
});

test("counts flaky Playwright tests, which still fail the job", () => {
  const log = [ts("  4 flaky"), ts("  24 passed (23.7s)"), ts("UI tests: 24/28 passed (85.7%), 4 flaky")].join("\n");
  assert.deepEqual(classifyBuildLog(log, "UI tests"), { "UI (Playwright) flaky test": 4 });
});

test("falls back to the failed step when nothing is recognized", () => {
  const log = ts("##[error]Process completed with exit code 1.");
  assert.deepEqual(classifyBuildLog(log, "Slowest queries from the test run"), {
    "Step failed: Slowest queries from the test run": 1,
  });
  assert.deepEqual(classifyBuildLog("", "Require web app"), { "Step failed: Require web app": 1 });
});

test("counts JSON request logs by status and unhandled errors by name", () => {
  const log = [
    '{"time":"2026-11-23T17:50:42.774Z","level":"info","msg":"request","method":"GET","path":"/meals","status":200,"durationMs":3}',
    '{"time":"2026-11-23T17:50:42.774Z","level":"warn","msg":"request","method":"DELETE","path":"/meals/abc","status":404,"durationMs":5.2}',
    '{"level":"warn","msg":"request","status":400}',
    '{"level":"warn","msg":"request","status":400}',
    '{"level":"error","msg":"unhandled error","error":{"name":"Error","message":"connection refused"}}',
    '{"level":"error","msg":"request","status":500}',
    '{"level":"warn","msg":"request aborted","path":"/meals"}',
  ].join("\n");
  assert.deepEqual(countServiceLog(log), {
    "HTTP 404": 1,
    "HTTP 400": 2,
    "HTTP 500": 1,
    "Unhandled Error": 1,
    "Request aborted": 1,
  });
});

test("counts plain-text errors from before JSON logging, with timestamps", () => {
  const log = [
    ts("storage: postgres (seeded 3 meals, pg_stat_statements off)"),
    ts("TypeError: Cannot read properties of undefined (reading 'id')"),
    ts("    at /opt/render/project/src/api/dist/app.js:40:12"),
    ts("postgres idle client error: terminating connection due to administrator command"),
    ts("RangeError: Invalid time value"),
    ts("TypeError: x is not a function"),
  ].join("\n");
  assert.deepEqual(countServiceLog(log), {
    TypeError: 2,
    RangeError: 1,
    "Postgres connection dropped": 1,
  });
});
