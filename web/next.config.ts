import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // e2e runs extra dev servers for the mocked API and Workouts tests; a separate build folder for each avoids Next's one-dev-server-per-folder lock.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
