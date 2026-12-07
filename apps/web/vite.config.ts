import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { configDefaults, defineConfig } from "vitest/config";

// The universe file at the repository root (ADR 0007). The web fetches it as /data/universe.json:
// served from its place in dev, copied to dist/data/ by the build (and so served by preview).
// Not `publicDir: data`, which would also serve data/sde/ (the SDE download, outside git).
// A path relative to apps/web: an absolute one finds nothing when its case differs from the disk's.
const universeFile = "../../data/universe.json";

export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: [{ src: universeFile, dest: "data", rename: { stripBase: true } }],
    }),
  ],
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
