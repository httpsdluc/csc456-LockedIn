import { expect, test, type Page } from "@playwright/test";
import { dailySummary } from "../../web/lib/fixtures";

const calories = (page: Page) => page.getByLabel("Daily calorie goal");
const days = (page: Page) => page.getByLabel("Workout days per week");
const save = (page: Page) => page.getByRole("button", { name: "Save profile" }).click();

test.beforeEach(async ({ page }) => {
  // Enter through the hydrated dashboard and confirm browser-only saves.
  await page.goto("/");
  await expect(page.getByTestId("data-status")).toContainText("Demo mode");
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(page.getByTestId("profile-form")).toContainText("Saved in this browser");
});

test("a new profile and subsequent edits survive reloads", async ({ page }) => {
  const goal = page.getByLabel("Goal", { exact: true });
  const level = page.getByLabel("Fitness level");
  await expect(page.getByTestId("profile-new")).toBeVisible();
  await goal.selectOption("bulk");
  await level.selectOption("intermediate");
  await calories(page).fill("2800");
  await days(page).fill("4");
  await save(page);
  await expect(page.getByTestId("profile-saved")).toContainText("2800 kcal");

  await page.reload();
  await expect(goal).toHaveValue("bulk");
  await expect(level).toHaveValue("intermediate");
  await expect(calories(page)).toHaveValue("2800");
  await expect(days(page)).toHaveValue("4");
  await expect(page.getByTestId("profile-new")).toHaveCount(0);

  await level.selectOption("advanced");
  await days(page).fill("7");
  await save(page);
  await expect(page.getByTestId("profile-saved")).toBeVisible();
  await page.reload();
  await expect(level).toHaveValue("advanced");
  await expect(days(page)).toHaveValue("7");
});

test("saving a goal updates the dashboard and remaining calories", async ({ page }) => {
  const target = 2200;
  await calories(page).fill(String(target));
  await save(page);
  await page.getByRole("link", { name: "Go to your dashboard" }).click();
  await expect(page.getByTestId("stat-daily-goal")).toHaveText(String(target));
  await expect(page.getByTestId("stat-remaining-calories")).toHaveText(String(target - dailySummary.calories));
  await expect(page.getByTestId("stat-progress")).toHaveText(`${Math.round(dailySummary.calories / target * 100)}%`);
});

for (const [field, input, invalid, valid, message] of [
  ["calorie goal", calories, ["", "999", "6001", "2200.5"], "1000", "Daily calorie goal must be a whole number from 1000 to 6000."],
  ["workout days", days, ["", "-1", "8", "2.5"], "0", "Workout days per week must be a whole number from 0 to 7."],
] as const) {
  test(`invalid ${field} cannot overwrite a saved profile`, async ({ page }) => {
    await input(page).fill(valid);
    await save(page);
    await expect(page.getByTestId("profile-saved")).toBeVisible();
    for (const value of invalid) {
      await input(page).fill(value);
      await save(page);
      await expect(page.getByTestId("profile-error")).toHaveText(message);
      await expect(page.getByTestId("profile-saved")).toHaveCount(0);
      await page.reload();
      await expect(input(page)).toHaveValue(valid);
    }
  });
}
