"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import MealForm from "./MealForm";
import WeeklyTrend from "./WeeklyTrend";
import {
  dailySummary as sampleSummary,
  meals as sampleMeals,
  type DailySummary,
  type Meal,
  type MealType,
} from "@/lib/fixtures";
import {
  createMeal,
  deleteMeal,
  errorMessage,
  fetchDailySummary,
  fetchMeals,
  fetchWeeklySummary,
  addDays,
  getApiUrl,
  isValidDate,
  summarize,
  utcToday,
  weekEndingWith,
  type NewMeal,
  type WeeklySummary,
} from "@/lib/api";
import { useSavedProfile } from "@/lib/profile";

// demo:    no API configured, sample meals, changes stay in the browser
// loading: waiting for the API
// live:    reading from and saving to the API
// offline: API configured but unreachable, falls back to demo behaviour
type Mode = "demo" | "loading" | "live" | "offline";

const nextId = (meals: Meal[]) =>
  meals.reduce((max, meal) => Math.max(max, meal.id), 0) + 1;

// Each macro keeps its colour everywhere it appears (bar, legend).
const MACROS = [
  { key: "proteinG", label: "Protein", kcalPerGram: 4, color: "#FF7A8A", testId: "stat-protein" },
  { key: "carbsG", label: "Carbs", kcalPerGram: 4, color: "#FFC15E", testId: "stat-carbs" },
  { key: "fatG", label: "Fat", kcalPerGram: 9, color: "#4FD1C5", testId: "stat-fat" },
] as const;

const MEAL_TYPE_STYLE: Record<MealType, string> = {
  breakfast: "bg-[#3A2F12] text-[#FFD889]",
  lunch: "bg-[#123634] text-[#7FE3D8]",
  dinner: "bg-[#2D2766] text-[#C7BEFF]",
  snack: "bg-[#3D1A26] text-[#FF9DB0]",
};

// "Sat, Dec 12", in UTC like the API's days.
const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const formatDay = (date: string) => dayLabel.format(new Date(`${date}T00:00:00Z`));

// The viewed day lives in the URL (?date=YYYY-MM-DD), so a refresh keeps it.
// No ?date= means today. The server has no URL, so it always renders today.
const DATE_CHANGE = "lockedin:datechange";

function readDateParam(): string | null {
  const value = new URLSearchParams(window.location.search).get("date");
  return isValidDate(value) ? value : null;
}

// Back and forward buttons fire popstate; our own changes fire DATE_CHANGE.
function subscribeToDate(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(DATE_CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(DATE_CHANGE, onChange);
  };
}

function writeDateParam(date: string | null) {
  const url = new URL(window.location.href);
  if (date) url.searchParams.set("date", date);
  else url.searchParams.delete("date");
  window.history.pushState(null, "", url);
  window.dispatchEvent(new Event(DATE_CHANGE));
}

