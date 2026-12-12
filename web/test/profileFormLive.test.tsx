import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ProfileForm from "../components/ProfileForm";
import { PROFILE_STORAGE_KEY, type Profile } from "../lib/profile";

const BASE = "http://api.test";
const PROFILE: Profile = {
  goal: "cut",
  fitnessLevel: "intermediate",
  dailyCalorieGoal: 2200,
  workoutDaysPerWeek: 4,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let fetchMock: ReturnType<typeof vi.fn>;

const storedProfile = () => {
  const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", BASE);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("ProfileForm in live mode", () => {
  it("loads the saved profile from the API and keeps a copy in the browser", async () => {
    fetchMock.mockResolvedValueOnce(json(200, PROFILE));
    render(<ProfileForm />);

    expect(screen.getByTestId("profile-loading")).toBeInTheDocument();
    expect(await screen.findByTestId("profile-calories-input")).toHaveValue(2200);
    expect(screen.getByTestId("profile-goal-select")).toHaveValue("cut");
    expect(screen.queryByTestId("profile-new")).not.toBeInTheDocument();
    expect(screen.getByText(/Saved on the LockedIn server/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/profile`);
    expect(storedProfile()).toEqual(PROFILE);
  });

  it("shows the starting values when no profile is saved yet", async () => {
    fetchMock.mockResolvedValueOnce(json(404, { error: { message: "Not found" } }));
    render(<ProfileForm />);

    expect(await screen.findByTestId("profile-new")).toBeInTheDocument();
    expect(screen.getByTestId("profile-calories-input")).toHaveValue(2500);
    expect(storedProfile()).toBeNull();
  });

  it("clears an old browser copy when the server has no profile", async () => {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(PROFILE));
    fetchMock.mockResolvedValueOnce(json(404, {}));
    render(<ProfileForm />);

    expect(await screen.findByTestId("profile-new")).toBeInTheDocument();
    expect(storedProfile()).toBeNull();
  });

  it("shows the server's error and loads again on Try again", async () => {
    fetchMock
      .mockResolvedValueOnce(json(500, { error: { message: "Database is down" } }))
      .mockResolvedValueOnce(json(200, PROFILE));
    render(<ProfileForm />);

    expect(await screen.findByTestId("profile-load-error")).toHaveTextContent("Database is down");
    fireEvent.click(screen.getByTestId("profile-retry"));

    expect(screen.getByTestId("profile-loading")).toBeInTheDocument();
    expect(await screen.findByTestId("profile-calories-input")).toHaveValue(2200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows a friendly message when the API can't be reached", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<ProfileForm />);

    expect(await screen.findByTestId("profile-load-error")).toHaveTextContent(
      "Could not load your profile.",
    );
  });

  it("saves with PUT, shows Saving… while waiting, then confirms", async () => {
    const put = deferred<Response>();
    fetchMock
      .mockResolvedValueOnce(json(404, {}))
      .mockReturnValueOnce(put.promise);
    render(<ProfileForm />);

    const calories = await screen.findByTestId("profile-calories-input");
    fireEvent.change(calories, { target: { value: "2000" } });
    fireEvent.click(screen.getByTestId("profile-submit"));

    const button = screen.getByTestId("profile-submit");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Saving…");

    const saved = { ...PROFILE, goal: "maintain", fitnessLevel: "beginner", dailyCalorieGoal: 2000, workoutDaysPerWeek: 3 };
    put.resolve(json(200, saved));

    expect(await screen.findByTestId("profile-saved")).toHaveTextContent("2000 kcal");
    expect(screen.getByTestId("profile-submit")).not.toBeDisabled();
    expect(screen.queryByTestId("profile-new")).not.toBeInTheDocument();

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(`${BASE}/profile`);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body).dailyCalorieGoal).toBe(2000);
    expect(storedProfile()).toEqual(saved);
  });

  it("shows the server's message when saving fails", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, PROFILE))
      .mockResolvedValueOnce(json(400, { error: { message: "dailyCalorieGoal is too high" } }));
    render(<ProfileForm />);

    await screen.findByTestId("profile-form");
    fireEvent.click(screen.getByTestId("profile-submit"));

    expect(await screen.findByTestId("profile-error")).toHaveTextContent(
      "dailyCalorieGoal is too high",
    );
    expect(screen.queryByTestId("profile-saved")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-submit")).not.toBeDisabled();
  });

  it("shows a friendly message when saving can't reach the API", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, PROFILE))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<ProfileForm />);

    await screen.findByTestId("profile-form");
    fireEvent.click(screen.getByTestId("profile-submit"));

    expect(await screen.findByTestId("profile-error")).toHaveTextContent(
      "Could not save your profile. Check your connection",
    );
  });

  it("ignores a profile that arrives after leaving the page", async () => {
    const load = deferred<Response>();
    fetchMock.mockReturnValueOnce(load.promise);
    const { unmount } = render(<ProfileForm />);

    unmount();
    load.resolve(json(200, PROFILE));
    await load.promise;
    await Promise.resolve();

    expect(storedProfile()).toBeNull();
  });

  it("ignores a load error that arrives after leaving the page", async () => {
    const load = deferred<Response>();
    fetchMock.mockReturnValueOnce(load.promise);
    const { unmount } = render(<ProfileForm />);

    unmount();
    load.reject(new TypeError("Failed to fetch"));
    await load.promise.catch(() => {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});