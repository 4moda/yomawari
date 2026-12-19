import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempDisposable, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Only synthetic AWS clients and session data; fetch must never reach EVE or the Internet.
globalThis.fetch = () => Promise.reject(new Error("Fetch is disabled in the offline smoke test."));
const packageDir = new URL("../dist/aws-api/", import.meta.url);
const archive = fileURLToPath(new URL("api.zip", packageDir));
const commitSha = process.env["YOMAWARI_CI_API_COMMIT_SHA"];
let codeSha256;

async function archiveChecksum() {
  return createHash("sha256")
    .update(await readFile(archive))
    .digest("base64");
}

if (commitSha !== undefined) {
  assert.match(commitSha, /^[a-f0-9]{40}$/, "Expected the full CI commit SHA.");
  const checkout = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  assert.equal(checkout.status, 0, "Could not resolve the checked-out commit.");
  assert.equal(checkout.stdout.trim(), commitSha, "CI commit does not match the checkout.");
  codeSha256 = await archiveChecksum();
}
await using unpacked = await mkdtempDisposable(join(tmpdir(), "yomawari-api-package-"));
const extracted = spawnSync("python", ["-I", "-m", "zipfile", "-e", archive, unpacked.path], {
  stdio: "inherit",
});
assert.equal(extracted.status, 0, "Could not extract the API ZIP.");
assert.deepEqual((await readdir(unpacked.path)).sort(), [
  "index.mjs",
  "release.txt",
  "universe.json",
]);
const release = (await readFile(join(unpacked.path, "release.txt"), "utf8")).trim();
const { handler, createApiLambdaHandler, originAuthorizer, createOriginAuthorizer } = await import(
  pathToFileURL(join(unpacked.path, "index.mjs")).href
);
assert.equal(typeof handler, "function");
assert.equal(typeof originAuthorizer, "function");
const originProof = "synthetic-origin-proof".padEnd(48, "x");
const admit = createOriginAuthorizer(
  { YOMAWARI_PHASE: "dev", AWS_REGION: "ap-northeast-1" },
  () => ({
    send: async () => ({
      Parameter: {
        Name: "/eve/yomawari/dev/http-origin-proof",
        Type: "SecureString",
        Value: originProof,
      },
    }),
  }),
);
assert.deepEqual(await admit({ version: "2.0", type: "REQUEST", headers: {} }), {
  isAuthorized: false,
});
assert.deepEqual(
  await admit({
    version: "2.0",
    type: "REQUEST",
    headers: { "x-yomawari-origin-proof": "z".repeat(48) },
  }),
  { isAuthorized: false },
);
assert.deepEqual(
  await admit({
    version: "2.0",
    type: "REQUEST",
    headers: { "x-yomawari-origin-proof": originProof },
  }),
  { isAuthorized: true },
);

const table = "eve-yomawari-dev-table";
const parameterName = "/eve/yomawari/dev/eve-sso-client-secret";
const env = {
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_PHASE: "dev",
  YOMAWARI_WEB_ORIGIN: "https://app.example.test",
  YOMAWARI_DYNAMODB_TABLE_NAME: table,
  YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN:
    "arn:aws:kms:ap-northeast-1:123456789012:key/11111111-1111-1111-1111-111111111111",
  EVE_SSO_CLIENT_ID: "synthetic-client",
  EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: parameterName,
};
const sessionCookie = "synthetic-session-cookie";
const sessionId = createHash("sha256").update(sessionCookie).digest("hex");
const expiresAt = new Date(Date.now() + 300_000);
let starts = 0;
let lookups = 0;
let reads = 0;
const invoke = createApiLambdaHandler(env, (region) => {
  starts += 1;
  assert.equal(region, env.AWS_REGION);
  return {
    ssm: {
      send({ input }) {
        lookups += 1;
        assert.deepEqual(input, { Name: parameterName, WithDecryption: true });
        if (lookups === 1) return Promise.reject(new Error("Synthetic transient lookup failure."));
        return Promise.resolve({
          Parameter: { Name: parameterName, Type: "SecureString", Value: "synthetic-secret" },
        });
      },
    },
    dynamo: {
      send({ input }) {
        reads += 1;
        assert.equal(input.TableName, table);
        assert.equal(input.ConsistentRead, true);
        assert.deepEqual(input.Key, { pk: { S: `SESSION#${sessionId}` }, sk: { S: "SESSION" } });
        return Promise.resolve({
          Item: {
            ...input.Key,
            shape: { N: "1" },
            version: { N: "1" },
            ttl: { N: String(Math.ceil(expiresAt.getTime() / 1000)) },
            body: {
              S: JSON.stringify({
                characterId: 90000001,
                characterName: "Synthetic Pilot",
                refreshToken: "ciphertext",
                scopes: [],
                createdAt: new Date(0).toISOString(),
                expiresAt: expiresAt.toISOString(),
              }),
            },
          },
        });
      },
    },
    kms: { send: () => assert.fail("Metadata-only session reads must never call KMS.") },
  };
});

function event(path, cookies) {
  return {
    version: "2.0",
    routeKey: "ANY /api/{proxy+}",
    rawPath: path,
    rawQueryString: "",
    headers: {},
    isBase64Encoded: false,
    ...(cookies === undefined ? {} : { cookies }),
    requestContext: {
      domainName: "gateway.example.test",
      http: { method: "GET", path },
    },
  };
}

assert.equal(starts, 0);
const health = event("/api/health");
// Emulate Gateway admission before the real packaged Hono entry. AWS routing itself
// still needs live validation before enabling the native endpoint.
async function throughOrigin(proof) {
  const decision = await admit({
    version: "2.0",
    type: "REQUEST",
    headers: { "x-yomawari-origin-proof": proof },
  });
  return decision.isAuthorized ? invoke(health) : { statusCode: 403 };
}
assert.equal((await throughOrigin(undefined)).statusCode, 403);
assert.equal((await throughOrigin("z".repeat(48))).statusCode, 403);
assert.equal(starts, 0);
process.env["YOMAWARI_PHASE"] = "invalid"; // Exercise the real export without constructing SDK clients.
await assert.rejects(handler(health), { message: "YOMAWARI_PHASE must be dev or prd." });
await assert.rejects(invoke(health), /^Error: Unable to load the API Lambda EVE client secret\.$/);
for (const result of await Promise.all([throughOrigin(originProof), invoke(health)])) {
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { status: "ok", version: release });
}
assert.equal(starts, 2);
assert.equal(lookups, 2);
const session = await invoke(
  event("/api/v1/sessions/current", [`__Host-yomawari_session=${sessionCookie}`]),
);
assert.equal(session.statusCode, 200);
assert.equal(JSON.parse(session.body).session?.characterName, "Synthetic Pilot");
assert.equal(reads, 1);
assert.equal(lookups, 2);
if (codeSha256 !== undefined) {
  assert.equal(await archiveChecksum(), codeSha256, "API ZIP changed during smoke.");
  // Base64 SHA-256 of the ZIP bytes, as expected by CloudFormation CodeSha256.
  const manifest = { commitSha, filename: "api.zip", packageTag: release, codeSha256 };
  await writeFile(
    new URL("api-manifest.json", packageDir),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}
console.log(`Packaged API Lambda loaded offline: ${release}`);
