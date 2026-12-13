import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfileError, fetchProfile, putProfile, type Profile } from "../lib/profile";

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

function mockFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchProfile", () => {
  it("returns null when no profile has been saved (404)", async () => {
    const fetchMock = mockFetch(json(404, { error: { message: "Not found" } }));
    await expect(fetchProfile(BASE)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/profile`);
  });

  it("returns the saved profile", async () => {
    mockFetch(json(200, PROFILE));
    await expect(fetchProfile(BASE)).resolves.toEqual(PROFILE);
  });

  it("accepts a profile wrapped in { profile }", async () => {
    mockFetch(json(200, { profile: PROFILE }));
    await expect(fetchProfile(BASE)).resolves.toEqual(PROFILE);
  });

  it("rejects a profile it can't read", async () => {
    mockFetch(json(200, { goal: "fly" }));
    await expect(fetchProfile(BASE)).rejects.toThrow("could not read");
  });

  it("rejects a body that isn't JSON", async () => {
    mockFetch(new Response("not json", { status: 200 }));
    await expect(fetchProfile(BASE)).rejects.toBeInstanceOf(ProfileError);
  });

  it("uses the server's error message", async () => {
    mockFetch(json(500, { error: { message: "Database is down" } }));
    await expect(fetchProfile(BASE)).rejects.toThrow("Database is down");
  });

  it("also reads a top-level message", async () => {
    mockFetch(json(503, { message: "Busy" }));
    await expect(fetchProfile(BASE)).rejects.toThrow("Busy");
  });

  it("falls back to the status when there is no message", async () => {
    mockFetch(new Response("oops", { status: 500 }));
    await expect(fetchProfile(BASE)).rejects.toThrow("Request failed (500)");
  });
});

describe("putProfile", () => {
  it("sends the profile with PUT and returns what the server stored", async () => {
    const fetchMock = mockFetch(json(200, PROFILE));
    await expect(putProfile(BASE, PROFILE)).resolves.toEqual(PROFILE);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BASE}/profile`);
    expect(init.method).toBe("PUT");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body)).toEqual(PROFILE);
  });

  it("returns the submitted profile when the server sends no body", async () => {
    mockFetch(new Response(null, { status: 204 }));
    await expect(putProfile(BASE, PROFILE)).resolves.toEqual(PROFILE);
  });

  it("uses the server's validation message", async () => {
    mockFetch(json(400, { error: { message: "dailyCalorieGoal is too high" } }));
    await expect(putProfile(BASE, PROFILE)).rejects.toThrow("dailyCalorieGoal is too high");
  });
});