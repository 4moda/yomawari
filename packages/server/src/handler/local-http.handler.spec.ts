import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHttpHandler, NoOriginRequirement } from "./http.handler";
import { expect, it } from "vitest";
import { apiError } from "@yomawari/shared/api-error";
import { mountInstalledWeb, mountStaticData } from "./local-http.handler";

it("serves the installed UI and API on one origin without exposing neighbouring files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yomawari-installed-web-"));
  try {
    const root = join(dir, "web");
    mkdirSync(join(root, "assets"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<title>yomawari</title>");
    writeFileSync(join(root, "assets", "app.js"), "export {};");
    writeFileSync(join(dir, "local.env"), "PRIVATE_FIXTURE=do-not-serve");
    const app = createHttpHandler([], {
      webOrigin: "http://127.0.0.1:43100",
      originRequirement: new NoOriginRequirement(),
    });

    mountInstalledWeb(app, root);

    expect(await (await app.request("/")).text()).toBe("<title>yomawari</title>");

    expect(await (await app.request("/assets/app.js")).text()).toBe("export {};");
    expect((await app.request("/local.env")).status).toBe(404);
    expect((await app.request("/api/unknown")).status).toBe(404);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it("serves the scheduled files, and never caches a failure", async () => {
  const app = createHttpHandler([], {
    webOrigin: "http://127.0.0.1:43100",
    originRequirement: new NoOriginRequirement(),
  });
  const activity = { formatVersion: 1, systemActivities: [] } as const;
  mountStaticData(
    app,
    { file: () => Promise.resolve(apiError("unavailable", "down")) },
    { file: () => Promise.resolve(activity) },
  );

  const good = await app.request("/data/activity.json");
  expect(good.headers.get("cache-control")).toBe("max-age=300");
  expect(await good.json()).toEqual(activity);
  const bad = await app.request("/data/sovereignty.json");
  expect(bad.status).toBe(503);
  expect(bad.headers.get("cache-control")).toBe("no-store");
});
