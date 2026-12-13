import { expect, test, type Page } from "@playwright/test";

// Match the API origin exactly so the browser's /profile navigation is untouched.
const endpoint = "http://api.e2e.test/profile";
const original = {
  goal: "cut",
  fitnessLevel: "intermediate",
  dailyCalorieGoal: 2100,
  workoutDaysPerWeek: 4,
};

const browserCopy = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("lockedin.profile") ?? "null"));

test("a missing server profile clears stale data and allows a first save", async ({ page }) => {
  await page.addInitScript((profile) => {
    localStorage.setItem("lockedin.profile", JSON.stringify(profile));
  }, original);
  await page.route(endpoint, (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
    return route.fulfill({ json: request.postDataJSON() });
  });
  await page.goto("/profile");
  await expect(page.getByTestId("profile-new")).toBeVisible();
  await expect.poll(() => browserCopy(page)).toBeNull();
  await page.getByLabel("Goal", { exact: true }).selectOption("bulk");
  await page.getByLabel("Fitness level").selectOption("advanced");
  await page.getByLabel("Daily calorie goal").fill("3000");
  await page.getByLabel("Workout days per week").fill("5");
  const put = page.waitForRequest((req) => req.url() === endpoint && req.method() === "PUT");
  await page.getByRole("button", { name: "Save profile" }).click();
  const expected = { goal: "bulk", fitnessLevel: "advanced", dailyCalorieGoal: 3000, workoutDaysPerWeek: 5 };
  expect((await put).postDataJSON()).toEqual(expected);
  await expect(page.getByTestId("profile-saved")).toContainText("3000 kcal");
  expect(await browserCopy(page)).toEqual(expected);
});

test("a failed load offers a retry that restores the server profile", async ({ page }) => {
  await page.route(endpoint, (route) => route.fulfill({ status: 503, json: { message: "Profile unavailable" } }));
  await page.goto("/profile");
  await expect(page.getByTestId("profile-load-error")).toHaveText("Profile unavailable");
  await expect(page.getByTestId("profile-form")).toHaveCount(0);
  await page.route(endpoint, (route) => route.fulfill({ json: original }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Daily calorie goal")).toHaveValue("2100");
  await expect(page.getByTestId("profile-load-error")).toHaveCount(0);
  expect(await browserCopy(page)).toEqual(original);
});

test("failed saves preserve edits and the previous browser copy until retry succeeds", async ({ page }) => {
  let failSave = true;
  await page.route(endpoint, (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: original });
    if (failSave) return route.fulfill({ status: 500, json: { message: "Could not store profile" } });
    return route.fulfill({ json: request.postDataJSON() });
  });
  await page.goto("/profile");
  const calories = page.getByLabel("Daily calorie goal");
  const save = page.getByTestId("profile-submit");
  await expect(calories).toHaveValue("2100");
  await calories.fill("2300");
  await save.click();
  await expect(page.getByTestId("profile-error")).toHaveText("Could not store profile");
  await expect(page.getByTestId("profile-saved")).toHaveCount(0);
  await expect(calories).toHaveValue("2300");
  expect(await browserCopy(page)).toEqual(original);

  failSave = false;
  await save.click();
  await expect(page.getByTestId("profile-saved")).toContainText("2300 kcal");
  await expect(page.getByTestId("profile-error")).toHaveCount(0);
  expect(await browserCopy(page)).toEqual({ ...original, dailyCalorieGoal: 2300 });
});
