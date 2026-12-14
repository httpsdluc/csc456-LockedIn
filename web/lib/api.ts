import type { DailySummary, Meal, MealType } from "./fixtures";

// Hardcoded until user profiles exist (see CONTRACT.md, GET /summary/daily).
export const GOAL_CALORIES = 2500;

export const MEAL_TYPES: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

// What the web app sends to POST /meals. The server sets id and eatenAt.
export type NewMeal = Omit<Meal, "id" | "eatenAt">;

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// Base URL of the API, from NEXT_PUBLIC_API_URL. Returns null when it isn't
// set, which puts the dashboard in demo mode (sample meals, nothing saved).
export function getApiUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_API_URL;
  return url ? url.replace(/\/+$/, "") : null;
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

const roundToTenth = (value: number) => Math.round(value * 10) / 10;

// Same totals as GET /summary/daily, worked out in the browser.
// Used in demo and offline mode, when there is no API to ask.
export function summarize(
  meals: Meal[],
  date: string,
  goalCalories: number = GOAL_CALORIES
): DailySummary {
  const total = (key: "calories" | "proteinG" | "carbsG" | "fatG") =>
    roundToTenth(meals.reduce((sum, meal) => sum + meal[key], 0));

  const calories = total("calories");

  return {
    date,
    calories,
    proteinG: total("proteinG"),
    carbsG: total("carbsG"),
    fatG: total("fatG"),
    goalCalories,
    remainingCalories: goalCalories - calories,
    mealCount: meals.length,
  };
}

// GET /summary/weekly (CONTRACT.md): the 7 days ending on `end`, oldest first.
export type WeeklyDay = {
  date: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  mealCount: number;
  onTrack: boolean;
};

export type WeeklySummary = {
  end: string;
  goalCalories: number;
  daysOnTrack: number;
  days: WeeklyDay[];
};

// Same rule as the API: a day with at least one meal and 90% to 110% of the goal.
export function isOnTrack(calories: number, mealCount: number, goalCalories: number): boolean {
  return mealCount > 0 && calories >= goalCalories * 0.9 && calories <= goalCalories * 1.1;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Today's date in UTC, the same day the API uses when no ?date= is given.
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

// A real calendar date in YYYY-MM-DD form, like the API's check in api/src/dates.ts.
export function isValidDate(value: string | null | undefined): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Shifts a YYYY-MM-DD date by whole days, in UTC like the API.
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The week in demo and offline mode. Sample meals have no real history, so the
// last day holds today's totals and the six days before it are empty.
export function weekEndingWith(today: DailySummary, goalCalories: number): WeeklySummary {
  const days: WeeklyDay[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today.date, i - 6);
    if (i < 6) {
      return { date, calories: 0, proteinG: 0, carbsG: 0, fatG: 0, mealCount: 0, onTrack: false };
    }
    const { calories, proteinG, carbsG, fatG, mealCount } = today;
    return {
      date,
      calories,
      proteinG,
      carbsG,
      fatG,
      mealCount,
      onTrack: isOnTrack(calories, mealCount, goalCalories),
    };
  });
  return {
    end: today.date,
    goalCalories,
    daysOnTrack: days.filter((day) => day.onTrack).length,
    days,
  };
}

export async function request<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, init);

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && typeof body.message === "string") {
        message = body.message;
      }
    } catch {
      // The error response had no JSON body; keep the default message.
    }
    throw new ApiError(message, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

const dateQuery = (date?: string | null) => (date ? `?date=${encodeURIComponent(date)}` : "");

// Without a date the API returns today (UTC).
export function fetchMeals(baseUrl: string, date?: string | null): Promise<Meal[]> {
  return request<Meal[]>(baseUrl, `/meals${dateQuery(date)}`);
}

export function fetchDailySummary(baseUrl: string, date?: string | null): Promise<DailySummary> {
  return request<DailySummary>(baseUrl, `/summary/daily${dateQuery(date)}`);
}

export function fetchWeeklySummary(baseUrl: string, end?: string | null): Promise<WeeklySummary> {
  const query = end ? `?end=${encodeURIComponent(end)}` : "";
  return request<WeeklySummary>(baseUrl, `/summary/weekly${query}`);
}

export function createMeal(baseUrl: string, meal: NewMeal): Promise<Meal> {
  return request<Meal>(baseUrl, "/meals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(meal),
  });
}

export function deleteMeal(baseUrl: string, id: number): Promise<void> {
  return request<void>(baseUrl, `/meals/${id}`, { method: "DELETE" });
}
