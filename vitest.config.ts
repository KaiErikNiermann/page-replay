import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // The end-to-end test launches two browsers and replays in real time.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
