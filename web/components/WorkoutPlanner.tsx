"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ApiError, errorMessage, getApiUrl } from "@/lib/api";
import { fetchProfile, saveProfile, useSavedProfile, type Profile } from "@/lib/profile";
import {
  CHECK_IN_RESULTS, EQUIPMENT, FOCUS_OPTIONS, SESSION_LENGTHS, TRAINING_WEEK_MS, generateWorkout,
  reviewWorkout, trainingWeek,
  type CheckIn, type Equipment, type Focus, type SessionMinutes, type WorkoutPlan, type WorkoutReview,
} from "@/lib/workouts";

type SavedWorkout = {
  plan: WorkoutPlan;
  equipment: Equipment;
  sessionMinutes: SessionMinutes;
  focus: Focus;
  startedWeek: string;
  checkIns: CheckIn[];
};
type Proposal = Exclude<WorkoutReview, { action: "keep_plan" }>;

const storageKey = "lockedin.workouts.v1";
const changeEvent = "lockedin:workouts-changed";
const card = "rounded-2xl bg-[#1B1A36] p-5 ring-1 ring-[#2E2B57] sm:p-6";
const button = "rounded-lg bg-[#8B7CFF] px-4 py-2 text-sm font-semibold text-[#13122B] disabled:opacity-50";
const select = "rounded-lg bg-[#13122B] px-3 py-2 text-sm text-[#F1F0FA] ring-1 ring-[#423D75]";
const actionLabels: Record<Proposal["action"], string> = {
  adjust_schedule: "Adjust training days",
  reduce_volume: "Reduce training volume",
  increase_volume: "Increase training volume",
};

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changeEvent, listener);
  };
}

function readWorkout(): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function parseWorkout(raw: string | null): SavedWorkout | null {
  try {
    const saved = raw ? JSON.parse(raw) as SavedWorkout : null;
    if (!(saved && Array.isArray(saved.plan?.sessions) && Array.isArray(saved.checkIns) &&
      Object.hasOwn(EQUIPMENT, saved.equipment) && typeof saved.startedWeek === "string")) return null;
    // Data saved before session length and focus existed falls back to the defaults.
    return {
      ...saved,
      sessionMinutes: Object.hasOwn(SESSION_LENGTHS, saved.sessionMinutes) ? saved.sessionMinutes : 45,
      focus: Object.hasOwn(FOCUS_OPTIONS, saved.focus) ? saved.focus : "balanced",
    };
  } catch {
    return null;
  }
}

function saveWorkout(workout: SavedWorkout) {
  window.localStorage.setItem(storageKey, JSON.stringify(workout));
  window.dispatchEvent(new Event(changeEvent));
}

