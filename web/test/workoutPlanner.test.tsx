import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import WorkoutsPage from "../app/workouts/page";
import { PROFILE_STORAGE_KEY } from "../lib/profile";

const plan = {
  sessions: ["Full body", "Upper body", "Lower body", "Mobility"].map((title) => ({
    title, exercises: [{ name: "Squat", sets: 2, target: "8 reps" }],
  })),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const workoutKey = "lockedin.workouts.v1";
const profile = {
  goal: "cut", fitnessLevel: "beginner", workoutDaysPerWeek: 4, dailyCalorieGoal: 2400,
};
const savedWorkout = {
  plan, equipment: "dumbbells", sessionMinutes: 45, focus: "balanced",
  startedWeek: "2026-11-16",
  checkIns: [{ week: "2026-11-16", session: 1, result: "completed" }],
};

function openSavedPlan() {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem(workoutKey, JSON.stringify(savedWorkout));
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  render(<WorkoutsPage />);
  return fetch;
}

function failNextSave() {
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Storage full", "QuotaExceededError");
  });
}

function clickButton(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function proposeChange() {
  const fetch = openSavedPlan();
  const revised = {
    sessions: [{ title: "Mobility", exercises: [{ name: "Stretch", sets: 1, target: "30 seconds" }] }],
  };
  fetch.mockResolvedValueOnce(Response.json({ action: "reduce_volume", plan: revised }));
  clickButton("Review my week");
  return screen.findByRole("region", { name: /Proposed plan/ });
}

it("omits browser-specific workouts and profile details from server markup", () => {
  localStorage.setItem(workoutKey, JSON.stringify(savedWorkout));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  const html = renderToString(<WorkoutsPage />);
  expect(html).toContain("fitness profile");
  expect(html).not.toContain("Current plan");
});

it("offers setup when workout storage is unreadable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Storage blocked", "SecurityError");
  });
  render(<WorkoutsPage />);
  expect(screen.getByRole("link", { name: "fitness profile" })).toBeVisible();
  expect(screen.getByTestId("generate-workout")).toBeDisabled();
});

it("allows a fresh plan when the stored workout is malformed", () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem(workoutKey, "{");
  render(<WorkoutsPage />);
  expect(screen.getByTestId("generate-workout")).toBeEnabled();
  expect(screen.queryByText("Current plan")).not.toBeInTheDocument();
});

it("links to profile settings when there are no workout days", () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ ...profile, workoutDaysPerWeek: 0 }));
  render(<WorkoutsPage />);
  expect(screen.getByText(/Set at least one workout day/)).toBeVisible();
  expect(screen.getByRole("link", { name: "profile" })).toHaveAttribute("href", "/profile");
  expect(screen.getByTestId("generate-workout")).toBeDisabled();
});

