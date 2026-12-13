# metrics

Scripts that collect sprint report numbers (PRs, reviews, reviews per PR).

- Owner: Diana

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
