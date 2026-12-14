import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Home from "../app/page";
import { isValidDate, utcToday } from "../lib/api";
import type { Meal } from "../lib/fixtures";
import { API_URL, installFakeApi } from "./helpers";

function visit(search: string) {
  window.history.replaceState(null, "", `/${search}`);
}

beforeEach(() => visit(""));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  visit("");
});

const previous = () => screen.getByTestId("previous-day");
const next = () => screen.getByTestId("next-day");
const shownDate = () => screen.getByTestId("selected-date");

describe("day history in demo mode", () => {
  it("starts on today, with Next day disabled", () => {
    render(<Home />);

    expect(shownDate()).toHaveTextContent("Today, Mon, Oct 26");
    expect(next()).toBeDisabled();
    expect(screen.queryByTestId("back-to-today")).not.toBeInTheDocument();
    expect(screen.queryByTestId("past-day-notice")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add meal" })).toBeInTheDocument();
  });

  it("shows an earlier day as read-only and keeps it in the URL", async () => {
    render(<Home />);
    fireEvent.click(previous());

    expect(await screen.findByTestId("past-day-notice")).toHaveTextContent(
      "You're viewing a past day."
    );
    expect(shownDate()).toHaveTextContent("Sun, Oct 25");
    expect(window.location.search).toBe("?date=2026-10-25");
    expect(next()).toBeEnabled();

    // Read-only: no form, no delete buttons, and the sample meals belong to today.
    expect(screen.queryByRole("button", { name: "Add meal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Meals on Sun, Oct 25" })).toBeInTheDocument();
    expect(screen.getByTestId("meal-list-empty")).toHaveTextContent("No meals were logged on this day.");
    expect(screen.getByTestId("stat-calories-consumed")).toHaveTextContent("0");
  });

  it("goes back to today with Next day and with Back to today", async () => {
    render(<Home />);
    fireEvent.click(previous());
    fireEvent.click(previous());
    expect(await screen.findByText("Sat, Oct 24")).toBeInTheDocument();

    fireEvent.click(next());
    expect(shownDate()).toHaveTextContent("Sun, Oct 25");

    fireEvent.click(screen.getByTestId("back-to-today"));
    expect(shownDate()).toHaveTextContent("Today, Mon, Oct 26");
    expect(window.location.search).toBe("");
    expect(screen.getByRole("heading", { name: "Today's Meals" })).toBeInTheDocument();
  });

  it("follows the browser's back button", async () => {
    render(<Home />);
    fireEvent.click(previous());
    expect(await screen.findByTestId("past-day-notice")).toBeInTheDocument();

    visit("");
    window.dispatchEvent(new PopStateEvent("popstate"));

    await waitFor(() => expect(shownDate()).toHaveTextContent("Today, Mon, Oct 26"));
  });

  it("opens the day in the URL", () => {
    visit("?date=2026-10-20");
    render(<Home />);
    expect(shownDate()).toHaveTextContent("Tue, Oct 20");
    expect(screen.getByTestId("past-day-notice")).toBeInTheDocument();
  });

  it("ignores a date in the URL that isn't real or isn't in the past", () => {
    visit("?date=2026-02-30");
    const { unmount } = render(<Home />);
    expect(shownDate()).toHaveTextContent("Today, Mon, Oct 26");
    unmount();

    visit("?date=2099-01-01");
    render(<Home />);
    expect(shownDate()).toHaveTextContent("Today, Mon, Oct 26");
    expect(next()).toBeDisabled();
  });
});

describe("day history connected to the API", () => {
  const saturday: Meal = {
    id: 1,
    name: "Bagel",
    mealType: "breakfast",
    calories: 300,
    proteinG: 10,
    carbsG: 55,
    fatG: 4,
    eatenAt: "2026-11-07T09:00:00Z",
  };
  const friday: Meal = { ...saturday, id: 2, name: "Pasta", calories: 700, eatenAt: "2026-11-06T19:00:00Z" };

  beforeEach(() => {
    // Today is Saturday Nov 7, 2026 (UTC), the fake API's "today".
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-07T15:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_API_URL", API_URL);
  });

  it("asks the API for the chosen day's meals, summary and week", async () => {
    const fetchMock = installFakeApi([friday, saturday]);
    render(<Home />);
    await screen.findByText("Today, Sat, Nov 7");

    fireEvent.click(previous());

    expect(await screen.findByText("Pasta")).toBeInTheDocument();
    expect(screen.queryByText("Bagel")).not.toBeInTheDocument();
    expect(shownDate()).toHaveTextContent("Fri, Nov 6");
    await waitFor(() => expect(screen.getByTestId("stat-calories-consumed")).toHaveTextContent("700"));
    expect(screen.queryByRole("button", { name: "Delete Pasta" })).not.toBeInTheDocument();

    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).toContain(`${API_URL}/meals?date=2026-11-06`);
    expect(urls).toContain(`${API_URL}/summary/daily?date=2026-11-06`);
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
        `${API_URL}/summary/weekly?end=2026-11-06`
      )
    );
  });

  it("loads the day in the URL on first load", async () => {
    visit("?date=2026-11-06");
    const fetchMock = installFakeApi([friday, saturday]);
    render(<Home />);

    expect(await screen.findByText("Pasta")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/meals?date=2026-11-06`, undefined);
    expect(screen.getByTestId("past-day-notice")).toBeInTheDocument();
  });

  it("says so when a day fails to load, and keeps the page", async () => {
    const fetchMock = installFakeApi([saturday]);
    render(<Home />);
    await screen.findByText("Bagel");

    const realFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes("date=")) throw new TypeError("Failed to fetch");
      return realFetch(input, init);
    });
    fireEvent.click(previous());

    expect(await screen.findByTestId("meal-list-error")).toHaveTextContent("Could not load that day");
    expect(screen.queryByText("Could not reach the server", { exact: false })).not.toBeInTheDocument();
  });
});

describe("date helpers", () => {
  it("gives today's UTC date", () => {
    expect(utcToday(new Date("2026-12-14T03:00:00Z"))).toBe("2026-12-14");
  });

  it("accepts only real YYYY-MM-DD dates", () => {
    expect(isValidDate("2026-12-14")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("12/14/2026")).toBe(false);
    expect(isValidDate("")).toBe(false);
    expect(isValidDate(null)).toBe(false);
  });
});
