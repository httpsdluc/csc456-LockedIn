import type pg from "pg";
import { toIsoUtc } from "./dates.js";
import type { ProfileStore } from "./profile-store.js";
import type { FitnessLevel, Goal, Profile } from "./types.js";

/**
 * The profiles table from CONTRACT.md ("Database"), created if it isn't there yet.
 * One row (id = 1) for the demo user until login exists. Change CONTRACT.md first
 * if this needs to change.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  goal TEXT NOT NULL CHECK (goal IN ('cut', 'maintain', 'bulk')),
  fitness_level TEXT NOT NULL CHECK (fitness_level IN ('beginner', 'intermediate', 'advanced')),
  daily_calorie_goal INTEGER NOT NULL CHECK (daily_calorie_goal BETWEEN 1000 AND 6000),
  workout_days_per_week INTEGER NOT NULL CHECK (workout_days_per_week BETWEEN 0 AND 7),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

const COLUMNS = "goal, fitness_level, daily_calorie_goal, workout_days_per_week, updated_at";

interface ProfileRow {
  goal: Goal;
  fitness_level: FitnessLevel;
  daily_calorie_goal: number;
  workout_days_per_week: number;
  updated_at: Date;
}

function toProfile(row: ProfileRow): Profile {
  return {
    goal: row.goal,
    fitnessLevel: row.fitness_level,
    dailyCalorieGoal: row.daily_calorie_goal,
    workoutDaysPerWeek: row.workout_days_per_week,
    updatedAt: toIsoUtc(row.updated_at),
  };
}

/** Postgres-backed profile. Same behavior as MemoryProfileStore, but it survives restarts. */
export class PgProfileStore implements ProfileStore {
  // Shares the pool with PgMealStore, so the API keeps one set of connections.
  constructor(private readonly pool: pg.Pool) {}

  /** Creates the table. Safe to run on every start. */
  async migrate(): Promise<void> {
    await this.pool.query(SCHEMA);
  }

  async get(): Promise<Profile | null> {
    const { rows } = await this.pool.query<ProfileRow>(`SELECT ${COLUMNS} FROM profiles WHERE id = 1`);
    return rows[0] ? toProfile(rows[0]) : null;
  }

  // PUT /profile replaces the whole profile, so one upsert handles the first save and every one after it.
  async save(profile: Profile): Promise<Profile> {
    const { rows } = await this.pool.query<ProfileRow>(
      `INSERT INTO profiles (id, goal, fitness_level, daily_calorie_goal, workout_days_per_week, updated_at)
       VALUES (1, $1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET
         goal = EXCLUDED.goal,
         fitness_level = EXCLUDED.fitness_level,
         daily_calorie_goal = EXCLUDED.daily_calorie_goal,
         workout_days_per_week = EXCLUDED.workout_days_per_week,
         updated_at = EXCLUDED.updated_at
       RETURNING ${COLUMNS}`,
      [profile.goal, profile.fitnessLevel, profile.dailyCalorieGoal, profile.workoutDaysPerWeek, profile.updatedAt],
    );
    return toProfile(rows[0]!);
  }
}
