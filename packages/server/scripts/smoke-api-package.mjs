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
  assert.equal(
    process.env["YOMAWARI_SMOKE_BUNDLE_DIR"],
    undefined,
    "CI must inspect the actual candidate ZIP.",
  );
  assert.match(commitSha, /^[a-f0-9]{40}$/, "Expected the full CI commit SHA.");
  const checkout = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  assert.equal(checkout.status, 0, "Could not resolve the checked-out commit.");
  assert.equal(checkout.stdout.trim(), commitSha, "CI commit does not match the checkout.");
  codeSha256 = await archiveChecksum();
}
await using unpacked = await mkdtempDisposable(join(tmpdir(), "yomawari-api-package-"));
const unpackedPath = process.env["YOMAWARI_SMOKE_BUNDLE_DIR"] ?? unpacked.path;
if (unpackedPath === unpacked.path) {
  const extracted = spawnSync("python", ["-I", "-m", "zipfile", "-e", archive, unpacked.path], {
    stdio: "inherit",
  });
  assert.equal(extracted.status, 0, "Could not extract the API ZIP.");
}
const files = (await readdir(unpackedPath)).sort();
assert.ok(files.includes("feed.mjs"), "API bundle is missing the Feed collector export.");
const { feed } = await import(pathToFileURL(join(unpackedPath, "feed.mjs")).href);
assert.equal(typeof feed, "function");
const { staticData } = await import(pathToFileURL(join(unpackedPath, "static-data.mjs")).href);
assert.equal(typeof staticData, "function");
assert.deepEqual(files, [
  "feed.mjs",
  "index.mjs",
  "release.txt",
  "static-data.mjs",
  "universe.json",
]);
const release = (await readFile(join(unpackedPath, "release.txt"), "utf8")).trim();
const { handler, createApiLambdaHandler, createJumpGraphSource, fanout, websocketHandler } =
  await import(pathToFileURL(join(unpackedPath, "index.mjs")).href);
assert.equal(typeof handler, "function");
assert.equal(typeof fanout, "function", "API bundle is missing the fanout export.");
const originProof = "synthetic-origin-proof".padEnd(48, "x");

const phase = process.env["YOMAWARI_SMOKE_PHASE"] ?? "dev";
assert.ok(["dev", "prd"].includes(phase));
assert.equal(typeof websocketHandler, "function");
process.env["YOMAWARI_PHASE"] = phase;
process.env["AWS_REGION"] = "ap-northeast-1";
const context = {
  invokedFunctionArn: `arn:aws:lambda:ap-northeast-1:123456789012:function:eve-yomawari-${phase}-websocket:live`,
};
assert.equal((await websocketHandler({}, context)).statusCode, 403);
const table = `eve-yomawari-${phase}-table`;
const parameterName = `/eve/yomawari/${phase}/eve-sso-client-secret`;
const env = {
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_PHASE: phase,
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
let s3Reads = 0;
const invoke = createApiLambdaHandler(
  env,
  (region) => {
    starts += 1;
    assert.equal(region, env.AWS_REGION);
    return {
      ssm: {
        send({ input }) {
          lookups += 1;
          assert.deepEqual(input, { Name: parameterName, WithDecryption: true });
          if (lookups === 1)
            return Promise.reject(new Error("Synthetic transient lookup failure."));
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
          // The accepted terms of the session's character: none yet.
          if (input.Key.sk.S === "TERMS") {
            assert.deepEqual(input.Key.pk, { S: "TERMS#character:90000001" });
            return Promise.resolve({});
          }
          // No characters were added to the session.
          if (input.Key.sk.S === "LINKED") {
            assert.deepEqual(input.Key.pk, { S: `SESSION#${sessionId}` });
            return Promise.resolve({});
          }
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
      s3: {
        send() {
          s3Reads += 1;
          return Promise.reject(new Error("Synthetic S3 failure."));
        },
      },
      kms: { send: () => assert.fail("Metadata-only session reads must never call KMS.") },
    };
  },
  () => ({
    send({ input }) {
      assert.deepEqual(input, {
        Name: `/eve/yomawari/${phase}/http-origin-proof`,
        WithDecryption: true,
      });
      return Promise.resolve({
        Parameter: { Name: input.Name, Type: "SecureString", Value: originProof },
      });
    },
  }),
);

function event(path, cookies, proof = originProof) {
  return {
    version: "2.0",
    routeKey: "ANY /api/{proxy+}",
    rawPath: path,
    rawQueryString: "",
    headers: proof ? { "x-yomawari-origin-proof": proof } : {},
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
assert.equal((await invoke(event("/api/health", undefined, null))).statusCode, 403);
assert.equal((await invoke(event("/api/health", undefined, "z".repeat(48)))).statusCode, 403);
assert.equal(starts, 0);
process.env["YOMAWARI_PHASE"] = phase;
assert.equal((await handler(event("/api/health", undefined, null))).statusCode, 403);
process.env["YOMAWARI_PHASE"] = "invalid"; // Exercise the real export without constructing SDK clients.
assert.equal((await handler(health)).statusCode, 403);
await assert.rejects(invoke(health), /^Error: Unable to load the API Lambda EVE client secret\.$/);
for (const result of await Promise.all([invoke(health), invoke(health)])) {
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
assert.equal(JSON.parse(session.body).acceptedTermsVersion, null);
assert.equal(reads, 3);
assert.equal(lookups, 2);
assert.equal(s3Reads, 0, "The star map must not be read before it is needed.");
// Without S3, the star map comes from the package.
const graph = await createJumpGraphSource({
  read: () => Promise.reject(new Error("Synthetic S3 failure.")),
}).load();
assert.ok(graph.has(30000142));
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
