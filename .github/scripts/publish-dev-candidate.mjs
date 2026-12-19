import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const artifacts = {
  api: ["packages/server/dist/aws-api/api.zip", "packages/server/dist/aws-api/api-manifest.json"],
  web: ["dist/ci-web/web.zip", "dist/ci-web/web-manifest.json"],
};
const files = new Set(Object.values(artifacts).flat());
const dirs = new Set(
  [...files].flatMap((name) =>
    name
      .split("/")
      .slice(0, -1)
      .map((_, i, parts) => parts.slice(0, i + 1).join("/")),
  ),
);

async function verifyInventory(root) {
  const rootDetails = await lstat(root);
  if (!rootDetails.isDirectory()) throw new Error("The candidate root must be a real directory.");
  const found = new Set();
  async function walk(prefix) {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory() && dirs.has(name)) await walk(name);
      else if (entry.isFile() && files.has(name)) found.add(name);
      else throw new Error("The candidate contains an unexpected path or non-regular file.");
    }
  }
  await walk("");
  if (found.size !== files.size) throw new Error("The candidate must contain exactly four files.");
}

async function readManifest(path) {
  try {
    if ((await lstat(path)).size > 16_384) throw new Error();
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error("The candidate manifest is unreadable or invalid.");
  }
}

async function archiveHash(path) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  if (bytes === 0) throw new Error("A candidate archive is empty.");
  const digest = hash.digest();
  return { base64: digest.toString("base64"), hex: digest.toString("hex") };
}

// argv (not a shell), one conditional PutObject per verified archive, never multipart.
// Use the managed, versioned bucket; no preliminary list or bucket-admin call.
export function putCandidateObject(input, execute = execFileSync) {
  try {
    const output = execute(
      "aws",
      [
        "s3api",
        "put-object",
        "--bucket",
        input.bucket,
        "--expected-bucket-owner",
        input.bucketOwner,
        "--key",
        input.key,
        "--body",
        input.path,
        "--if-none-match",
        "*",
        "--checksum-algorithm",
        "SHA256",
        "--checksum-sha256",
        input.checksumSha256,
        "--output",
        "json",
        "--no-cli-pager",
        "--no-cli-auto-prompt",
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, AWS_MAX_ATTEMPTS: "1", AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true" },
      },
    );
    return JSON.parse(output);
  } catch {
    throw new Error("S3 did not return a usable PutObject response.");
  }
}

export async function publishDevCandidate(
  { candidateRoot, releaseTag, commitSha, bucket, bucketOwner },
  put = putCandidateObject,
) {
  if (typeof candidateRoot !== "string" || !candidateRoot)
    throw new Error("Missing candidate root.");
  if (
    typeof releaseTag !== "string" ||
    releaseTag.length > 100 ||
    releaseTag.trim() !== releaseTag ||
    !/^v[0-9]+\.[0-9]+\.[0-9]+(?:-snapshot\.[0-9]+)?$/.test(releaseTag)
  ) {
    throw new Error("Expected a literal release tag (vX.Y.Z or vX.Y.Z-snapshot.N).");
  }
  if (
    typeof commitSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(commitSha) ||
    commitSha.length !== 40
  ) {
    throw new Error("Expected the trusted full commit SHA.");
  }
  if (
    typeof bucket !== "string" ||
    bucket.trim() !== bucket ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    typeof bucketOwner !== "string" ||
    !/^[0-9]{12}$/.test(bucketOwner) ||
    bucketOwner.length !== 12
  ) {
    throw new Error("Expected the shared artifact bucket name and explicit AWS account ID.");
  }
  const root = resolve(candidateRoot);
  await verifyInventory(root);
  const [apiPath, apiManifestPath] = artifacts.api.map((file) => join(root, file));
  const [webPath, webManifestPath] = artifacts.web.map((file) => join(root, file));
  const [api, web, apiHash, webHash] = await Promise.all([
    readManifest(apiManifestPath),
    readManifest(webManifestPath),
    archiveHash(apiPath),
    archiveHash(webPath),
  ]);
  if (
    api?.commitSha !== commitSha ||
    api.filename !== "api.zip" ||
    api.packageTag !== `app-${releaseTag}` ||
    api.codeSha256 !== apiHash.base64
  ) {
    throw new Error("The API ZIP or manifest does not match the trusted candidate.");
  }
  if (
    web?.commitSha !== commitSha ||
    web.filename !== "web.zip" ||
    web.sha256 !== webHash.hex ||
    web.api?.filename !== api.filename ||
    web.api.packageTag !== api.packageTag ||
    web.api.codeSha256 !== api.codeSha256
  ) {
    throw new Error("The Web ZIP or manifest does not match the trusted API candidate.");
  }

  const receipt = { releaseTag, commitSha, bucket };
  for (const { name, path, checksumSha256 } of [
    { name: "api", path: apiPath, checksumSha256: apiHash.base64 },
    { name: "web", path: webPath, checksumSha256: webHash.base64 },
  ]) {
    const key = `yomawari/releases/${releaseTag}/${name}.zip`;
    try {
      const result = await put({ bucket, bucketOwner, path, key, checksumSha256 });
      const versionId = result?.VersionId;
      if (
        typeof versionId !== "string" ||
        !/^\S+$/.test(versionId) ||
        versionId.trim() !== versionId ||
        versionId.toLowerCase() === "null" ||
        result.ChecksumSHA256 !== checksumSha256
      ) {
        throw new Error("The response lacks a verified checksum or version ID.");
      }
      receipt[name] = { key, versionId, checksumSha256 };
    } catch {
      // Even a transport or response failure may occur after S3 committed the write.
      throw new Error(
        `No release receipt: ${name}.zip publication failed. An object may already exist; reconcile the exact keys before retrying. No overwrite or cleanup was attempted.`,
      );
    }
  }
  return receipt;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [candidateRoot, releaseTag, commitSha, bucket, bucketOwner, ...extra] =
      process.argv.slice(2);
    if (extra.length || !bucketOwner) {
      throw new Error(
        "Usage: node .github/scripts/publish-dev-candidate.mjs <candidate-root> <tag> <commit-sha> <artifact-bucket> <bucket-owner-account-id>",
      );
    }
    const receipt = await publishDevCandidate({
      candidateRoot,
      releaseTag,
      commitSha,
      bucket,
      bucketOwner,
    });
    process.stdout.write(`${JSON.stringify(receipt)}\n`);
  } catch (error) {
    // Known validation errors are safe; filesystem errors may contain paths.
    process.stderr.write(
      `${error instanceof Error && !("code" in error) ? error.message : "Cannot read the expected candidate files."}\n`,
    );
    process.exitCode = 1;
  }
}
