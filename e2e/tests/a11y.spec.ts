import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";

// axe checks each page against WCAG 2.2 A and AA. Serious and critical violations
// fail the test; minor and moderate ones are listed in the report but don't fail it.
const PAGES = [
  { name: "dashboard", path: "/", ready: "Daily Nutrition Summary" },
  { name: "profile", path: "/profile", ready: "Your Profile" },
  { name: "workouts", path: "/workouts", ready: "Weekly workout plan" },
  { name: "404 page", path: "/this-page-does-not-exist", ready: null },
];

for (const { name, path, ready } of PAGES) {
  test(`${name} has no serious or critical accessibility violations`, async ({ page }, testInfo) => {
    await page.goto(path);
    if (ready) await expect(page.getByRole("heading", { name: ready })).toBeVisible();
    else await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();

    await testInfo.attach("axe-results", {
      body: JSON.stringify(results.violations, null, 2),
      contentType: "application/json",
    });

    const blocking = results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.impact}: ${v.id} (${v.nodes.length}) ${v.help}`);
    expect(blocking).toEqual([]);
  });
}
