// Measures workout plan quality against a running API and prints a report.
//
//   npm run quality:workouts -- --reviews
//
// The API holds its own OpenRouter key; this script never reads or needs one.
import {
  checkPlan,
  checkRevisedPlan,
  reviewScenarios,
  sampleProfiles,
  summarize,
  type Action,
  type Plan,
  type PlanSample,
  type Profile,
  type ReviewSample,
  type Summary,
} from "./workoutQuality.js";

// A review can take up to 45 s (three 15 s provider calls when increase_volume retries once),
// so leave room above that for network time.
const timeoutMs = 60_000;

const args = process.argv.slice(2);

function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlanBody(value: unknown): value is Plan & { source?: unknown } {
  return isRecord(value) && Array.isArray(value.sessions);
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const baseUrl = (flag("base-url") ?? "http://localhost:3001").replace(/\/+$/, "");
const samples = Number(flag("samples") ?? 9);
const withReviews = args.includes("--reviews");
const asJson = args.includes("--json");

if (!Number.isInteger(samples) || samples < 1) fail("--samples must be a positive integer");

async function post(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, body: payload };
}

/** True when the request hit timeoutMs, as opposed to the API being unreachable. */
function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

const timeoutMessage = `timed out after ${timeoutMs / 1000} s`;

function describeProfile(profile: Profile): string {
  return `${profile.goal} / ${profile.fitnessLevel} / ${profile.equipment}, ${profile.workoutDaysPerWeek} days`;
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|");
}

function markdown(summary: Summary, plans: PlanSample[], reviews: ReviewSample[]): string {
  const lines = [
    "# Workout quality report",
    "",
    `Target: ${baseUrl}`,
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Plans sampled | ${summary.plans} |`,
    `| AI plans | ${summary.ai} (${summary.aiShare}%) |`,
    `| Fallback plans | ${summary.fallback} (${summary.fallbackShare}%) |`,
    `| AI plans passing all rules | ${summary.aiPassing}/${summary.ai} (${summary.aiPassRate}%) |`,
    `| All plans passing all rules | ${summary.passing}/${summary.plans - summary.planErrors} (${summary.passRate}%) |`,
    `| Latency p50 / p95 / max | ${summary.latency.p50} / ${summary.latency.p95} / ${summary.latency.max} ms |`,
    `| Request errors | ${summary.planErrors} |`,
  ];

  if (summary.reviews.total > 0) {
    lines.push(
      `| Review actions matching expectation | ${summary.reviews.matched}/${summary.reviews.total} (${summary.reviews.matchRate}%) |`,
      `| Review errors | ${summary.reviews.errors} |`,
    );
  }

  const failing = plans.filter((sample) => sample.violations.length > 0 || sample.source === "error");
  lines.push("", "## Failing plans", "");
  if (failing.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Profile | Source | Violations |", "| --- | --- | --- |");
    for (const sample of failing) {
      const detail = sample.source === "error"
        ? `${sample.error ?? "request failed"}`
        : sample.violations.join("; ");
      lines.push(`| ${cell(describeProfile(sample.profile))} | ${sample.source} | ${cell(detail)} |`);
    }
  }

  if (reviews.length > 0) {
    lines.push("", "## Review scenarios", "", "| Scenario | Expected | Got | Match |", "| --- | --- | --- | --- |");
    for (const review of reviews) {
      const got = review.action !== null
        ? (review.error !== undefined ? `${review.action} (${review.error})` : review.action)
        : (review.error ?? "no action");
      lines.push(
        `| ${cell(review.name)} | ${review.expected} | ${cell(got)} | ${review.error === undefined && review.action === review.expected ? "yes" : "no"} |`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const plans: PlanSample[] = [];
  const reviews: ReviewSample[] = [];
  let aiPlan: { profile: Profile; plan: Plan } | null = null;

  for (const profile of sampleProfiles(samples)) {
    const startedAt = performance.now();
    let response: { status: number; body: unknown };
    try {
      response = await post("/workouts/plan", profile);
    } catch (error) {
      // A timeout is one failed sample: record it and keep the results collected so far.
      if (isTimeout(error)) {
        plans.push({ profile, source: "error", latencyMs: performance.now() - startedAt, violations: [], error: timeoutMessage });
        continue;
      }
      fail(`API not reachable at ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const latencyMs = performance.now() - startedAt;

    if (response.status !== 200 || !isPlanBody(response.body)) {
      plans.push({ profile, source: "error", latencyMs, violations: [], error: `HTTP ${response.status}` });
      continue;
    }

    const plan: Plan = { sessions: response.body.sessions };
    const source = response.body.source === "ai" ? "ai" : "fallback";
    plans.push({ profile, source, latencyMs, violations: checkPlan(profile, plan) });
    if (source === "ai" && aiPlan === null) aiPlan = { profile, plan };
  }

  if (withReviews) {
    if (aiPlan === null) {
      process.stderr.write("No AI plan was returned, so the review scenarios were skipped.\n");
    } else {
      for (const scenario of reviewScenarios(aiPlan.plan, new Date())) {
        const body = { ...aiPlan.profile, plan: aiPlan.plan, checkIns: scenario.checkIns };
        let response: { status: number; body: unknown };
        try {
          response = await post("/workouts/review", body);
        } catch (error) {
          if (isTimeout(error)) {
            reviews.push({ name: scenario.name, expected: scenario.expected, action: null, error: timeoutMessage });
            continue;
          }
          fail(`API not reachable at ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (response.status !== 200) {
          reviews.push({ name: scenario.name, expected: scenario.expected, action: null, error: `HTTP ${response.status}` });
          continue;
        }
        const action = isRecord(response.body) && typeof response.body.action === "string"
          ? (response.body.action as Action)
          : null;
        let error: string | undefined;
        if (action !== null && action !== "keep_plan") {
          const revised = isRecord(response.body) && isPlanBody(response.body.plan)
            ? { sessions: response.body.plan.sessions }
            : null;
          const violations = revised === null
            ? ["missing revised plan"]
            : checkRevisedPlan(aiPlan.profile, action, revised);
          if (violations.length > 0) error = violations.join("; ");
        }
        reviews.push(
          error !== undefined
            ? { name: scenario.name, expected: scenario.expected, action, error }
            : { name: scenario.name, expected: scenario.expected, action },
        );
      }
    }
  }

  const summary = summarize({ plans, reviews });
  process.stdout.write(
    asJson ? `${JSON.stringify({ summary, plans, reviews }, null, 2)}\n` : markdown(summary, plans, reviews),
  );
}

await main();
