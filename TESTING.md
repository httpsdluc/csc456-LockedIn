# Unit tests and coverage (SCRUM-32)

Both packages use Vitest with V8 coverage. The web package also uses React Testing
Library and jsdom to test components without a browser or running API.

CI uses Node 20 for the API and Node 24 for web and end-to-end tests. Use
Node 24 locally to run both suites. Install each package's dependencies
with `npm ci`; run the commands below from the repository root.

| Command | API | Web |
| --- | --- | --- |
| Install | `npm --prefix api ci` | `npm --prefix web ci` |
| Run once with coverage | `npm --prefix api test` | `npm --prefix web test` |
| Explicit coverage command | `npm --prefix api run test:coverage` | `npm --prefix web run test:coverage` |
| Watch tests while editing | `npm --prefix api run test:watch` | `npm --prefix web run test:watch` |

Both one-shot commands fail if statements, branches, functions, or lines fall
below 80%. Reports are written relative to each package:

- Terminal: coverage table alongside test results.
- `coverage/index.html`: interactive report showing uncovered code.
- `coverage/coverage-summary.json`: percentages for automated consumers.

The API/web CI matrix runs `npm test`, enforcing these thresholds. Publishing
coverage comments is handled separately from test execution, as described below.

## Test scope

- API: validation, UTC date helpers, fixtures, and the in-memory store have unit
  tests; Supertest also exercises HTTP routes in the same suite. No external
  database or server process is needed. Coverage includes `src/**/*.ts` except
  `server.ts`, which only wires environment variables and starts the listener.
- Web: tests cover the page, dashboard, meal form, and API client. Live API calls
  are mocked. Tests default to demo mode even if a deployment API URL is present;
  connected-mode tests explicitly set their own URL. Coverage includes the page,
  components, and library logic, excluding static fixtures. The root layout is
  framework/font wiring and is outside this coverage scope.

Put API unit tests in `api/test/*.test.ts`, API integration tests in
`api/test/integration/**/*.test.ts`, and frontend tests in
`web/test/*.test.ts` or `web/test/*.test.tsx`. Test observable behavior and error
cases, and keep mocks isolated between tests. Browser UI tests are maintained
separately in `e2e/` under SCRUM-35.

## PR coverage comments (SCRUM-33)

CI uploads each package's JSON summary as `coverage-api` or `coverage-web`, even
when tests fail. The `PR coverage comment` workflow runs after CI finishes and
creates or updates one bot comment with statements, branches, functions, and
lines for both packages, plus the commit and a link to the CI run. Missing or
invalid reports are marked **Unavailable**, never silently reported as 0%.
Percentages are informational; failing tests and coverage thresholds still fail CI.

The publisher uses `workflow_run`, reads reporting code only from the default
branch, and never installs or executes PR code or artifact contents. PR CI has a
read-only token; only the separate publisher has permission to comment. PR
identity comes from GitHub's API, not a file supplied by a PR. Reports for older
commits, closed PRs, or superseded run attempts do not replace the current comment.
Fork PRs are supported through commit-to-PR lookup when the run has no PR metadata.

GitHub only triggers `workflow_run` workflows once they exist on the default
branch. Therefore, the first coverage comment will appear after this reporting
setup is merged into `main` and a PR's CI runs again. Rerun CI (not just the
publisher) to generate fresh artifacts. Reports are retained for 14 days.

Run the publisher's local tests without installing dependencies:

```bash
node --test .github/scripts/post-coverage.test.cjs
```

After merging, verify on a PR that the displayed values match the two downloaded
coverage artifacts, then push another commit and confirm the same comment is
updated. A failing run or missing report should be identified clearly. Confirm
fork behavior on a fork PR after any required maintainer approval for CI.

## API integration tests and pass rate (SCRUM-34)

