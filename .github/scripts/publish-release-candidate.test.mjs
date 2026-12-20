import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(
  await readFile(new URL("../workflows/release-candidate.yml", import.meta.url), "utf8"),
);
const publish = workflow.jobs.publish;
const step = publish.steps.find(({ id }) => id === "receipt");
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(
  bash,
  ["--noprofile", "--norc", "-c", "command -v jq && command -v openssl"],
  {
    encoding: "utf8",
    timeout: 10_000,
  },
);

const tag = "v0.1.0-snapshot.42";
const commit = "a".repeat(40);
const bucket = "test-artifact-bucket";
const account = "123456789012";
const archives = [
  "./dev-release-candidate/packages/server/dist/aws-api/api.zip",
  "./dev-release-candidate/dist/ci-web/web.zip",
];
const contents = [Buffer.from([0, 255, 1, 42]), Buffer.from("web ZIP fixture\n")];
const digests = contents.map((bytes) => createHash("sha256").update(bytes).digest());
const base64 = digests.map((digest) => digest.toString("base64"));
const mock = [
  "puts=0",
  "aws() {",
  '  [[ "$1 $2" == "s3api put-object" ]] || return 97',
  '  printf "%s\\0" "$@" >>calls',
  '  printf "\\n" >>calls',
  '  printf "put\\n" >>events',
  '  [[ ! -s "$GITHUB_OUTPUT" && ! -s "$GITHUB_STEP_SUMMARY" ]] || return 98',
  "  ((puts+=1))",
  '  [[ "$puts" != "$FAIL_PUT" ]]',
  "}",
  "openssl() {",
  '  if [[ "$1" == dgst ]]; then printf "hash:%s\\n" "$4" >>events; fi',
  '  command openssl "$@"',
  "}",
].join("\n");

async function run({ failPut = 0, emptyWeb = false } = {}) {
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, "publish-candidate-"));
  try {
    for (const [i, relative] of archives.entries()) {
      const path = join(directory, relative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, emptyWeb && i === 1 ? "" : contents[i]);
    }
    for (const name of ["calls", "events", "outputs", "summary"])
      await writeFile(join(directory, name), "");
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", "-s"], {
      cwd: directory,
      input: mock + "\n" + step.run,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        RUNNER_TEMP: ".",
        GITHUB_OUTPUT: "outputs",
        GITHUB_STEP_SUMMARY: "summary",
        RELEASE_TAG: tag,
        CANDIDATE_SHA: commit,
        EXPECTED_AWS_ACCOUNT_ID: account,
        BUCKET_OUTPUTS: JSON.stringify({ ArtifactsBucketName: bucket }),
        FAIL_PUT: String(failPut),
      },
    });
    const file = (name) => readFile(join(directory, name), "utf8");
    return {
      ...result,
      calls: (await file("calls"))
        .trimEnd()
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").slice(0, -1)),
      events: (await file("events")).trimEnd().split("\n"),
      outputs: await file("outputs"),
      summary: await file("summary"),
    };
  } finally {
    const target = await realpath(directory);
    assert.equal(dirname(target), parent);
    await rm(target, { recursive: true });
  }
}

test(
  "dev snapshot artifact publication",
  {
    skip:
      process.platform === "win32" && available.status !== 0 && "requires Git Bash, jq and OpenSSL",
  },
  async (t) => {
    assert.equal(available.status, 0, "Bash, jq and OpenSSL are required on the CI runner");
    assert.equal(publish.outputs.receipt, "${{ steps.receipt.outputs.receipt }}");
    assert.ok(step);
    const hashes = archives.map((path) => "hash:" + path);
    const calls = ["api.zip", "web.zip"].map((name, i) => [
      "s3api",
      "put-object",
      "--bucket",
      bucket,
      "--expected-bucket-owner",
      account,
      "--key",
      "yomawari/releases/" + tag + "/" + name,
      "--body",
      archives[i],
      "--if-none-match",
      "*",
      "--checksum-algorithm",
      "SHA256",
      "--checksum-sha256",
      base64[i],
      "--no-cli-pager",
      "--no-cli-auto-prompt",
    ]);
    await t.test(
      "hash each file once before both conditional PUTs and directly emit the exact receipt",
      async () => {
        const result = await run();
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(result.calls, calls);
        assert.deepEqual(result.events, [...hashes, "put", "put"]);
        assert.equal(
          result.outputs,
          "receipt=" +
            JSON.stringify({
              artifactTag: tag,
              commitSha: commit,
              sha256: {
                "api.zip": digests[0].toString("hex"),
                "web.zip": digests[1].toString("hex"),
              },
            }) +
            "\n",
        );
        assert.equal(
          result.summary,
          [
            `Published the dev artifact pair for \`${tag}\` at \`${commit}\`.`,
            "",
            "Publish-time SHA256 (base64) of the uploaded ZIPs:",
            `- API ZIP: \`${base64[0]}\``,
            `- Web ZIP: \`${base64[1]}\``,
            "",
            "This receipt records publication, not deployment.",
            "",
          ].join("\n"),
        );
      },
    );
    for (const [i, name] of ["api", "web"].entries()) {
      await t.test("do not emit output or summary after " + name + " PUT failure", async () => {
        const result = await run({ failPut: i + 1 });
        assert.equal(result.status, 1, result.stderr);
        assert.deepEqual(result.calls, calls.slice(0, i + 1));
        assert.deepEqual(result.events, [...hashes, ...Array(i + 1).fill("put")]);
        assert.match(
          result.stderr,
          new RegExp("^No release receipt: " + name + " ZIP write failed\\."),
        );
        assert.equal(result.outputs, "");
        assert.equal(result.summary, "");
      });
    }

    await t.test("do not upload either file if the second file is empty", async () => {
      const result = await run({ emptyWeb: true });
      assert.equal(result.status, 1, result.stderr);
      assert.deepEqual(result.calls, []);
      assert.deepEqual(result.events, hashes.slice(0, 1));
      assert.match(result.stderr, /^Both candidate ZIPs must be nonempty regular files\./);
      assert.equal(result.outputs, "");
      assert.equal(result.summary, "");
    });
  },
);