const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function ProgressRing({ progress, overGoal }: { progress: number; overGoal: boolean }) {
  return (
    <div className="relative mx-auto h-48 w-48 shrink-0">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r={RING_RADIUS} fill="none" stroke="#3A3670" strokeWidth="10" />
        <circle
          cx="60"
          cy="60"
          r={RING_RADIUS}
          fill="none"
          stroke={overGoal ? "#FF7A7A" : "#8B7CFF"}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - progress / 100)}
          className="transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          data-testid="stat-progress"
          className="text-5xl font-extrabold tabular-nums [font-family:var(--font-display)]"
        >
          {progress.toFixed(0)}%
        </span>
        <span className="mt-1 text-sm text-[#B9B6DA]">of daily goal</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [apiUrl] = useState(getApiUrl);
  const [mode, setMode] = useState<Mode>(apiUrl ? "loading" : "demo");
  const [meals, setMeals] = useState<Meal[]>(apiUrl ? [] : sampleMeals);
  const [liveSummary, setLiveSummary] = useState<DailySummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const savedProfile = useSavedProfile();
  const [liveWeek, setLiveWeek] = useState<WeeklySummary | null>(null);
  const [weekError, setWeekError] = useState<string | null>(null);
  // Bumped after every successful refresh, so the week reloads with the meals.
  const [weekVersion, setWeekVersion] = useState(0);
  // The day being viewed: null is today.
  const selectedDate = useSyncExternalStore(subscribeToDate, readDateParam, () => null);
  const loadedOnce = useRef(false);

  // Each refresh gets a number. When several overlap (say, two quick deletes),
  // only the newest one updates the page, so an older, slower response can't
  // overwrite newer data.
  const latestRefresh = useRef(0);

  // Loads the viewed day: on first load, and again whenever the day changes.
  useEffect(() => {
    if (!apiUrl) return;

    let cancelled = false;
    const loadId = ++latestRefresh.current;
    Promise.all([fetchMeals(apiUrl, selectedDate), fetchDailySummary(apiUrl, selectedDate)])
      .then(([loadedMeals, loadedSummary]) => {
        if (cancelled || loadId !== latestRefresh.current) return;
        loadedOnce.current = true;
        setMeals(loadedMeals);
        setLiveSummary(loadedSummary);
        setActionError(null);
        setMode("live");
      })
      .catch(() => {
        if (cancelled || loadId !== latestRefresh.current) return;
        if (loadedOnce.current) {
          setActionError("Could not load that day. Try again.");
          return;
        }
        setMeals(sampleMeals);
        setMode("offline");
      });

    return () => {
      cancelled = true;
    };
  }, [apiUrl, selectedDate]);

  // The week loads on its own: if it fails, the rest of the dashboard still works.
  // It ends on the viewed day.
  useEffect(() => {
    if (mode !== "live" || !apiUrl) return;

    let cancelled = false;
    fetchWeeklySummary(apiUrl, selectedDate)
      .then((week) => {
        if (cancelled) return;
        setLiveWeek(week);
        setWeekError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setWeekError("Could not load this week. Refresh the page to try again.");
      });

    return () => {
      cancelled = true;
    };
  }, [mode, apiUrl, weekVersion, selectedDate]);

  // Adding and deleting only happen on today, so a refresh always reloads today.
  async function refresh(url: string) {
    const refreshId = ++latestRefresh.current;
    let loaded;
    try {
      loaded = await Promise.all([fetchMeals(url), fetchDailySummary(url)]);
    } catch (err) {
      // An older refresh failing doesn't matter once a newer one has started.
      if (refreshId === latestRefresh.current) throw err;
      return;
    }
    if (refreshId !== latestRefresh.current) return;
    const [loadedMeals, loadedSummary] = loaded;
    setMeals(loadedMeals);
    setLiveSummary(loadedSummary);
    setWeekVersion((version) => version + 1);
  }

  // A failed save is left to MealForm, which shows it under the form.
  // Once the save succeeds, a failed refresh must not be reported as a failed
  // save, or the user would retry and log the meal twice.
  async function handleAdd(meal: NewMeal) {
    setActionError(null);
    if (mode === "live") {
      await createMeal(apiUrl!, meal);
      try {
        await refresh(apiUrl!);
      } catch {
        setActionError(
          "Meal saved, but the list could not be updated. Refresh the page to see it."
        );
      }
      return;
    }
    setMeals((current) => [
      ...current,
      { ...meal, id: nextId(current), eatenAt: new Date().toISOString() },
    ]);
  }

  async function handleDelete(id: number) {
    setActionError(null);
    if (mode !== "live") {
      setMeals((current) => current.filter((meal) => meal.id !== id));
      return;
    }
    try {
      await deleteMeal(apiUrl!, id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not delete the meal. Try again."));
      return;
    }
    try {
      await refresh(apiUrl!);
    } catch {
      setActionError(
        "Meal deleted, but the list could not be updated. Refresh the page to see the change."
      );
    }
  }

  if (mode === "loading") {
    return (
      <p role="status" data-testid="data-status" className="text-[#A9A7C9]">
        Loading today&apos;s meals…
      </p>
    );
  }

  // In demo and offline mode the sample meals are "today", on the sample date.
  const today = mode === "live" ? utcToday() : sampleSummary.date;
  const viewDate = selectedDate && selectedDate < today ? selectedDate : today;
  const isToday = viewDate === today;

  function goToDay(date: string) {
    writeDateParam(date >= today ? null : date);
  }

  // Sample meals only exist on the sample date, so earlier days are empty.
  const shownMeals = mode === "live" || isToday ? meals : [];
  const summary = liveSummary ?? summarize(shownMeals, viewDate);
  // The goal from the user's profile wins over the API's hardcoded 2500.
  const goalCalories = savedProfile?.dailyCalorieGoal ?? summary.goalCalories;
  const remainingCalories = goalCalories - summary.calories;
  const progress =
    goalCalories > 0 ? Math.min((summary.calories / goalCalories) * 100, 100) : 0;
  const overGoal = remainingCalories < 0;

  const week = mode === "live" ? liveWeek : weekEndingWith(summary, goalCalories);

  const macroCalories = MACROS.map((macro) => summary[macro.key] * macro.kcalPerGram);
  const macroTotal = macroCalories.reduce((sum, value) => sum + value, 0);

  return (
    <>
      {mode === "demo" && (
        <p
          role="status"
          data-testid="data-status"
          className="mb-6 text-sm text-[#A9A7C9]"
        >
          Demo mode: showing sample meals. Changes are not saved.
        </p>
      )}

      {mode === "offline" && (
        <p
          role="status"
          data-testid="data-status"
          className="mb-6 rounded-xl bg-[#3A2F12] px-4 py-3 text-sm text-[#FFD889]"
        >
          Could not reach the server, so you are seeing sample meals. Changes
          are not saved.
        </p>
      )}

      {/* Day picker: today, or any earlier day (read-only) */}
      <nav aria-label="Choose a day" className="mb-4 flex items-center justify-between gap-3">
        <button
          type="button"
          data-testid="previous-day"
          onClick={() => goToDay(addDays(viewDate, -1))}
          className="rounded-xl px-3 py-2 text-sm font-medium text-[#F1F0FA] ring-1 ring-[#2E2B57] hover:bg-[#2E2B57] focus-visible:outline-2 focus-visible:outline-[#8B7CFF] disabled:cursor-not-allowed disabled:text-[#6E6B94] disabled:hover:bg-transparent"
        >
          <span aria-hidden="true">‹ </span>Previous day
        </button>
        <div className="text-center">
          <p data-testid="selected-date" className="font-semibold [font-family:var(--font-display)]">
            {isToday ? `Today, ${formatDay(viewDate)}` : formatDay(viewDate)}
          </p>
          {!isToday && (
            <button
              type="button"
              data-testid="back-to-today"
              onClick={() => goToDay(today)}
              className="text-xs text-[#8B7CFF] underline hover:text-[#A397FF]"
            >
              Back to today
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="next-day"
          onClick={() => goToDay(addDays(viewDate, 1))}
          disabled={isToday}
          className="rounded-xl px-3 py-2 text-sm font-medium text-[#F1F0FA] ring-1 ring-[#2E2B57] hover:bg-[#2E2B57] focus-visible:outline-2 focus-visible:outline-[#8B7CFF] disabled:cursor-not-allowed disabled:text-[#6E6B94] disabled:hover:bg-transparent"
        >
          Next day<span aria-hidden="true"> ›</span>
        </button>
      </nav>

      {!isToday && (
        <p
          data-testid="past-day-notice"
          className="mb-4 rounded-xl bg-[#2E2B57] px-4 py-3 text-sm text-[#F1F0FA]"
        >
          You&apos;re viewing a past day. Meals can only be added or deleted today.
        </p>
      )}

      {/* Daily Summary */}
      <section
        aria-labelledby="summary-heading"
        className="mb-6 rounded-[28px] bg-[#23204A] p-6 ring-1 ring-[#3A3670] sm:p-8"
      >
        <h2
          id="summary-heading"
          className="mb-6 text-xl font-semibold [font-family:var(--font-display)]"
        >
          Daily Nutrition Summary
        </h2>

        <div className="grid items-center gap-8 md:grid-cols-[auto_1fr] md:gap-12">
          <ProgressRing progress={progress} overGoal={overGoal} />

          <div>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-sm text-[#B9B6DA]">Calories Consumed</p>
                <p
                  data-testid="stat-calories-consumed"
                  className="mt-1 text-3xl font-extrabold tabular-nums [font-family:var(--font-display)]"
                >
                  {summary.calories}
                </p>
              </div>

              <div>
                <p className="text-sm text-[#B9B6DA]">Daily Goal</p>
                <p
                  data-testid="stat-daily-goal"
                  className="mt-1 text-3xl font-extrabold tabular-nums text-[#B9B6DA] [font-family:var(--font-display)]"
                >
                  {goalCalories}
                </p>
                {/* A link, not a <p>: the Playwright tests read the <p> after each label. */}
                <Link
                  href="/profile"
                  data-testid="edit-goal-link"
                  className="mt-1 inline-block text-xs text-[#8B7CFF] underline hover:text-[#A397FF]"
                >
                  {savedProfile ? "Edit goal" : "Set your goal"}
                </Link>
              </div>

              <div>
                <p className="text-sm text-[#B9B6DA]">Remaining Calories</p>
                <p
                  data-testid="stat-remaining-calories"
                  data-over-goal={overGoal}
                  className={`mt-1 text-3xl font-extrabold tabular-nums [font-family:var(--font-display)] ${
                    overGoal ? "text-[#FF7A7A]" : "text-[#8B7CFF]"
                  }`}
                >
                  {remainingCalories}
                </p>
              </div>
            </div>

            {/* Macronutrients: where today's calories came from */}
            <div className="mt-8">
              <div
                className="flex h-3 overflow-hidden rounded-full bg-[#3A3670]"
                aria-hidden="true"
              >
                {macroTotal > 0 &&
                  MACROS.map((macro, index) => (
                    <div
                      key={macro.key}
                      style={{
                        width: `${(macroCalories[index] / macroTotal) * 100}%`,
                        backgroundColor: macro.color,
                      }}
                    />
                  ))}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-4">
                {MACROS.map((macro) => (
                  <div key={macro.key}>
                    <p className="flex items-center gap-2 text-sm text-[#B9B6DA]">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: macro.color }}
                      />
                      {macro.label}
                    </p>
                    <p data-testid={macro.testId} className="mt-1 text-lg font-semibold tabular-nums">
                      {summary[macro.key]} g
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <WeeklyTrend week={week} error={mode === "live" ? weekError : null} />

      <div
        className={`grid gap-6 lg:items-start ${
          isToday ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" : ""
        }`}
      >
        {/* Log a Meal: today only */}
        {isToday && (
        <section
          aria-labelledby="log-heading"
          className="rounded-[28px] bg-[#1B1A36] p-6 ring-1 ring-[#2E2B57] sm:p-8"
        >
          <h2
            id="log-heading"
            className="mb-5 text-xl font-semibold [font-family:var(--font-display)]"
          >
            Log a Meal
          </h2>
          <MealForm onSubmit={handleAdd} />
        </section>
        )}

        {/* Today's Meals */}
        <section
          aria-labelledby="meals-heading"
          className="rounded-[28px] bg-[#1B1A36] p-6 ring-1 ring-[#2E2B57] sm:p-8"
        >
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2
              id="meals-heading"
              className="text-xl font-semibold [font-family:var(--font-display)]"
            >
              {isToday ? "Today's Meals" : `Meals on ${formatDay(viewDate)}`}
            </h2>
            <span className="text-sm text-[#A9A7C9]">
              {shownMeals.length} {shownMeals.length === 1 ? "meal" : "meals"}
            </span>
          </div>

          {actionError && (
            <p
              role="alert"
              data-testid="meal-list-error"
              className="mb-3 rounded-xl bg-[#3D1A26] px-4 py-3 text-sm text-[#FF9DB0]"
            >
              {actionError}
            </p>
          )}

          {shownMeals.length === 0 ? (
            <p data-testid="meal-list-empty" className="py-8 text-center text-[#A9A7C9]">
              {isToday
                ? "No meals logged yet today. Add one with the form to start your day's total."
                : "No meals were logged on this day."}
            </p>
          ) : (
            <ul className="divide-y divide-[#2E2B57]" data-testid="meal-list">
              {shownMeals.map((meal) => (
                <li
                  key={meal.id}
                  data-testid="meal-item"
                  className="flex items-center justify-between gap-4 py-4"
                >
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{meal.name}</h3>
                    <p
                      className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${MEAL_TYPE_STYLE[meal.mealType]}`}
                    >
                      {meal.mealType}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <p className="font-semibold tabular-nums">{meal.calories} kcal</p>
                    {isToday && (
                    <button
                      type="button"
                      aria-label={`Delete ${meal.name}`}
                      onClick={() => handleDelete(meal.id)}
                      className="rounded-lg px-2 py-1 text-sm text-[#A9A7C9] hover:bg-[#3D1A26] hover:text-[#FF9DB0] focus-visible:outline-2 focus-visible:outline-[#8B7CFF]"
                    >
                      Delete
                    </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}