import { createApp } from "./app.js";
import { loadFixtureMeals } from "./fixtures.js";
import { PgProfileStore } from "./pg-profile-store.js";
import { createPool, PgMealStore } from "./pg-store.js";
import type { ProfileStore } from "./profile-store.js";
import { MemoryMealStore, type MealStore } from "./store.js";

// 3001 so it doesn't fight Next.js for 3000 when both run locally.
const port = Number(process.env.PORT ?? 3001);
const seed = process.env.SEED_FIXTURES === "false" ? [] : loadFixtureMeals();

// DATABASE_URL switches the API to Postgres. Without it, meals and the profile
// live in memory and reset on restart, which is fine for local dev and tests.
async function createStores(): Promise<{ store: MealStore; profileStore?: ProfileStore }> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("storage: in memory (set DATABASE_URL to use Postgres)");
    return { store: new MemoryMealStore(seed) };
  }
  const pool = createPool(url);
  const store = new PgMealStore(pool);
  const profileStore = new PgProfileStore(pool);
  const { statStatements } = await store.migrate();
  await profileStore.migrate();
  const seeded = await store.seedIfEmpty(seed.map(({ id: _id, ...meal }) => meal));
  console.log(
    `storage: postgres (seeded ${seeded} meals, pg_stat_statements ${statStatements ? "on" : "off"})`,
  );
  return { store, profileStore };
}

const { store, profileStore } = await createStores();

const app = createApp({
  store,
  // Undefined without DATABASE_URL, so createApp falls back to the in-memory profile.
  profileStore,
  // Render sets RENDER_GIT_COMMIT on every deploy; GIT_SHA wins if set by hand.
  version: (process.env.GIT_SHA ?? process.env.RENDER_GIT_COMMIT)?.slice(0, 7) ?? "dev",
  corsOrigin: process.env.CORS_ORIGIN,
  openRouterApiKey: process.env.OPENROUTER_API_KEY,
});

app.listen(port, () => {
  console.log(`api listening on http://localhost:${port}`);
});
