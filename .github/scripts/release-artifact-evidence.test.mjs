import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./release-artifact-evidence.py", import.meta.url));
const python = process.platform === "win32" ? "python" : "python3";
const tag = "v0.1.0-snapshot.42";
const formalTag = "v0.1.0";
const commit = "a".repeat(40);
const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const sha256B64 = (data) => createHash("sha256").update(data).digest("base64");

function runEvidence(...args) {
  return spawnSync(python, ["-I", scriptPath, ...args], { encoding: "utf8" });
}

function makeZip(path, members) {
  const py = `
import json, sys
from zipfile import ZipFile
with ZipFile(sys.argv[1], "w") as archive:
    for name, content in json.loads(sys.argv[2]).items():
        archive.writestr(name, content)
`;
  const result = spawnSync(python, ["-I", "-c", py, path, JSON.stringify(members)], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

async function withWorkspace(fn) {
  const dir = await mkdtemp(join(tmpdir(), "yomawari-evidence-test-"));
  try {
    await fn(dir);
  } finally {
    const resolved = await realpath(dir);
    assert.equal(dirname(resolved), await realpath(tmpdir()));
    await rm(resolved, { recursive: true, force: true });
  }
}

async function makeCandidate(dir, { releaseTxt = `app-${tag}\n`, apiManifest, webManifest } = {}) {
  const apiDir = join(dir, "candidate/packages/server/dist/aws-api");
  const webDir = join(dir, "candidate/dist/ci-web");
  await mkdir(apiDir, { recursive: true });
  await mkdir(webDir, { recursive: true });
  const apiZip = join(apiDir, "api.zip");
  const webZip = join(webDir, "web.zip");
  makeZip(apiZip, {
    "index.mjs": "export {};\n",
    ...(releaseTxt !== null ? { "release.txt": releaseTxt } : {}),
  });
  makeZip(webZip, { "index.html": "<!doctype html>\n" });
  const apiBytes = await readFile(apiZip);
  const webBytes = await readFile(webZip);
  const api = {
    filename: "api.zip",
    packageTag: `app-${tag}`,
    codeSha256: sha256B64(apiBytes),
  };
  await writeFile(
    join(apiDir, "api-manifest.json"),
    JSON.stringify(apiManifest ?? { ...api, commitSha: commit }),
  );
  await writeFile(
    join(webDir, "web-manifest.json"),
    JSON.stringify(
      webManifest ?? { filename: "web.zip", sha256: sha256Hex(webBytes), commitSha: commit, api },
    ),
  );
  return { apiZip, webZip, apiBytes, webBytes, api };
}

test("release-artifact-evidence receipt validation", async () => {
  await withWorkspace(async (dir) => {
    const valid = {
      artifactTag: tag,
      commitSha: commit,
      sha256: { "api.zip": "1".repeat(64), "web.zip": "2".repeat(64) },
    };
    const file = join(dir, "receipt.json");
    await writeFile(file, JSON.stringify(valid));

    const okSnapshot = runEvidence("receipt", file, tag, commit);
    assert.equal(okSnapshot.status, 0, okSnapshot.stderr);
    assert.equal(okSnapshot.stdout.trim(), tag);

    const okFormal = runEvidence("receipt", file, formalTag, commit);
    assert.equal(okFormal.status, 0, okFormal.stderr);
    assert.equal(okFormal.stdout.trim(), tag);

    const badCases = [
      [
        "duplicate key",
        `{"artifactTag":"${tag}","artifactTag":"${tag}","commitSha":"${commit}","sha256":{"api.zip":"${"1".repeat(64)}","web.zip":"${"2".repeat(64)}"}}`,
        tag,
        commit,
      ],
      ["extra field", JSON.stringify({ ...valid, extra: true }), tag, commit],
      ["oversized", " ".repeat(4097), tag, commit],
      ["empty", "", tag, commit],
      ["wrong commit", JSON.stringify({ ...valid, commitSha: "b".repeat(40) }), tag, commit],
      ["snapshot mismatch", JSON.stringify(valid), "v0.1.0-snapshot.43", commit],
      ["formal version mismatch", JSON.stringify(valid), "v0.2.0", commit],
      [
        "uppercase sha256",
        JSON.stringify({
          ...valid,
          sha256: { "api.zip": "A".repeat(64), "web.zip": "2".repeat(64) },
        }),
        tag,
        commit,
      ],
      [
        "missing web hash",
        JSON.stringify({ ...valid, sha256: { "api.zip": "1".repeat(64) } }),
        tag,
        commit,
      ],
      [
        "non-canonical tag",
        JSON.stringify({ ...valid, artifactTag: "v0.1.0-snapshot.042" }),
        "v0.1.0-snapshot.042",
        commit,
      ],
    ];
    for (const [label, body, releaseTag, sha] of badCases) {
      await writeFile(file, body);
      const res = runEvidence("receipt", file, releaseTag, sha);
      assert.notEqual(res.status, 0, `expected failure for ${label}`);
    }
  });
});

test("release-artifact-evidence candidate, archives, zip-sha256, and same", async () => {
  await withWorkspace(async (dir) => {
    const { apiZip, webZip, apiBytes, webBytes, api } = await makeCandidate(dir);
    const expected = join(dir, "expected.json");

    const okCandidate = runEvidence("candidate", join(dir, "candidate"), tag, commit, expected);
    assert.equal(okCandidate.status, 0, okCandidate.stderr);

    const okArchives = runEvidence("archives", expected, tag, commit, apiZip, webZip);
    assert.equal(okArchives.status, 0, okArchives.stderr);
    assert.equal(okArchives.stdout.trim(), sha256B64(apiBytes));

    const okApiSha = runEvidence("zip-sha256", expected, tag, commit, "api.zip");
    assert.equal(okApiSha.status, 0);
    assert.equal(okApiSha.stdout.trim(), sha256B64(apiBytes));

    const okWebSha = runEvidence("zip-sha256", expected, tag, commit, "web.zip");
    assert.equal(okWebSha.status, 0);
    assert.equal(okWebSha.stdout.trim(), sha256B64(webBytes));
    assert.notEqual(runEvidence("zip-sha256", expected, tag, commit, "other.zip").status, 0);

    const actual = join(dir, "actual.json");
    await writeFile(actual, await readFile(expected));
    assert.equal(runEvidence("same", expected, actual, tag, commit).status, 0);

    const tampered = JSON.parse(await readFile(expected, "utf8"));
    tampered.sha256["web.zip"] = "f".repeat(64);
    await writeFile(actual, JSON.stringify(tampered));
    assert.notEqual(runEvidence("same", expected, actual, tag, commit).status, 0);

    assert.notEqual(runEvidence("archives", expected, tag, commit, webZip, webZip).status, 0);
    assert.notEqual(runEvidence("archives", expected, tag, commit, apiZip, apiZip).status, 0);

    const badTagDir = join(dir, "bad-tag");
    const badTag = await makeCandidate(badTagDir, { releaseTxt: "app-v0.1.0-snapshot.99\n" });
    assert.notEqual(
      runEvidence(
        "candidate",
        join(badTagDir, "candidate"),
        tag,
        commit,
        join(badTagDir, "out.json"),
      ).status,
      0,
    );
    assert.notEqual(
      runEvidence("archives", expected, tag, commit, badTag.apiZip, webZip).status,
      0,
    );

    const badWebDir = join(dir, "bad-web-manifest");
    await makeCandidate(badWebDir, {
      webManifest: {
        filename: "web.zip",
        sha256: "0".repeat(64),
        commitSha: commit,
        api,
      },
    });
    assert.notEqual(
      runEvidence(
        "candidate",
        join(badWebDir, "candidate"),
        tag,
        commit,
        join(badWebDir, "out.json"),
      ).status,
      0,
    );

    const badApiDir = join(dir, "bad-api-manifest");
    await makeCandidate(badApiDir, {
      apiManifest: { ...api, commitSha: "b".repeat(40) },
    });
    assert.notEqual(
      runEvidence(
        "candidate",
        join(badApiDir, "candidate"),
        tag,
        commit,
        join(badApiDir, "out.json"),
      ).status,
      0,
    );
  });
});