The Supertest integration tests cover health, meals, profiles, and daily
summaries. Profile tests exercise GET and PUT through Express, including
rejected replacements, storage failures, and how goal changes affect remaining
calories as meals are logged and deleted. Each test uses fresh in-memory stores
and a fixed clock. PostgreSQL integration tests run separately when
`TEST_DATABASE_URL` is configured. CI provides a PostgreSQL instance for
these database-dependent tests.
From the repository root:

```bash
# Run only the integration tests, then calculate their pass rate.
npm --prefix api run test:integration
npm --prefix api run integration:pass-rate

# Run unit and integration tests once, with combined API coverage.
npm --prefix api test
npm --prefix api run integration:pass-rate

# Test the reporter itself (no dependency installation needed).
node --test api/scripts/integration-pass-rate.test.mjs
```

Vitest writes `api/test-results/tests.json`. The reporter selects only test files
under `test/integration/`. For example, `test/integration/profile.test.ts`
counts toward the pass rate. The direct store and validation tests in
`test/profile-store.test.ts` and `test/profile-validation.test.ts` count only
toward the full API suite.
It writes `api/test-results/integration-pass-rate.json` and, in GitHub Actions,
appends a table to the API job summary. Reports are ignored by Git using the
existing `test-results/` rule. One-shot test commands clear old reports before
typechecking so a startup failure cannot reuse a previous successful result.

Pass rate is `passed / total discovered integration assertions * 100`, rounded
to two decimal places. Failed, skipped, disabled, pending, and todo tests remain
in the denominator. Duration is the sum of integration file durations, not wall
time for the full API run (files may run in parallel). Incomplete file collection
or zero tests produces an unavailable percentage instead of a misleading 100%.

CI runs the complete API suite **once**, preserving combined coverage reports
and SCRUM-33 comments. Reporting and report upload use `always()` so failures do
not hide results. Artifacts are named `api-integration-results` and retained for
14 days. Missing/malformed reports, missing files, zero tests, skips, failed
tests, or a failed API test step cause reporting to fail. CI passes the original
test step outcome to catch runner and coverage errors that Vitest JSON alone
may not reflect. Locally, always check the test command's exit code as well as
the reporting command. A 100% integration pass rate does not override a unit-test,
coverage, or build failure elsewhere in the API job.

## Accessibility and Lighthouse

### axe checks (`e2e/tests/a11y.spec.ts`)

Runs [axe](https://github.com/dequelabs/axe-core) through `@axe-core/playwright` on the dashboard,
profile, workouts and 404 pages, on desktop and mobile, against WCAG 2.0, 2.1 and 2.2 A and AA rules.
Any serious or critical violation fails the test. Every page's full axe result is attached to the
Playwright report, so minor and moderate findings are still visible.

```bash
cd e2e && npx playwright test tests/a11y.spec.ts
```

Dec 14, 2026, on `main` at `26ceaf2`: 8 of 8 pass, with no violations at any impact level.

### Lighthouse scores

Lighthouse 12.8.2 on the live site (https://lockedin-sage.vercel.app), Dec 14, 2026, on `main` at `26ceaf2`.
Mobile uses Lighthouse's default throttled phone; desktop uses `--preset=desktop`.

| Page | Device | Performance | Accessibility | Best practices | SEO |
| --- | --- | ---: | ---: | ---: | ---: |
| `/` | Mobile | 99 | 100 | 100 | 100 |
| `/` | Desktop | 100 | 100 | 100 | 100 |
| `/profile` | Mobile | 99 | 100 | 100 | 100 |
| `/profile` | Desktop | 100 | 100 | 100 | 100 |
| `/workouts` | Mobile | 99 | 100 | 100 | 100 |
| `/workouts` | Desktop | 100 | 100 | 100 | 100 |

To rerun one page:

```bash
npx lighthouse@12 https://lockedin-sage.vercel.app/ --only-categories=performance,accessibility,best-practices,seo --view
npx lighthouse@12 https://lockedin-sage.vercel.app/ --preset=desktop --only-categories=performance,accessibility,best-practices,seo --view
```

Scores move a few points between runs, mostly performance, so record the date and commit with each set.