it("keeps the saved workout and check-ins when replacement is cancelled", () => {
  const fetch = openSavedPlan();
  clickButton("Start a new plan");
  clickButton("Cancel");
  expect(screen.queryByTestId("generate-workout")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Workout 1 check-in")).toHaveValue("completed");
  expect(fetch).not.toHaveBeenCalled();
});

it("preserves a plan changed in another tab during generation", async () => {
  const fetch = openSavedPlan();
  fetch.mockResolvedValueOnce(Response.json(plan));
  clickButton("Start a new plan");
  clickButton("Generate workout plan");
  const newer = JSON.stringify({ ...savedWorkout, equipment: "bodyweight" });
  localStorage.setItem(workoutKey, newer);
  expect(await screen.findByRole("alert")).toHaveTextContent(/changed in another tab/);
  expect(localStorage.getItem(workoutKey)).toBe(newer);
});

it("keeps replacement open for retry if the new plan cannot be saved", async () => {
  const fetch = openSavedPlan();
  fetch.mockResolvedValueOnce(Response.json(plan));
  clickButton("Start a new plan");
  failNextSave();
  clickButton("Generate workout plan");
  expect(await screen.findByRole("alert")).toHaveTextContent(/Could not save/);
  expect(screen.getByTestId("generate-workout")).toBeEnabled();
  expect(localStorage.getItem(workoutKey)).toBe(JSON.stringify(savedWorkout));
});

it("retains a check-in after a failed removal and clears it on retry", () => {
  openSavedPlan();
  const checkIn = screen.getByLabelText("Workout 1 check-in");
  failNextSave();
  fireEvent.change(checkIn, { target: { value: "" } });
  expect(screen.getByRole("alert")).toHaveTextContent(/Could not save/);
  expect(checkIn).toHaveValue("completed");
  fireEvent.change(checkIn, { target: { value: "" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(checkIn).toHaveValue("");
  expect(screen.getByRole("button", { name: "Review my week" })).toBeDisabled();
});

it("keeps check-ins when the review recommends no change", async () => {
  const fetch = openSavedPlan();
  fetch.mockResolvedValueOnce(Response.json({ action: "keep_plan", plan: null }));
  clickButton("Review my week");
  expect(await screen.findByRole("status")).toHaveTextContent(/Keep your current plan/);
  expect(screen.queryByText(/Proposed plan/)).not.toBeInTheDocument();
  expect(localStorage.getItem(workoutKey)).toBe(JSON.stringify(savedWorkout));
});

it("dismisses a proposed change without resetting progress", async () => {
  const proposal = await proposeChange();
  expect(within(proposal).getByText(/Stretch · 1 set × 30 seconds/)).toBeVisible();
  clickButton("Keep current plan");
  expect(proposal).not.toBeInTheDocument();
  expect(localStorage.getItem(workoutKey)).toBe(JSON.stringify(savedWorkout));
});

it("keeps the proposal available when accepting it fails to save", async () => {
  const proposal = await proposeChange();
  failNextSave();
  clickButton("Accept updated plan");
  expect(screen.getByRole("alert")).toHaveTextContent(/Could not save/);
  expect(proposal).toBeVisible();
  expect(localStorage.getItem(workoutKey)).toBe(JSON.stringify(savedWorkout));
  clickButton("Accept updated plan");
  expect(proposal).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Updated workout plan saved.");
});

it("does not overwrite another tab's check-ins before the storage event arrives", () => {
  openSavedPlan();
  const newer = JSON.stringify({ ...savedWorkout, checkIns: [] });
  localStorage.setItem(workoutKey, newer);
  fireEvent.change(screen.getByLabelText("Workout 2 check-in"), { target: { value: "completed" } });
  expect(localStorage.getItem(workoutKey)).toBe(newer);
});

it("does not apply a stale proposal after another tab updates the plan", async () => {
  await proposeChange();
  const newer = JSON.stringify({ ...savedWorkout, sessionMinutes: 30 });
  localStorage.setItem(workoutKey, newer);
  clickButton("Accept updated plan");
  expect(localStorage.getItem(workoutKey)).toBe(newer);
});

it("keeps profile setup available when the profile server is unreachable", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("Offline"));
  vi.stubGlobal("fetch", fetch);
  render(<WorkoutsPage />);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("link", { name: "fitness profile" })).toHaveAttribute("href", "/profile");
  expect(screen.getByTestId("generate-workout")).toBeDisabled();
});

it("uses the saved profile, remembers check-ins, and applies a revised plan only on acceptance", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));

  const revised = { sessions: plan.sessions.slice(0, 3) };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(plan))
    .mockResolvedValueOnce(Response.json({ action: "adjust_schedule", plan: revised }));
  vi.stubGlobal("fetch", fetch);

  const initial = render(<WorkoutsPage />);
  fireEvent.change(screen.getByLabelText("Available equipment"), { target: { value: "dumbbells" } });
  expect(screen.getByLabelText("Session length")).toHaveValue("45");
  expect(screen.getByLabelText("Focus")).toHaveValue("balanced");
  fireEvent.change(screen.getByLabelText("Session length"), { target: { value: "30" } });
  fireEvent.change(screen.getByLabelText("Focus"), { target: { value: "upper_body" } });
  fireEvent.click(screen.getByRole("button", { name: "Generate workout plan" }));
  await screen.findByText("Workout plan saved.");
  expect(fetch).toHaveBeenNthCalledWith(1, "https://api.example.test/workouts/plan", expect.objectContaining({
    body: JSON.stringify({ goal: "cut", fitnessLevel: "beginner", workoutDaysPerWeek: 4, equipment: "dumbbells", sessionMinutes: 30, focus: "upper_body" }),
  }));
  fireEvent.change(screen.getByLabelText("Workout 4 check-in"), { target: { value: "schedule_conflict" } });
  initial.unmount();

  vi.setSystemTime(new Date("2026-11-23T12:00:00Z"));
  render(<WorkoutsPage />);
  fireEvent.change(screen.getByLabelText("Week starting"), { target: { value: "2026-11-16" } });
  expect(screen.getByLabelText("Workout 4 check-in")).toHaveValue("schedule_conflict");
  fireEvent.change(screen.getByLabelText("Week starting"), { target: { value: "2026-11-23" } });
  fireEvent.change(screen.getByLabelText("Workout 4 check-in"), { target: { value: "schedule_conflict" } });
  fireEvent.click(screen.getByRole("button", { name: "Review my week" }));

  const proposal = await screen.findByRole("region", { name: /proposed plan/i });
  const active = screen.getByRole("region", { name: "Current plan" });
  expect(within(proposal).queryByText(/Workout 4/)).not.toBeInTheDocument();
  expect(within(active).getByText(/Workout 4/)).toBeInTheDocument();
  expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body)).checkIns).toEqual([
    { week: "2026-11-16", session: 4, result: "schedule_conflict" },
    { week: "2026-11-23", session: 4, result: "schedule_conflict" },
  ]);
  expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toMatchObject({ sessionMinutes: 30, focus: "upper_body" });
  fireEvent.click(within(proposal).getByRole("button", { name: "Accept updated plan" }));
  expect(within(active).queryByText(/Workout 4/)).not.toBeInTheDocument();
  expect(screen.getByText("Updated workout plan saved.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review my week" })).toBeDisabled();

  fetch.mockResolvedValueOnce(Response.json({ ...plan, source: "fallback" }));
  fireEvent.click(screen.getByRole("button", { name: "Start a new plan" }));
  fireEvent.click(screen.getByTestId("generate-workout"));
  await screen.findByText(/this is a standard plan built from your profile/);
  expect(within(active).getByText(/Workout 4/)).toBeInTheDocument();
  expect(screen.queryByTestId("generate-workout")).not.toBeInTheDocument();
});

