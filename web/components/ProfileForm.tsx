"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { getApiUrl } from "@/lib/api";
import {
  DEFAULT_PROFILE,
  FITNESS_LEVELS,
  GOALS,
  GOAL_LABELS,
  MAX_CALORIE_GOAL,
  MIN_CALORIE_GOAL,
  ProfileError,
  clearSavedProfile,
  fetchProfile,
  putProfile,
  saveProfile,
  useSavedProfile,
  validateProfileForm,
  type Profile,
  type ProfileFormValues,
} from "@/lib/profile";

const inputClass =
  "mt-1.5 w-full rounded-xl border border-[#2E2B57] bg-[#13122B] px-3.5 py-2.5 text-[#F1F0FA] placeholder:text-[#6F6C99] focus:border-[#8B7CFF] focus:outline-none focus:ring-4 focus:ring-[#8B7CFF]/20";

const labelClass = "text-sm font-medium text-[#B9B6DA]";

const errorClass = "rounded-xl bg-[#3D1A26] px-4 py-3 text-sm text-[#FF9DB0]";

const buttonClass =
  "w-full rounded-xl bg-[#8B7CFF] px-5 py-3 font-semibold text-[#13122B] hover:bg-[#A397FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B7CFF] disabled:opacity-60 sm:w-auto";

const STORAGE_ERROR =
  "Could not save your profile. Check that this browser allows site data, then try again.";
const SAVE_ERROR = "Could not save your profile. Check your connection, then try again.";
const LOAD_ERROR = "Could not load your profile. Check your connection, then try again.";

const LOCAL_NOTE = "Saved in this browser until accounts are added.";
const LIVE_NOTE = "Saved on the LockedIn server.";

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// Shows the server's message when there is one, otherwise a friendly fallback.
const describe = (err: unknown, fallback: string) =>
  err instanceof ProfileError ? err.message : fallback;

const toFormValues = (profile: Profile): ProfileFormValues => ({
  goal: profile.goal,
  fitnessLevel: profile.fitnessLevel,
  dailyCalorieGoal: String(profile.dailyCalorieGoal),
  workoutDaysPerWeek: String(profile.workoutDaysPerWeek),
});

// Saving in the browser finishes right away; saving to the API returns a promise.
type SaveHandler = (profile: Profile) => void | Promise<unknown>;

// Live mode uses the API; demo mode (no API URL) keeps the profile in this browser.
export default function ProfileForm() {
  const apiUrl = getApiUrl();
  return apiUrl ? <LiveProfileForm apiUrl={apiUrl} /> : <LocalProfileForm />;
}

// Loads the saved profile, then hands it to the fields as their starting values.
// The key starts the fields over once the saved profile has been read.
function LocalProfileForm() {
  const saved = useSavedProfile();
  return (
    <ProfileFields
      key={saved ? JSON.stringify(saved) : "new"}
      initial={saved ?? DEFAULT_PROFILE}
      isNew={!saved}
      note={LOCAL_NOTE}
      onSave={(profile) => {
        if (!saveProfile(profile)) throw new ProfileError(STORAGE_ERROR);
      }}
    />
  );
}

type LoadState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; profile: Profile | null };

function LiveProfileForm({ apiUrl }: { apiUrl: string }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetchProfile(apiUrl).then(
      (profile) => {
        if (!active) return;
        // Keep this browser's copy in step with the server, so the dashboard
        // and workouts use the same profile (or none).
        if (profile) saveProfile(profile);
        else clearSavedProfile();
        setState({ status: "ready", profile });
      },
      (err: unknown) => {
        if (active) setState({ status: "failed", message: describe(err, LOAD_ERROR) });
      },
    );
    return () => {
      active = false;
    };
  }, [apiUrl, attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((count) => count + 1);
  }

  if (state.status === "loading") {
    return (
      <p role="status" data-testid="profile-loading" className="text-sm text-[#A9A7C9]">
        Loading your profile… The server can take a few seconds to wake up.
      </p>
    );
  }

  if (state.status === "failed") {
    return (
      <div className="space-y-4">
        <p role="alert" data-testid="profile-load-error" className={errorClass}>
          {state.message}
        </p>
        <button type="button" data-testid="profile-retry" onClick={retry} className={buttonClass}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <ProfileFields
      initial={state.profile ?? DEFAULT_PROFILE}
      isNew={!state.profile}
      note={LIVE_NOTE}
      onSave={async (profile) => {
        const saved = await putProfile(apiUrl, profile);
        saveProfile(saved);
      }}
    />
  );
}

