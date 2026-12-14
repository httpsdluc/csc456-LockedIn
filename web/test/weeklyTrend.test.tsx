import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import WeeklyTrend, { barLabel, barStatus } from "../components/WeeklyTrend";
import {
  addDays,
  fetchWeeklySummary,
  isOnTrack,
  weekEndingWith,
  type WeeklyDay,
  type WeeklySummary,
} from "../lib/api";
import { dailySummary } from "../lib/fixtures";
import { API_URL, jsonResponse } from "./helpers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const day = (date: string, calories: number, mealCount = calories > 0 ? 2 : 0): WeeklyDay => ({
  date,
  calories,
  proteinG: 0,
  carbsG: 0,
  fatG: 0,
  mealCount,
  onTrack: isOnTrack(calories, mealCount, 2500),
});

// Mon Dec 7 to Sun Dec 13, 2026, with a 2500 goal.
const week: WeeklySummary = {
  end: "2026-12-13",
  goalCalories: 2500,
  daysOnTrack: 2,
  days: [
    day("2026-12-07", 1830),
    day("2026-12-08", 0),
    day("2026-12-09", 2400),
    day("2026-12-10", 3000),
    day("2026-12-11", 2600),
    day("2026-12-12", 0),
    day("2026-12-13", 500),
  ],
};

const bars = () => screen.getAllByTestId("week-bar");

describe("WeeklyTrend", () => {
  it("renders one bar per day, oldest first, with a goal line", () => {
    render(<WeeklyTrend week={week} />);

    expect(screen.getByRole("heading", { name: "This week" })).toBeInTheDocument();
    expect(bars()).toHaveLength(7);
    expect(bars()[0]).toHaveAccessibleName("Mon Dec 7: 1,830 of 2,500 calories");
    expect(bars()[6]).toHaveAccessibleName("Sun Dec 13: 500 of 2,500 calories");
    expect(screen.getByTestId("week-goal-line")).toHaveTextContent("Goal 2,500");
  });

  it("shows how many days were on track", () => {
    render(<WeeklyTrend week={week} />);
    expect(screen.getByTestId("week-on-track")).toHaveTextContent("On track 2 of 7 days");
  });

  it("colors each bar by how the day went", () => {
    render(<WeeklyTrend week={week} />);
    const statuses = bars().map((bar) => bar.getAttribute("data-status"));
    expect(statuses).toEqual(["under", "empty", "on-track", "over", "on-track", "empty", "under"]);
    expect(bars()[3]).toHaveStyle({ backgroundColor: "#FF9DB0" });
    expect(bars()[2]).toHaveStyle({ backgroundColor: "#8B7CFF" });
    expect(bars()[1]).toHaveStyle({ backgroundColor: "#2E2B57" });
  });

  it("shows a weekday initial under each bar", () => {
    render(<WeeklyTrend week={week} />);
    const initials = within(screen.getByTestId("week-days"))
      .getAllByText(/^[A-Z]$/)
      .map((el) => el.textContent);
    expect(initials).toEqual(["M", "T", "W", "T", "F", "S", "S"]);
  });

  it("shows the empty state when the week has no meals", () => {
    const empty = { ...week, daysOnTrack: 0, days: week.days.map((d) => day(d.date, 0)) };
    render(<WeeklyTrend week={empty} />);

    expect(screen.getByTestId("week-empty")).toHaveTextContent("Log meals to see your week.");
    expect(screen.queryAllByTestId("week-bar")).toHaveLength(0);
    expect(screen.queryByTestId("week-on-track")).not.toBeInTheDocument();
  });

  it("shows a loading message, then an error if there is one", () => {
    const { rerender } = render(<WeeklyTrend week={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading this week");

    rerender(<WeeklyTrend week={null} error="Could not load this week." />);
    expect(screen.getByTestId("week-error")).toHaveTextContent("Could not load this week.");
  });

  it("leaves out the goal line when the goal is 0", () => {
    render(<WeeklyTrend week={{ ...week, goalCalories: 0 }} />);
    expect(screen.queryByTestId("week-goal-line")).not.toBeInTheDocument();
    expect(bars()).toHaveLength(7);
  });
});

describe("bar helpers", () => {
  it("labels a bar with the weekday, date and calories", () => {
    expect(barLabel(day("2026-12-12", 0), 2500)).toBe("Sat Dec 12: 0 of 2,500 calories");
  });

  it("treats a day with meals and no goal as under", () => {
    expect(barStatus({ ...day("2026-12-12", 900), onTrack: false }, 0)).toBe("under");
  });
});

describe("weekly summary helpers", () => {
  it("counts a day as on track from 90% to 110% of the goal, with at least one meal", () => {
    expect(isOnTrack(2250, 1, 2500)).toBe(true);
    expect(isOnTrack(2750, 1, 2500)).toBe(true);
    expect(isOnTrack(2249, 1, 2500)).toBe(false);
    expect(isOnTrack(2751, 1, 2500)).toBe(false);
    expect(isOnTrack(2500, 0, 2500)).toBe(false);
  });

  it("moves dates by whole UTC days across months", () => {
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("builds a demo week with today's totals on the last day", () => {
    const demo = weekEndingWith(dailySummary, 2500);

    expect(demo.end).toBe(dailySummary.date);
    expect(demo.days).toHaveLength(7);
    expect(demo.days[0].date).toBe("2026-10-20");
    expect(demo.days[6]).toMatchObject({
      date: "2026-10-26",
      calories: dailySummary.calories,
      mealCount: dailySummary.mealCount,
      onTrack: false,
    });
    expect(demo.days.slice(0, 6).every((d) => d.mealCount === 0)).toBe(true);
    expect(weekEndingWith({ ...dailySummary, calories: 2500 }, 2500).daysOnTrack).toBe(1);
  });

  it("calls GET /summary/weekly, with end when given", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(week));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchWeeklySummary(API_URL)).resolves.toEqual(week);
    await fetchWeeklySummary(API_URL, "2026-12-13");

    expect(fetchMock).toHaveBeenNthCalledWith(1, `${API_URL}/summary/weekly`, undefined);
    expect(fetchMock).toHaveBeenNthCalledWith(2, `${API_URL}/summary/weekly?end=2026-12-13`, undefined);
  });
});