it("loads the profile saved on the server when this browser has no copy", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  const serverProfile = {
    goal: "bulk", fitnessLevel: "intermediate", workoutDaysPerWeek: 3, dailyCalorieGoal: 2800,
    updatedAt: "2026-12-13T20:00:00Z",
  };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(serverProfile))
    .mockResolvedValueOnce(Response.json(plan));
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  const generate = screen.getByRole("button", { name: "Generate workout plan" });
  await vi.waitFor(() => expect(generate).toBeEnabled());
  expect(fetch).toHaveBeenNthCalledWith(1, "https://api.example.test/profile");
  expect(JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) ?? "null")).toMatchObject({ goal: "bulk", workoutDaysPerWeek: 3 });

  fireEvent.click(generate);
  await screen.findByText("Workout plan saved.");
  expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toMatchObject({
    goal: "bulk", fitnessLevel: "intermediate", workoutDaysPerWeek: 3,
  });
});

it("does not ask the server when this browser already has the profile", () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  expect(screen.getByRole("button", { name: "Generate workout plan" })).toBeEnabled();
  expect(fetch).not.toHaveBeenCalled();
});

it("points users to setup when the server has no profile either", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ error: "NOT_FOUND", message: "no profile saved yet" }, { status: 404 }));
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("link", { name: "fitness profile" })).toHaveAttribute("href", "/profile");
  expect(screen.getByRole("button", { name: "Generate workout plan" })).toBeDisabled();
});

it("labels a saved fallback plan as a standard plan but not an AI plan", () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem("lockedin.workouts.v1", JSON.stringify({
    plan: { ...plan, source: "fallback" }, equipment: "dumbbells", sessionMinutes: 45,
    focus: "balanced", startedWeek: "2026-11-16", checkIns: [],
  }));
  render(<WorkoutsPage />);
  expect(screen.getByText("Standard plan")).toBeInTheDocument();
  expect(screen.getByText(/Built from your profile while the AI was unavailable/i)).toBeInTheDocument();
  cleanup();
  localStorage.setItem("lockedin.workouts.v1", JSON.stringify({
    plan: { ...plan, source: "ai" }, equipment: "dumbbells", sessionMinutes: 45,
    focus: "balanced", startedWeek: "2026-11-16", checkIns: [],
  }));
  render(<WorkoutsPage />);
  expect(screen.queryByText("Standard plan")).not.toBeInTheDocument();
});

it("shows a friendly note instead of an error when a review is unavailable", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem("lockedin.workouts.v1", JSON.stringify({
    plan, equipment: "dumbbells", sessionMinutes: 45, focus: "balanced",
    startedWeek: "2026-11-16", checkIns: [{ week: "2026-11-16", session: 1, result: "completed" }],
  }));
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ error: "UNAVAILABLE" }, { status: 503 }));
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review my week" }));
  expect(await screen.findByRole("status")).toHaveTextContent(/which isn't available right now\. Your plan hasn't changed\./i);
  expect(screen.queryByTestId("workout-error")).not.toBeInTheDocument();
});

it("still shows an error alert when a review fails for another reason", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem("lockedin.workouts.v1", JSON.stringify({
    plan, equipment: "dumbbells", sessionMinutes: 45, focus: "balanced",
    startedWeek: "2026-11-16", checkIns: [{ week: "2026-11-16", session: 1, result: "completed" }],
  }));
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ error: "BAD_GATEWAY" }, { status: 502 }));
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review my week" }));
  expect(await screen.findByTestId("workout-error")).toHaveTextContent("Request failed (502)");
});

it("falls back to default session length and focus for saved data without them", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"));
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem("lockedin.workouts.v1", JSON.stringify({
    plan, equipment: "dumbbells", startedWeek: "2026-11-16", checkIns: [],
  }));
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(plan));
  vi.stubGlobal("fetch", fetch);

  render(<WorkoutsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Start a new plan" }));
  expect(screen.getByLabelText("Session length")).toHaveValue("45");
  expect(screen.getByLabelText("Focus")).toHaveValue("balanced");
  fireEvent.click(screen.getByTestId("generate-workout"));
  await screen.findByText("Workout plan saved.");
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)))
    .toMatchObject({ sessionMinutes: 45, focus: "balanced" });
});
