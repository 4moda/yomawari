import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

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

export async function readCandidateJson(path) {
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

export async function validateDevCandidate({
  candidateRoot,
  releaseTag,
  commitSha,
  bucket,
  bucketOwner,
}) {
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
    readCandidateJson(apiManifestPath),
    readCandidateJson(webManifestPath),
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

  return {
    releaseTag,
    commitSha,
    bucket,
    api: { key: `yomawari/releases/${releaseTag}/api.zip`, checksumSha256: apiHash.base64 },
    web: { key: `yomawari/releases/${releaseTag}/web.zip`, checksumSha256: webHash.base64 },
  };
}

export function verifyPutProof(plan, name, response) {
  if (name !== "api" && name !== "web") throw new Error("Unknown candidate archive.");
  const expected = plan?.[name];
  const versionId = response?.VersionId;
  if (
    expected?.key !== `yomawari/releases/${plan?.releaseTag}/${name}.zip` ||
    !/^[A-Za-z0-9+/]{43}=$/.test(expected?.checksumSha256 ?? "") ||
    typeof versionId !== "string" ||
    !/^\S+$/.test(versionId) ||
    versionId.trim() !== versionId ||
    versionId.toLowerCase() === "null" ||
    response.ChecksumSHA256 !== expected.checksumSha256
  ) {
    throw new Error("The PutObject response lacks a matching checksum or version ID.");
  }
  return { key: expected.key, versionId, checksumSha256: expected.checksumSha256 };
}

export function createPublishReceipt(plan, apiResponse, webResponse) {
  return {
    releaseTag: plan.releaseTag,
    commitSha: plan.commitSha,
    bucket: plan.bucket,
    api: verifyPutProof(plan, "api", apiResponse),
    web: verifyPutProof(plan, "web", webResponse),
  };
}
