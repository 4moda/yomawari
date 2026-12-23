import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { configDefaults, defineConfig } from "vitest/config";

// The universe file at the repository root (ADR 0007). The web fetches it as /data/universe.json:
// served from its place in dev, copied to dist/data/ by the build (and so served by preview).
// Not `publicDir: data`, which would also serve data/sde/ (the SDE download, outside git).
// A path relative to packages/web: an absolute one finds nothing when its case differs from the disk's.
const dataFiles = ["../../data/universe.json", "../../data/ships.json"];

// Where /api goes (dev server and preview): the API server on :3000, or the E2E one
// (playwright.config.ts sets YOMAWARI_API_URL, so the tests never use a running dev server).
const apiUrl = process.env["YOMAWARI_API_URL"] ?? "http://localhost:3000";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [
    react(),
    !isSsrBuild &&
      viteStaticCopy({
        targets: [{ src: dataFiles, dest: "data", rename: { stripBase: true } }],
      }),
  ],
  build: {
    // Vite's own list of the npm packages in the bundle: name, version, licence and its text.
    // Written to dist/licenses.txt (as Markdown) at each build, so not in git; the about page
    // links to it. The dev server has no such file (its SPA fallback answers with index.html), so
    // the E2E tests run on the build (preview).
    license: { fileName: "licenses.txt" },
  },
  // These two files of /data/ are made in the cloud on a schedule; the local server answers them.
  // The preview server takes the same proxy (preview.proxy defaults to server.proxy).
  server: {
    proxy: {
      "/api": apiUrl,
      "/data/sovereignty.json": apiUrl,
      "/data/activity.json": apiUrl,
      "/killmails": apiUrl,
    },
  },
  test: {
    name: "web",
    environment: "jsdom",
    include: ["src/**/*.spec.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "**/e2e/**", "**/*.e2e.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
}));
