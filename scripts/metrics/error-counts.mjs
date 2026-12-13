#!/usr/bin/env node
// Counts errors by type for the sprint report (#20):
//   Build errors:   from the logs of failed GitHub Actions jobs (CI, e2e, deploy).
//   Service errors: from an API log file, e.g. downloaded from the Render dashboard.
//
// Usage:
//   node scripts/metrics/error-counts.mjs [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--repo owner/name]
//                                         [--service-log path] [--json]
//
// Build errors need the GitHub CLI (`gh auth login`). Defaults: the last 14 days, the repo
// of the current checkout. --service-log is optional; pass "-" to read it from stdin.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// GitHub Actions prefixes every log line with an ISO timestamp; Render's download does too.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/;
const lines = (text) => text.split(/\r?\n/).map((l) => l.replace(TIMESTAMP, ""));

const add = (counts, type, n = 1) => {
  if (n > 0) counts[type] = (counts[type] ?? 0) + n;
  return counts;
};

/**
 * Counts the errors in one failed job's log, by type. If nothing recognizable is in it,
 * counts one "step failed: <name>" so every failed job shows up somewhere.
 */
export function classifyBuildLog(text, failedStep = "unknown step") {
  const counts = {};
  for (const line of lines(text)) {
    let m;
    if ((m = /error (TS\d{4})/.exec(line))) add(counts, `TypeScript ${m[1]}`);
    else if (/^\s*\d+:\d+\s+error\s/.test(line)) add(counts, "ESLint error");
    else if ((m = /^\s*Tests?\s+(\d+) failed/.exec(line))) add(counts, "Unit test failure", Number(m[1]));
    else if ((m = /^\s+(\d+) failed\s*$/.exec(line))) add(counts, "UI (Playwright) test failure", Number(m[1]));
    // Passed only on retry. Counted because the pass-rate step fails the job on them.
    else if ((m = /^\s+(\d+) flaky\s*$/.exec(line))) add(counts, "UI (Playwright) flaky test", Number(m[1]));
    else if ((m = /^npm (?:ERR!|error) code (\S+)/.exec(line))) add(counts, `npm ${m[1]}`);
    else if (/^##\[error\].*timed out|exceeded the maximum execution time/i.test(line)) add(counts, "Timeout");
  }
  if (Object.keys(counts).length === 0) add(counts, `Step failed: ${failedStep}`);
  return counts;
}

/**
 * Counts errors in an API log. Understands the JSON request logs (one object per line,
 * with level, msg, status) and plain stack traces from console.error.
 */
export function countServiceLog(text) {
  const counts = {};
  for (const line of lines(text)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry = null;
    if (trimmed.startsWith("{")) {
      try {
        entry = JSON.parse(trimmed);
      } catch {
        // not JSON after all; fall through to the plain-text checks
      }
    }
    if (entry) {
      if (entry.msg === "unhandled error") add(counts, `Unhandled ${entry.error?.name ?? "error"}`);
      else if (entry.msg === "request aborted") add(counts, "Request aborted");
      else if (entry.msg === "request" && entry.status >= 400) add(counts, `HTTP ${entry.status}`);
      else if (entry.level === "error") add(counts, `Error log: ${entry.msg ?? "unknown"}`);
      continue;
    }
    let m;
    if (/postgres idle client error/.test(trimmed)) add(counts, "Postgres connection dropped");
    else if ((m = /^(?:Uncaught )?([A-Z]\w*Error)(?::|$)/.exec(trimmed))) add(counts, m[1]);
    else if (/Unhandled 'error' event/.test(trimmed)) add(counts, "Process crash (unhandled error event)");
  }
  return counts;
}

const merge = (into, from) => {
  for (const [type, n] of Object.entries(from)) add(into, type, n);
  return into;
};
const sortCounts = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

function buildErrors({ repo, since, until }) {
  const gh = (path, jq) =>
    execFileSync("gh", ["api", "--paginate", path, "--jq", jq], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  const runs = gh(
    `repos/${repo}/actions/runs?status=failure&per_page=100&created=${since}..${until}`,
    ".workflow_runs[] | [.id, .name] | @tsv",
  )
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"));

  const counts = {};
  const jobs = [];
  for (const [runId, workflow] of runs) {
    const failed = gh(
      `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
      '.jobs[] | select(.conclusion == "failure") | [.id, .name, .html_url, ([.steps[]? | select(.conclusion == "failure") | .name][0] // "unknown step")] | @tsv',
    )
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("\t"));
    for (const [jobId, name, url, step] of failed) {
      let log = "";
      try {
        log = execFileSync("gh", ["api", `repos/${repo}/actions/jobs/${jobId}/logs`], {
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        // GitHub deletes logs after the retention period; still count the failure.
      }
      const found = classifyBuildLog(log, step);
      merge(counts, found);
      jobs.push({ workflow, job: name, step, url, errors: found });
    }
  }
  return { failedRuns: runs.length, failedJobs: jobs.length, counts, jobs };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const day = (d) => d.toISOString().slice(0, 10);
  const since = opt("since", day(new Date(Date.now() - 14 * 864e5)));
  const until = opt("until", day(new Date()));
  const serviceLog = opt("service-log");
  const repo =
    opt("repo") ??
    execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], { encoding: "utf8" }).trim();

  const build = buildErrors({ repo, since, until });
  const service = serviceLog ? countServiceLog(readFileSync(serviceLog === "-" ? 0 : serviceLog, "utf8")) : null;

  if (args.includes("--json")) {
    console.log(JSON.stringify({ repo, since, until, build, service }, null, 2));
    return;
  }

  const table = (counts) => {
    const rows = sortCounts(counts);
    if (!rows.length) return "| (none) | 0 |";
    return rows.map(([type, n]) => `| ${type} | ${n} |`).join("\n");
  };
  console.log(`## Errors by type, ${since} to ${until} (${repo})\n`);
  console.log(`### Build (${build.failedJobs} failed jobs in ${build.failedRuns} failed runs)\n`);
  console.log("| Type | Count |\n|---|---|");
  console.log(table(build.counts));
  for (const j of build.jobs) {
    console.log(`\n- ${j.workflow} / ${j.job}, step "${j.step}": ${sortCounts(j.errors).map(([t, n]) => `${t} x${n}`).join(", ")} (${j.url})`);
  }
  console.log("\n### Service\n");
  if (!service) {
    console.log("Not counted: pass --service-log with the API log file (Render dashboard > Logs > download).");
  } else {
    console.log("| Type | Count |\n|---|---|");
    console.log(table(service));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