function Sessions({ plan, checkIns, onCheckIn, disabled }: {
  plan: WorkoutPlan;
  checkIns?: CheckIn[];
  onCheckIn?: (session: number, result: CheckIn["result"] | "") => void;
  disabled?: boolean;
}) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2" data-testid="workout-sessions">
      {plan.sessions.map((session, index) => {
        const number = index + 1;
        return (
          <li key={number} className={card}>
            <h3 className="font-semibold">Workout {number} · {session.title}</h3>
            <ul className="my-3 space-y-2 text-sm text-[#D0CDEC]">
              {session.exercises.map((exercise, i) => (
                <li key={i}>{exercise.name} · {exercise.sets} {exercise.sets === 1 ? "set" : "sets"} × {exercise.target}</li>
              ))}
            </ul>
            {onCheckIn && (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span>Check-in</span>
                <select
                  aria-label={`Workout ${number} check-in`}
                  className={select}
                  disabled={disabled}
                  value={checkIns?.find((entry) => entry.session === number)?.result ?? ""}
                  onChange={(event) => onCheckIn(number, event.target.value as CheckIn["result"] | "")}
                >
                  <option value="">No check-in</option>
                  {Object.entries(CHECK_IN_RESULTS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function WorkoutPlanner() {
  const localProfile = useSavedProfile();
  const [serverProfile, setServerProfile] = useState<Profile | null>(null);
  const profile = localProfile ?? serverProfile;
  const raw = useSyncExternalStore(subscribe, readWorkout, () => null);
  const saved = useMemo(() => parseWorkout(raw), [raw]);
  const [selectedEquipment, setEquipment] = useState<Equipment | null>(null);
  const [selectedSessionMinutes, setSessionMinutes] = useState<SessionMinutes | null>(null);
  const [selectedFocus, setFocus] = useState<Focus | null>(null);
  const [selectedWeek, setWeek] = useState<string | null>(null);
  const [working, setWorking] = useState<"generate" | "review" | null>(null);
  const [proposal, setProposal] = useState<{ review: Proposal; source: string | null } | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const baseUrl = getApiUrl();

  // A browser that never opened /profile has no copy of the profile. In live mode, load the
  // one saved on the server and keep a copy, so the plan uses the same goal, level and days.
  useEffect(() => {
    if (!baseUrl || localProfile) return;
    let cancelled = false;
    fetchProfile(baseUrl).then(
      (saved) => {
        if (cancelled || !saved) return;
        saveProfile(saved);
        setServerProfile(saved);
      },
      () => {
        // Server unreachable: keep pointing the user to /profile, the same as with no profile.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [baseUrl, localProfile]);
  const equipment = selectedEquipment ?? saved?.equipment ?? "bodyweight";
  const sessionMinutes = selectedSessionMinutes ?? saved?.sessionMinutes ?? 45;
  const focus = selectedFocus ?? saved?.focus ?? "balanced";
  const currentWeek = saved ? trainingWeek(new Date()) : "";
  const weeks = saved ? Array.from({ length: 4 }, (_, index) =>
    new Date(Date.parse(currentWeek) - index * TRAINING_WEEK_MS).toISOString().slice(0, 10)
  ).filter((week) => week >= saved.startedWeek) : [];
  const week = selectedWeek && weeks.includes(selectedWeek) ? selectedWeek : currentWeek;
  const recent = saved?.checkIns.filter((entry) => weeks.includes(entry.week)) ?? [];
  const pending = proposal?.source === raw ? proposal?.review : null;
  const canGenerate = Boolean(baseUrl && profile && profile.workoutDaysPerWeek > 0 && !working);

  function save(workout: SavedWorkout, message: string) {
    try {
      saveWorkout(workout);
      setError("");
      setStatus(message);
      return true;
    } catch {
      setStatus("");
      setError("Could not save your workout data in this browser.");
      return false;
    }
  }

  async function run(action: "generate" | "review") {
    if (!baseUrl || !profile || !canGenerate) return;
    if (action === "review" && (!saved || !recent.length)) return;
    setWorking(action);
    setError("");
    setStatus("");
    setProposal(null);

    const inputs = {
      goal: profile.goal,
      fitnessLevel: profile.fitnessLevel,
      workoutDaysPerWeek: profile.workoutDaysPerWeek,
      equipment,
      sessionMinutes,
      focus,
    };
    try {
      if (action === "review" && saved) {
        const review = await reviewWorkout(baseUrl, {
          ...inputs, equipment: saved.equipment, sessionMinutes: saved.sessionMinutes, focus: saved.focus,
        }, saved.plan, recent);
        if (review.action === "keep_plan") {
          setStatus("Keep your current plan. There is no recommended change based on your recent check-ins.");
        } else {
          setProposal({ review, source: raw });
        }
      } else {
        const plan = await generateWorkout(baseUrl, inputs);
        if (readWorkout() !== raw) {
          setError("Your workout data changed in another tab. Review it and try again.");
          return;
        }
        const message = plan.source === "fallback"
          ? "Workout plan saved. The AI is unavailable right now, so this is a standard plan built from your profile."
          : "Workout plan saved.";
        if (save({ plan, equipment, sessionMinutes, focus, startedWeek: trainingWeek(new Date()), checkIns: [] }, message)) {
          setReplacing(false);
        }
      }
    } catch (err) {
      if (action === "review" && err instanceof ApiError && err.status === 503) {
        setStatus("Weekly reviews need the AI, which isn't available right now. Your plan hasn't changed.");
      } else {
        setError(errorMessage(err, "Could not load a workout recommendation."));
      }
    } finally {
      setWorking(null);
    }
  }

  function recordCheckIn(session: number, result: CheckIn["result"] | "") {
    if (!saved || working || readWorkout() !== raw) return;
    const checkIns = recent.filter((entry) => entry.week !== week || entry.session !== session);
    if (result) checkIns.push({ week, session, result });
    if (save({ ...saved, checkIns }, "Check-in saved.")) setProposal(null);
  }

  function accept() {
    if (!pending || !saved || readWorkout() !== raw) return;
    if (save({ ...saved, plan: pending.plan, startedWeek: currentWeek, checkIns: [] }, "Updated workout plan saved.")) {
      setProposal(null);
    }
  }

  return (
    <div className="space-y-5">
      <section className={card} aria-labelledby="workout-heading">
        <h2 id="workout-heading" className="text-2xl font-bold">Weekly workout plan</h2>
        {!profile && <p className="my-3 text-sm">Save your <Link className="underline" href="/profile">fitness profile</Link> to get a plan.</p>}
        {profile?.workoutDaysPerWeek === 0 && (
          <p className="my-3 text-sm">Set at least one workout day in your <Link className="underline" href="/profile">profile</Link> to generate a plan.</p>
        )}
        {!baseUrl && <p className="my-3 text-sm">Connect the LockedIn API to generate or review plans.</p>}
        {(!saved || replacing) && (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              Available equipment
              <select className={select} value={equipment} disabled={Boolean(working)}
                onChange={(event) => setEquipment(event.target.value as Equipment)}>
                {Object.entries(EQUIPMENT).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Session length
              <select className={select} value={sessionMinutes} disabled={Boolean(working)}
                onChange={(event) => setSessionMinutes(Number(event.target.value) as SessionMinutes)}>
                {Object.entries(SESSION_LENGTHS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Focus
              <select className={select} value={focus} disabled={Boolean(working)}
                onChange={(event) => setFocus(event.target.value as Focus)}>
                {Object.entries(FOCUS_OPTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button className={button} data-testid="generate-workout" onClick={() => void run("generate")}
              disabled={!canGenerate}>
              {working === "generate" ? "Generating…" : "Generate workout plan"}
            </button>
            {replacing && (
              <button className={select} onClick={() => setReplacing(false)} disabled={Boolean(working)}>Cancel</button>
            )}
            <p className="w-full text-xs text-[#D0CDEC]">
              {replacing ? "The new plan replaces your current plan and its check-ins. " : ""}
              This can take up to 30 seconds.
            </p>
          </div>
        )}
        {error && <p className="mt-4 text-sm text-[#FFB3B3]" role="alert" data-testid="workout-error">{error}</p>}
        {status && <p className="mt-4 text-sm" role="status">{status}</p>}
      </section>

      {saved && (
        <section className="space-y-4" aria-labelledby="active-workout">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="active-workout" className="text-lg font-semibold">Current plan</h2>
              {saved.plan.source === "fallback" && (
                <p className="text-xs text-[#D0CDEC]">
                  <span className="rounded-full bg-[#2E2B57] px-2 py-0.5 font-semibold text-[#F1F0FA]">Standard plan</span>{" "}
                  Built from your profile while the AI was unavailable.
                </p>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm">
              Week starting
              <select className={select} value={week} onChange={(event) => setWeek(event.target.value)}>
                {weeks.map((date) => <option key={date} value={date}>{date}{date === currentWeek ? " (this week)" : ""}</option>)}
              </select>
            </label>
          </div>
          <Sessions plan={saved.plan} checkIns={recent.filter((entry) => entry.week === week)}
            onCheckIn={recordCheckIn} disabled={Boolean(working)} />
          <div className="flex flex-wrap items-center gap-3">
            <button className={button} onClick={() => void run("review")}
              disabled={!canGenerate || !recent.length}>
              {working === "review" ? "Reviewing… this can take up to 45 seconds" : "Review my week"}
            </button>
            <span className="text-sm text-[#D0CDEC]">{recent.length} recent {recent.length === 1 ? "check-in" : "check-ins"}</span>
            {!replacing && (
              <button className={select} onClick={() => setReplacing(true)} disabled={Boolean(working)}>Start a new plan</button>
            )}
          </div>
        </section>
      )}

      {pending && (
        <section className="space-y-4" aria-labelledby="proposed-workout">
          <h2 id="proposed-workout" className="text-lg font-semibold">Proposed plan · {actionLabels[pending.action]}</h2>
          <Sessions plan={pending.plan} />
          <p className="text-sm text-[#D0CDEC]">Accepting starts a new check-in history for this plan.</p>
          <div className="flex flex-wrap gap-3">
            <button className={button} onClick={accept}>Accept updated plan</button>
            <button className={select} onClick={() => setProposal(null)}>Keep current plan</button>
          </div>
        </section>
      )}
    </div>
  );
}