function ProfileFields({
  initial,
  isNew,
  note,
  onSave,
}: {
  initial: Profile;
  isNew: boolean;
  note: string;
  onSave: SaveHandler;
}) {
  const [values, setValues] = useState<ProfileFormValues>(() => toFormValues(initial));
  const [error, setError] = useState<string | null>(null);
  const [savedGoal, setSavedGoal] = useState<number | null>(null);
  const [neverSaved, setNeverSaved] = useState(isNew);
  const [saving, setSaving] = useState(false);

  const update =
    (field: keyof ProfileFormValues) =>
    (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setSavedGoal(null);
      setValues((current) => ({ ...current, [field]: event.target.value }));
    };

  function finish(profile: Profile) {
    setError(null);
    setNeverSaved(false);
    setSavedGoal(profile.dailyCalorieGoal);
  }

  function fail(err: unknown) {
    setError(describe(err, SAVE_ERROR));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = validateProfileForm(values);
    if (typeof result === "string") {
      setError(result);
      return;
    }

    let pending: void | Promise<unknown>;
    try {
      pending = onSave(result);
    } catch (err) {
      fail(err);
      return;
    }

    if (!pending) {
      finish(result);
      return;
    }

    setError(null);
    setSavedGoal(null);
    setSaving(true);
    void pending.then(() => finish(result), fail).finally(() => setSaving(false));
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Your profile"
      data-testid="profile-form"
      className="space-y-4"
    >
      {neverSaved && (
        <p data-testid="profile-new" className="text-sm text-[#A9A7C9]">
          You haven&apos;t saved a profile yet, so these are the starting values.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="profile-goal" className={labelClass}>
            Goal
          </label>
          <select
            id="profile-goal"
            data-testid="profile-goal-select"
            className={inputClass}
            value={values.goal}
            onChange={update("goal")}
          >
            {GOALS.map((goal) => (
              <option key={goal} value={goal}>
                {GOAL_LABELS[goal]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="profile-level" className={labelClass}>
            Fitness level
          </label>
          <select
            id="profile-level"
            data-testid="profile-level-select"
            className={inputClass}
            value={values.fitnessLevel}
            onChange={update("fitnessLevel")}
          >
            {FITNESS_LEVELS.map((level) => (
              <option key={level} value={level}>
                {capitalize(level)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="profile-calories" className={labelClass}>
            Daily calorie goal
          </label>
          <input
            id="profile-calories"
            data-testid="profile-calories-input"
            type="number"
            min={MIN_CALORIE_GOAL}
            max={MAX_CALORIE_GOAL}
            step={1}
            inputMode="numeric"
            className={inputClass}
            value={values.dailyCalorieGoal}
            onChange={update("dailyCalorieGoal")}
            aria-required="true"
          />
        </div>

        <div>
          <label htmlFor="profile-days" className={labelClass}>
            Workout days per week
          </label>
          <input
            id="profile-days"
            data-testid="profile-days-input"
            type="number"
            min={0}
            max={7}
            step={1}
            inputMode="numeric"
            className={inputClass}
            value={values.workoutDaysPerWeek}
            onChange={update("workoutDaysPerWeek")}
            aria-required="true"
          />
        </div>
      </div>

      <p className="text-xs text-[#A9A7C9]">
        {note} LockedIn gives general fitness guidance, not medical advice.
      </p>

      {error && (
        <p role="alert" data-testid="profile-error" className={errorClass}>
          {error}
        </p>
      )}

      {savedGoal !== null && (
        <p
          role="status"
          data-testid="profile-saved"
          className="rounded-xl bg-[#123634] px-4 py-3 text-sm text-[#7FE3D8]"
        >
          Profile saved. Your daily goal is now {savedGoal} kcal.{" "}
          <Link href="/" className="font-semibold underline">
            Go to your dashboard
          </Link>
        </p>
      )}

      <button type="submit" data-testid="profile-submit" disabled={saving} className={buttonClass}>
        {saving ? "Saving…" : "Save profile"}
      </button>
    </form>
  );
}