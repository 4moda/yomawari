import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtempDisposable, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { publishDevCandidate, putCandidateObject } from "./publish-dev-candidate.mjs";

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

test("validates both ZIPs before issuing two exact conditional writes", async (t) => {
  const { options } = await fixture(t);
  const calls = [];
  const receipt = await publishDevCandidate(options, (input) => {
    calls.push(input);
    return { VersionId: `version-${calls.length}`, ChecksumSHA256: input.checksumSha256 };
  });
  assert.deepEqual(calls, [
    {
      bucket,
      bucketOwner: owner,
      path: join(options.candidateRoot, apiPath),
      key: `yomawari/releases/${tag}/api.zip`,
      checksumSha256: apiChecksum,
    },
    {
      bucket,
      bucketOwner: owner,
      path: join(options.candidateRoot, webPath),
      key: `yomawari/releases/${tag}/web.zip`,
      checksumSha256: webChecksum,
    },
  ]);
  assert.deepEqual(receipt, {
    releaseTag: tag,
    commitSha: sha,
    bucket,
    api: { key: calls[0].key, versionId: "version-1", checksumSha256: apiChecksum },
    web: { key: calls[1].key, versionId: "version-2", checksumSha256: webChecksum },
  });
});

test("rejects missing and unexpected artifact paths before any write", async (t) => {
  const { options, write } = await fixture(t);
  const forbidden = () => assert.fail("must not write");
  await write("extra.zip", "unexpected");
  await assert.rejects(publishDevCandidate(options, forbidden), /unexpected path/);
  await rm(join(options.candidateRoot, "extra.zip"));
  await rm(join(options.candidateRoot, webManifest));
  await assert.rejects(publishDevCandidate(options, forbidden), /exactly four/);
});

test("rejects both corrupted ZIPs and mismatched manifests before any write", async (t) => {
  const { options, write, web } = await fixture(t);
  const forbidden = () => assert.fail("must not write");
  await write(apiPath, "changed");
  await assert.rejects(publishDevCandidate(options, forbidden), /API ZIP/);
  await write(apiPath, apiBytes);
  await write(webPath, "changed");
  await assert.rejects(publishDevCandidate(options, forbidden), /Web ZIP/);
  await write(webPath, webBytes);
  await write(
    webManifest,
    JSON.stringify({ ...web, api: { ...web.api, codeSha256: webChecksum } }),
  );
  await assert.rejects(publishDevCandidate(options, forbidden), /Web ZIP/);
  await write(webManifest, JSON.stringify({ ...web, commitSha: "b".repeat(40) }));
  await assert.rejects(publishDevCandidate(options, forbidden), /Web ZIP/);
});

test("rejects unsafe destinations, a tag with a newline, and mismatched provenance", async (t) => {
  const { options } = await fixture(t);
  const forbidden = () => assert.fail("must not write");
  await assert.rejects(
    publishDevCandidate({ ...options, releaseTag: `${tag}\n` }, forbidden),
    /literal release tag/,
  );
  await assert.rejects(
    publishDevCandidate({ ...options, releaseTag: "v0.1.0" }, forbidden),
    /API ZIP/,
  );
  await assert.rejects(
    publishDevCandidate({ ...options, commitSha: "b".repeat(40) }, forbidden),
    /API ZIP/,
  );
  await assert.rejects(
    publishDevCandidate({ ...options, bucket: "s3://foo" }, forbidden),
    /bucket name/,
  );
  await assert.rejects(
    publishDevCandidate({ ...options, bucketOwner: "123" }, forbidden),
    /account ID/,
  );
});

test("first write collision or invalid proof stops publication", async (t) => {
  const { options } = await fixture(t);
  let calls = 0;
  await assert.rejects(
    publishDevCandidate(options, () => {
      calls++;
      throw new Error("PreconditionFailed: secret transport details");
    }),
    /No release receipt: api.zip publication failed.*reconcile/,
  );
  assert.equal(calls, 1);
  for (const response of [
    { VersionId: "null", ChecksumSHA256: apiChecksum },
    { VersionId: "version-1", ChecksumSHA256: webChecksum },
    { ChecksumSHA256: apiChecksum },
    { VersionId: "version-1\n", ChecksumSHA256: apiChecksum },
  ]) {
    calls = 0;
    await assert.rejects(
      publishDevCandidate(options, () => {
        calls++;
        return response;
      }),
      /No release receipt: api.zip/,
    );
    assert.equal(calls, 1);
  }
});

test("second write failure never returns a partial or retried release receipt", async (t) => {
  const { options } = await fixture(t);
  let calls = 0;
  await assert.rejects(
    publishDevCandidate(options, (input) => {
      if (++calls === 1)
        return { VersionId: "first-version", ChecksumSHA256: input.checksumSha256 };
      throw new Error("network failure");
    }),
    /No release receipt: web.zip publication failed.*No overwrite or cleanup/,
  );
  assert.equal(calls, 2);
});

test("AWS CLI adapter uses a single argv-only PutObject with expected owner and conditions", () => {
  const key = `yomawari/releases/${tag}/api.zip`;
  const path = "a directory with spaces/api.zip";
  const input = { bucket, bucketOwner: owner, key, path, checksumSha256: apiChecksum };
  let calls = 0;
  const result = putCandidateObject(input, (command, args, opts) => {
    calls++;
    assert.equal(command, "aws");
    assert.deepEqual(args, [
      "s3api",
      "put-object",
      "--bucket",
      bucket,
      "--expected-bucket-owner",
      owner,
      "--key",
      key,
      "--body",
      path,
      "--if-none-match",
      "*",
      "--checksum-algorithm",
      "SHA256",
      "--checksum-sha256",
      apiChecksum,
      "--output",
      "json",
      "--no-cli-pager",
      "--no-cli-auto-prompt",
    ]);
    assert.equal(opts.env.AWS_MAX_ATTEMPTS, "1");
    assert.equal(opts.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS, "true");
    assert.equal(opts.shell, undefined);
    return JSON.stringify({ VersionId: "a version", ChecksumSHA256: apiChecksum });
  });
  assert.equal(calls, 1);
  assert.equal(result.ChecksumSHA256, apiChecksum);
});

test("CLI rejects invalid input without printing a publish receipt", () => {
  const entry = fileURLToPath(new URL("./publish-dev-candidate.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [entry], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Usage: node/);
});
