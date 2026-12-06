import { defineConfig } from "vitest/config";

// Root project: only the repository scripts. Each workspace package runs its own tests.
export default defineConfig({
  test: {
    include: ["scripts/**/*.spec.ts"],
  },
});
