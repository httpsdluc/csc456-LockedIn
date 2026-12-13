import { useMemo, useSyncExternalStore } from "react";

// The user's profile: what the dashboard and the AI workout plans use.
// In live mode it is loaded from and saved to the API (GET/PUT /profile), and a
// copy is kept in this browser so every page reads the same profile.
// In demo mode (no API) it is only saved in this browser.

export const GOALS = ["cut", "maintain", "bulk"] as const;
export type Goal = (typeof GOALS)[number];

export const GOAL_LABELS: Record<Goal, string> = {
  cut: "Lose fat (cut)",
  maintain: "Maintain",
  bulk: "Build muscle (bulk)",
};

export const FITNESS_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type FitnessLevel = (typeof FITNESS_LEVELS)[number];

export type Profile = {
  goal: Goal;
  fitnessLevel: FitnessLevel;
  dailyCalorieGoal: number;
  workoutDaysPerWeek: number;
};

export const DEFAULT_PROFILE: Profile = {
  goal: "maintain",
  fitnessLevel: "beginner",
  dailyCalorieGoal: 2500,
  workoutDaysPerWeek: 3,
};

// Guards against typos (an extra or missing zero), not a recommendation.
export const MIN_CALORIE_GOAL = 1000;
export const MAX_CALORIE_GOAL = 6000;

export const PROFILE_STORAGE_KEY = "lockedin.profile";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export type ProfileFormValues = {
  goal: Goal;
  fitnessLevel: FitnessLevel;
  dailyCalorieGoal: string;
  workoutDaysPerWeek: string;
};

const isWholeNumberInRange = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

// Checks the profile form. Returns the profile to save, or an error to show.
export function validateProfileForm(values: ProfileFormValues): Profile | string {
  const calories = values.dailyCalorieGoal.trim() === "" ? NaN : Number(values.dailyCalorieGoal);
  if (!isWholeNumberInRange(calories, MIN_CALORIE_GOAL, MAX_CALORIE_GOAL)) {
    return `Daily calorie goal must be a whole number from ${MIN_CALORIE_GOAL} to ${MAX_CALORIE_GOAL}.`;
  }

  const days = values.workoutDaysPerWeek.trim() === "" ? NaN : Number(values.workoutDaysPerWeek);
  if (!isWholeNumberInRange(days, 0, 7)) {
    return "Workout days per week must be a whole number from 0 to 7.";
  }

  return {
    goal: values.goal,
    fitnessLevel: values.fitnessLevel,
    dailyCalorieGoal: calories,
    workoutDaysPerWeek: days,
  };
}

function isProfile(value: unknown): value is Profile {
  if (typeof value !== "object" || value === null) return false;
  const profile = value as Record<string, unknown>;
  return (
    GOALS.includes(profile.goal as Goal) &&
    FITNESS_LEVELS.includes(profile.fitnessLevel as FitnessLevel) &&
    isWholeNumberInRange(profile.dailyCalorieGoal, MIN_CALORIE_GOAL, MAX_CALORIE_GOAL) &&
    isWholeNumberInRange(profile.workoutDaysPerWeek, 0, 7)
  );
}

const browserStorage = () =>
  (globalThis as { localStorage?: StorageLike }).localStorage;

// Reading storage can throw (for example when the browser blocks site data),
// so every access is wrapped and treated as "no saved profile".
export function readSavedProfile(storage?: StorageLike): string | null {
  try {
    return (storage ?? browserStorage())?.getItem(PROFILE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function parseProfile(raw: string | null): Profile | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isProfile(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Returns false when the profile could not be saved.
export function saveProfile(profile: Profile, storage?: StorageLike): boolean {
  try {
    const store = storage ?? browserStorage();
    if (!store) return false;
    store.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
}

// Removes the browser copy, for example when the server has no profile.
export function clearSavedProfile(): void {
  try {
    (globalThis as { localStorage?: Pick<Storage, "removeItem"> }).localStorage?.removeItem(
      PROFILE_STORAGE_KEY,
    );
  } catch {
    // Storage is blocked: there is no copy to clear.
  }
}

function subscribe(onChange: () => void) {
  // "storage" fires when another tab changes the profile.
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

const readNothingOnServer = () => null;

// The saved profile, or null if there isn't one. Reads nothing during
// server rendering, so the page never shows a mismatch while loading.
export function useSavedProfile(): Profile | null {
  const raw = useSyncExternalStore(subscribe, readSavedProfile, readNothingOnServer);
  return useMemo(() => parseProfile(raw), [raw]);
}

// ---- API (live mode) ----

// An error whose message is safe to show the user.
export class ProfileError extends Error {
  name = "ProfileError";
}

async function failureMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as
      | { message?: unknown; error?: { message?: unknown } }
      | null;
    const message = body?.error?.message ?? body?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // Not JSON: use the generic message below.
  }
  return `Request failed (${response.status})`;
}

// Accepts either the profile itself or { profile: ... }.
const unwrap = (body: unknown): unknown =>
  typeof body === "object" && body !== null && "profile" in body
    ? (body as { profile: unknown }).profile
    : body;

// The saved profile, or null when none has been saved yet (404).
export async function fetchProfile(baseUrl: string): Promise<Profile | null> {
  const response = await fetch(`${baseUrl}/profile`);
  if (response.status === 404) return null;
  if (!response.ok) throw new ProfileError(await failureMessage(response));

  const profile = unwrap(await response.json().catch(() => null));
  if (!isProfile(profile)) {
    throw new ProfileError("The server sent a profile this page could not read.");
  }
  return profile;
}

// Saves the profile and returns what the server stored.
export async function putProfile(baseUrl: string, profile: Profile): Promise<Profile> {
  const response = await fetch(`${baseUrl}/profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (!response.ok) throw new ProfileError(await failureMessage(response));

  const saved = unwrap(await response.json().catch(() => null));
  return isProfile(saved) ? saved : profile;
}