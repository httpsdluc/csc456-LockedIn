# metrics

Scripts that collect sprint report numbers (PRs, reviews, reviews per PR).

- Owner: Diana

## error-counts.mjs (#20)

Counts errors by type for the sprint report.

- **Build errors:** reads the logs of every failed GitHub Actions job in the window and counts TypeScript errors (by code), ESLint errors, unit test failures, Playwright failures and flaky tests, and npm errors (by code). A failed job with none of those counts as "Step failed: <step>", so every failure shows up.
- **Service errors:** pass the API log with `--service-log`. Download it from the Render dashboard (service > Logs). It counts JSON request logs by HTTP status and unhandled errors by name, plus plain stack traces (`TypeError`, ...) and dropped Postgres connections.

```bash
node scripts/metrics/error-counts.mjs --since 2026-11-24 --until 2026-12-07 --service-log render.log
node scripts/metrics/error-counts.mjs --json            # raw output, last 14 days
node --test scripts/metrics/error-counts.test.mjs       # tests, no network needed
```

Needs the GitHub CLI (`gh auth login`). GitHub keeps job logs for 90 days; older failures still count, as "Step failed".

## github_metrics.py

Counts PRs, code reviews and reviews per PR for one sprint, overall and per person.
This fills team metrics vii, viii and ix and individual metrics ii and iii.

```bash
# Markdown summary with links, ready to paste into the report
python scripts/metrics/github_metrics.py --since 2026-11-10 --until 2026-11-23 --markdown

# Full JSON
python scripts/metrics/github_metrics.py --since 2026-11-10 --until 2026-11-23
```

Rules:

- Sprint days are New York days: `--since 2026-11-10` starts at midnight Eastern.
- A PR counts if it was opened or merged during the sprint.
- A review counts if it was submitted during the sprint. Bot reviews (Copilot,
  Dependabot), self-reviews and pending reviews are skipped. Deleted accounts
  show as `ghost`.
- `approval_count` is the approving reviews only (metric viii in the report).
- `reviews_per_pr` = reviews in the sprint / PRs in the sprint (metric ix). It
  includes reviews on PRs opened before the sprint. `reviews_per_pr_in_window`
  only counts reviews on this sprint's PRs.
- "PRs with no review yet" checks reviews from any date, so a PR reviewed
  before the sprint isn't listed.

Python 3.9+ standard library only. Set `GITHUB_TOKEN` to raise the API limit
from 60 to 5,000 requests an hour, for example `GITHUB_TOKEN=$(gh auth token)`.

Tests: `python -m unittest discover scripts/metrics`
