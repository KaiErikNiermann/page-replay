import { defineConfig } from "vitest/config";

// The Bombadil explorer (test/bombadil/explore.check.ts): minutes long, so outside the suite.
export default defineConfig({
  test: {
    include: ["test/bombadil/**/*.check.ts"],
    environment: "node",
    hookTimeout: 60_000,
  },
});
