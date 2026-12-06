import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
  test: {
    name: "web",
    environment: "jsdom",
    include: ["src/**/*.spec.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "**/e2e/**", "**/*.e2e.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
