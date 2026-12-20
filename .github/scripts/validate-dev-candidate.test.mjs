import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtempDisposable, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  createPublishReceipt,
  validateDevCandidate,
  verifyPutProof,
} from "./validate-dev-candidate.mjs";

const tag = "v0.1.0-snapshot.42";
const sha = "a".repeat(40);
const bucket = "shared-artifacts";
const owner = "123456789012";
const apiPath = "packages/server/dist/aws-api/api.zip";
const webPath = "dist/ci-web/web.zip";
const apiManifest = "packages/server/dist/aws-api/api-manifest.json";
const webManifest = "dist/ci-web/web-manifest.json";
const apiBytes = Buffer.from("fixture api bytes");
const webBytes = Buffer.from("fixture web bytes");
const apiChecksum = createHash("sha256").update(apiBytes).digest("base64");
const webChecksum = createHash("sha256").update(webBytes).digest("base64");
const webHexChecksum = createHash("sha256").update(webBytes).digest("hex");

async function fixture(t) {
  const dir = await mkdtempDisposable(join(tmpdir(), "yomawari-candidate-"));
  t.after(() => dir.remove());
  async function write(file, contents) {
    const path = join(dir.path, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  const api = { filename: "api.zip", packageTag: `app-${tag}`, codeSha256: apiChecksum };
  const web = { commitSha: sha, filename: "web.zip", sha256: webHexChecksum, api };
  await Promise.all([
    write(apiPath, apiBytes),
    write(webPath, webBytes),
    write(apiManifest, JSON.stringify({ ...api, commitSha: sha })),
    write(webManifest, JSON.stringify(web)),
  ]);
  return {
    options: {
      candidateRoot: dir.path,
      releaseTag: tag,
      commitSha: sha,
      bucket,
      bucketOwner: owner,
    },
    write,
    web,
  };
}

test("validates exact paired artifact keys and SHA256 before either write", async (t) => {
  const { options } = await fixture(t);
  const plan = await validateDevCandidate(options);
  assert.deepEqual(plan, {
    releaseTag: tag,
    commitSha: sha,
    bucket,
    api: { key: `yomawari/releases/${tag}/api.zip`, checksumSha256: apiChecksum },
    web: { key: `yomawari/releases/${tag}/web.zip`, checksumSha256: webChecksum },
  });
});

test("rejects missing and unexpected artifact paths before any write", async (t) => {
  const { options, write } = await fixture(t);
  await write("extra.zip", "unexpected");
  await assert.rejects(validateDevCandidate(options), /unexpected path/);
  await rm(join(options.candidateRoot, "extra.zip"));
  await rm(join(options.candidateRoot, webManifest));
  await assert.rejects(validateDevCandidate(options), /exactly four/);
});

test("rejects both corrupted ZIPs and mismatched manifests before any write", async (t) => {
  const { options, write, web } = await fixture(t);
  await write(apiPath, "changed");
  await assert.rejects(validateDevCandidate(options), /API ZIP/);
  await write(apiPath, apiBytes);
  await write(webPath, "changed");
  await assert.rejects(validateDevCandidate(options), /Web ZIP/);
  await write(webPath, webBytes);
  await write(
    webManifest,
    JSON.stringify({ ...web, api: { ...web.api, codeSha256: webChecksum } }),
  );
  await assert.rejects(validateDevCandidate(options), /Web ZIP/);
  await write(webManifest, JSON.stringify({ ...web, commitSha: "b".repeat(40) }));
  await assert.rejects(validateDevCandidate(options), /Web ZIP/);
});

test("rejects unsafe destinations, a tag with a newline, and mismatched provenance", async (t) => {
  const { options } = await fixture(t);
  await assert.rejects(
    validateDevCandidate({ ...options, releaseTag: `${tag}\n` }),
    /literal release tag/,
  );
  await assert.rejects(validateDevCandidate({ ...options, releaseTag: "v0.1.0" }), /API ZIP/);
  await assert.rejects(validateDevCandidate({ ...options, commitSha: "b".repeat(40) }), /API ZIP/);
  await assert.rejects(validateDevCandidate({ ...options, bucket: "s3://foo" }), /bucket name/);
  await assert.rejects(validateDevCandidate({ ...options, bucketOwner: "123" }), /account ID/);
});

test("rejects missing or mismatched checksum proofs", async (t) => {
  const { options } = await fixture(t);
  const plan = await validateDevCandidate(options);
  for (const response of [
    null,
    {},
    { VersionId: "version-1" },
    { ChecksumSHA256: webChecksum },
    { ChecksumSHA256: `${apiChecksum}\n` },
  ]) {
    assert.throws(() => verifyPutProof(plan, "api", response), /matching SHA256 checksum/);
  }
  assert.throws(() => verifyPutProof(plan, "other", {}), /Unknown candidate/);
  assert.throws(
    () =>
      verifyPutProof({ ...plan, api: { ...plan.api, key: "other/api.zip" } }, "api", {
        ChecksumSHA256: apiChecksum,
      }),
    /matching SHA256 checksum/,
  );
});

test("accepts null or absent S3 version IDs but receipts depend only on verified checksums", async (t) => {
  const { options } = await fixture(t);
  const plan = await validateDevCandidate(options);
  for (const extra of [{}, { VersionId: "null" }, { VersionId: "old-version" }]) {
    const api = { ...extra, ChecksumSHA256: apiChecksum };
    const web = { ...extra, ChecksumSHA256: webChecksum };
    assert.throws(() => createPublishReceipt(plan, api, null), /matching SHA256 checksum/);
    assert.deepEqual(createPublishReceipt(plan, api, web), plan);
  }
});
