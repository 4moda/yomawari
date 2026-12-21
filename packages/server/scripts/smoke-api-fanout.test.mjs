import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

test("offline smoke allows older HTTP-only artifacts but not for WebSocket deploy", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "yomawari-fanout-smoke-"));
  const candidate = join(temp.path, "candidate");
  const legacy = join(temp.path, "legacy");
  await mkdir(candidate);
  await mkdir(legacy);
  const zip = fileURLToPath(new URL("../dist/aws-api/api.zip", import.meta.url));
  execFileSync("python", ["-I", "-m", "zipfile", "-e", zip, candidate]);
  for (const file of ["universe.json", "release.txt"]) {
    await copyFile(join(candidate, file), join(legacy, file));
  }
  // Keep the genuine HTTP handler and remove only newer exports, with no AWS calls.
  const bundleUrl = pathToFileURL(join(candidate, "index.mjs")).href;
  await writeFile(
    join(legacy, "index.mjs"),
    `export { handler, createApiLambdaHandler } from ${JSON.stringify(bundleUrl)};\n`,
  );
  const script = fileURLToPath(new URL("./smoke-api-package.mjs", import.meta.url));
  const env = { ...process.env };
  delete env["YOMAWARI_CI_API_COMMIT_SHA"];
  function run(bundle, websocket, feed = "false") {
    return spawnSync(process.execPath, [script], {
      encoding: "utf8",
      env: {
        ...env,
        YOMAWARI_SMOKE_BUNDLE_DIR: bundle,
        YOMAWARI_SMOKE_WEBSOCKET: websocket,
        YOMAWARI_SMOKE_FEED: feed,
      },
    });
  }

  const http = run(legacy, "false");
  assert.equal(http.status, 0, http.stderr);
  const missing = run(legacy, "true");
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /API bundle is missing the fanout export/);
  const missingFeed = run(legacy, "false", "true");
  assert.notEqual(missingFeed.status, 0);
  assert.match(missingFeed.stderr, /missing the Feed collector export/);
  const current = run(candidate, "true", "true");
  assert.equal(current.status, 0, current.stderr);
});
