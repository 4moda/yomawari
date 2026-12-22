import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const actionPath = fileURLToPath(new URL("../actions/stage-web-origin/", import.meta.url));
const action = parse(await readFile(join(actionPath, "action.yml"), "utf8"));
const [prepare, stage] = action.runs.steps.map((step) => step.run);
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, [
  "--noprofile",
  "--norc",
  "-c",
  "command -v jq && command -v python",
]);
const shellPath = (path) => path.replaceAll(sep, "/");
const account = "123456789012";

const zipFixture = `
import sys
import warnings
from zipfile import ZipFile, ZipInfo
files = ["assets/main.js", "data/ships.json", "data/universe.json", "licenses.txt", "map", "index.html"]
bad = sys.argv[2]
if bad == "missing":
    files.remove("map")
if bad == "missing-assets":
    files.remove("assets/main.js")
if bad == "traversal":
    files.append("assets/../escape")
if bad == "duplicate":
    files.append("assets/main.js")
if bad == "collision":
    files.append("assets/MAIN.js")
warnings.filterwarnings("ignore", message="Duplicate name")
with ZipFile(sys.argv[1], "w") as z:
    for name in files:
        z.writestr(ZipInfo(name), f"fixture {name}")
    if bad == "symlink":
        link = ZipInfo("assets/link")
        link.create_system = 3
        link.external_attr = 0o120777 << 16
        z.writestr(link, "../outside")
`;

const mock = String.raw`
if [[ "$OSTYPE" == msys ]]; then jq() { command jq -b "$@"; }; fi
aws() {
  local operation="$2" key='' digest='' type=''
  printf '%s\t' "$@" >>"$RUNNER_TEMP/calls"
  printf '\n' >>"$RUNNER_TEMP/calls"
  [[ "$1" == s3api && "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
  while (($#)); do
    case "$1" in
      --key) key="$2"; shift ;;
      --checksum-sha256) digest="$2"; shift ;;
      --content-type) type="$2"; shift ;;
    esac
    shift
  done
  case "$operation" in
    head-object)
      case "$SCENARIO" in
        current|metadata|stale|race)
          local existing actual_type path
          path="$(cut -d/ -f3- <<<"$key")"
          existing="$(python -I -c 'import hashlib,base64,sys; sys.stdout.buffer.write(base64.b64encode(hashlib.sha256(open(sys.argv[1],"rb").read()).digest()))' "$WEB_DIR/files/$path")"
          actual_type="$(awk -F '\t' -v name="$path" '$1 == name {print $3}' "$WEB_DIR/manifest")"
          [[ "$SCENARIO" != metadata ]] || actual_type=application/octet-stream
          [[ "$SCENARIO" != stale && "$SCENARIO" != race ]] || existing=""
          jq -nc --arg digest "$existing" --arg type "$actual_type" \
            '{etag:"\"observed-version\"",digest:$digest,type:$type}'
          ;;
        new|missing|forbidden|ambiguous|wrong-checksum)
          local code=403
          [[ "$SCENARIO" != missing ]] || code=404
          printf 'An error occurred (%s) when calling the HeadObject operation: Not ready\n' "$code" >&2
          [[ "$SCENARIO" != ambiguous ]] || printf 'unrelated diagnostic\n' >&2
          return 254
          ;;
        malformed) printf '{"digest":[]}\n' ;;
        *) return 99 ;;
      esac
      ;;
    put-object)
      [[ -n "$key" && -n "$digest" && -n "$type" ]] || return 99
      case "$SCENARIO" in
        forbidden)
          printf 'An error occurred (AccessDenied) when calling the PutObject operation: Forbidden\n' >&2
          return 254
          ;;
        race)
          printf 'An error occurred (PreconditionFailed) when calling the PutObject operation: ETag changed\n' >&2
          return 254
          ;;
        wrong-checksum) printf 'incorrect-checksum\n' ;;
        *) printf '%s\n' "$digest" ;;
      esac
      ;;
    *) return 99 ;;
  esac
}
`;

async function run({ phase = "dev", scenario = "new", archive = "", wrongDigest = false } = {}) {
  const work = await mkdtemp(join(tmpdir(), "yomawari-web-origin-test-"));
  try {
    await mkdir(join(work, "runner"));
    const zip = join(work, "web.zip");
    const generated = spawnSync("python", ["-I", "-c", zipFixture, zip, archive], {
      encoding: "utf8",
    });
    assert.equal(generated.status, 0, generated.stderr);
    const digest = createHash("sha256")
      .update(await readFile(zip))
      .digest("base64");
    const launcher = join(work, "action.sh");
    const output = join(work, "outputs");
    const calls = join(work, "runner", "calls");
    await writeFile(calls, "");
    await writeFile(
      launcher,
      mock + prepare + '\nWEB_DIR="$(sed -n \'s/^directory=//p\' "$GITHUB_OUTPUT")"\n' + stage,
    );
    const result = spawnSync(
      bash,
      ["--noprofile", "--norc", "-eo", "pipefail", shellPath(launcher)],
      {
        encoding: "utf8",
        timeout: 15000,
        env: {
          ...process.env,
          GITHUB_ACTION_PATH: shellPath(actionPath),
          GITHUB_OUTPUT: shellPath(output),
          RUNNER_TEMP: shellPath(join(work, "runner")),
          WEB_ZIP: shellPath(zip),
          WEB_SHA256: wrongDigest ? Buffer.alloc(32).toString("base64") : digest,
          ACCOUNT: account,
          BUCKET: "fixture-web-bucket",
          PHASE: phase,
          SCENARIO: scenario,
        },
      },
    );
    return {
      ...result,
      calls: (await readFile(calls, "utf8"))
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t").slice(0, -1)),
    };
  } finally {
    const resolved = await realpath(work);
    assert.equal(dirname(resolved), await realpath(tmpdir()));
    await rm(resolved, { recursive: true, force: true });
  }
}

const value = (args, flag) => args[args.indexOf(flag) + 1];
const puts = (result) => result.calls.filter((args) => args[1] === "put-object");

test(
  "stage exact Web files without crossing Phase or rewriting identical objects",
  {
    skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash, jq, Python",
  },
  async (t) => {
    assert.equal(available.status, 0);
    assert.equal(action.runs.using, "composite");
    await t.test(
      "verified initial files are conditionally created before entry points",
      async () => {
        for (const [phase, scenario] of [
          ["dev", "new"],
          ["prd", "missing"],
        ]) {
          const result = await run({ phase, scenario });
          assert.equal(result.status, 0, result.stderr);
          const entries = puts(result);
          assert.deepEqual(
            entries.map((args) => value(args, "--key")),
            [
              "assets/main.js",
              "data/ships.json",
              "data/universe.json",
              "licenses.txt",
              "map",
              "index.html",
            ].map((name) => `yomawari/${phase}/${name}`),
          );
          assert.ok(entries.every((args) => value(args, "--if-none-match") === "*"));
          assert.ok(
            entries.every((args) => /^[A-Za-z0-9+/]{43}=$/.test(value(args, "--checksum-sha256"))),
          );
          for (const args of result.calls) {
            assert.equal(value(args, "--expected-bucket-owner"), account);
            assert.equal(value(args, "--bucket"), "fixture-web-bucket");
          }
          assert.equal(value(entries.at(-2), "--content-type"), "text/html; charset=utf-8");
        }
      },
    );

    await t.test("matching checksum and content type skip every write", async () => {
      const result = await run({ scenario: "current" });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.calls.length, 6);
      assert.ok(result.calls.every((args) => args[1] === "head-object"));
      assert.ok(result.calls.every((args) => value(args, "--checksum-mode") === "ENABLED"));
    });

    await t.test("changed bytes or MIME use only the observed ETag", async () => {
      for (const scenario of ["stale", "metadata"]) {
        const result = await run({ scenario });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(puts(result).length, 6);
        assert.ok(puts(result).every((args) => value(args, "--if-match") === '"observed-version"'));
      }
    });

    await t.test(
      "racing, ambiguous, and forbidden requests never fall back to an overwrite",
      async () => {
        for (const [scenario, expectedCalls] of [
          ["race", ["head-object", "put-object"]],
          ["forbidden", ["head-object", "put-object"]],
          ["wrong-checksum", ["head-object", "put-object"]],
          ["ambiguous", ["head-object"]],
          ["malformed", ["head-object"]],
        ]) {
          const result = await run({ scenario });
          assert.notEqual(result.status, 0, scenario);
          assert.deepEqual(
            result.calls.map((args) => args[1]),
            expectedCalls,
          );
          assert.ok(result.calls.every((args) => !value(args, "--key").endsWith("/index.html")));
          if (scenario === "forbidden")
            assert.equal(value(puts(result)[0], "--if-none-match"), "*");
        }
      },
    );

    await t.test("invalid Phase, digest or archive members result in no AWS calls", async () => {
      for (const options of [
        { phase: "../prd" },
        { wrongDigest: true },
        ...["missing", "missing-assets", "traversal", "duplicate", "collision", "symlink"].map(
          (archive) => ({ archive }),
        ),
      ]) {
        const result = await run(options);
        assert.notEqual(result.status, 0, JSON.stringify(options));
        assert.deepEqual(result.calls, []);
      }
    });

    await t.test(
      "retry after partial failure skips staged objects and finishes with entry points",
      async () => {
        const work = await mkdtemp(join(tmpdir(), "yomawari-web-origin-retry-"));
        try {
          const store = join(work, "store");
          const runner = join(work, "runner");
          await mkdir(store);
          await mkdir(runner);

          const makeZip = async (filename, suffix) => {
            const zip = join(work, filename);
            const gen = spawnSync(
              "python",
              [
                "-I",
                "-c",
                `
import sys
from zipfile import ZipFile, ZipInfo
files = ["assets/main.js", "data/ships.json", "data/universe.json", "licenses.txt", "map", "index.html"]
with ZipFile(sys.argv[1], "w") as z:
    for name in files:
        z.writestr(ZipInfo(name), f"fixture {name} {sys.argv[2]}")
`,
                zip,
                suffix,
              ],
              { encoding: "utf8" },
            );
            assert.equal(gen.status, 0, gen.stderr);
            const digest = createHash("sha256")
              .update(await readFile(zip))
              .digest("base64");
            return { zip, digest };
          };

          const statefulMock = String.raw`
if [[ "$OSTYPE" == msys ]]; then jq() { command jq -b "$@"; }; fi
aws() {
  local operation="$2" key='' digest='' type='' body=''
  printf '%s\t' "$@" >>"$RUNNER_TEMP/calls"
  printf '\n' >>"$RUNNER_TEMP/calls"
  [[ "$1" == s3api && "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
  while (($#)); do
    case "$1" in
      --key) key="$2"; shift ;;
      --checksum-sha256) digest="$2"; shift ;;
      --content-type) type="$2"; shift ;;
      --body) body="$2"; shift ;;
    esac
    shift
  done
  local meta="$STORE/$(printf '%s' "$key" | tr '/' '_').json"
  case "$operation" in
    head-object)
      if [[ -f "$meta" ]]; then
        cat "$meta"
      else
        printf 'An error occurred (404) when calling the HeadObject operation: Not Found\n' >&2
        return 254
      fi
      ;;
    put-object)
      if [[ -n "$FAIL_KEY" && "$key" == "$FAIL_KEY" ]]; then
        printf 'An error occurred (InternalError) when calling the PutObject operation: Transient\n' >&2
        return 254
      fi
      local etag="\"etag-$digest\""
      jq -nc --arg etag "$etag" --arg digest "$digest" --arg type "$type" \
        '{etag:$etag,digest:$digest,type:$type}' >"$meta"
      printf '%s\n' "$digest"
      ;;
    *) return 99 ;;
  esac
}
`;

          const execStage = async ({ zip, digest, phase = "dev", failKey = "" }) => {
            const calls = join(runner, "calls");
            const output = join(runner, "outputs");
            await writeFile(calls, "");
            await writeFile(output, "");
            const launcher = join(work, "action.sh");
            await writeFile(
              launcher,
              statefulMock +
                prepare +
                '\nWEB_DIR="$(sed -n \'s/^directory=//p\' "$GITHUB_OUTPUT")"\n' +
                stage,
            );
            const result = spawnSync(
              bash,
              ["--noprofile", "--norc", "-eo", "pipefail", shellPath(launcher)],
              {
                encoding: "utf8",
                timeout: 15000,
                env: {
                  ...process.env,
                  GITHUB_ACTION_PATH: shellPath(actionPath),
                  GITHUB_OUTPUT: shellPath(output),
                  RUNNER_TEMP: shellPath(runner),
                  STORE: shellPath(store),
                  WEB_ZIP: shellPath(zip),
                  WEB_SHA256: digest,
                  ACCOUNT: account,
                  BUCKET: "fixture-web-bucket",
                  PHASE: phase,
                  FAIL_KEY: failKey,
                },
              },
            );
            return {
              ...result,
              calls: (await readFile(calls, "utf8"))
                .split("\n")
                .filter(Boolean)
                .map((line) => line.split("\t").slice(0, -1)),
            };
          };

          const v1 = await makeZip("v1.zip", "v1");
          const v2 = await makeZip("v2.zip", "v2");

          // Initial v1 release succeeds in full.
          const init = await execStage(v1);
          assert.equal(init.status, 0, init.stderr);
          assert.equal(puts(init).length, 6);

          // v2 fails partway through on licenses.txt before either entry point is updated.
          const partial = await execStage({ ...v2, failKey: "yomawari/dev/licenses.txt" });
          assert.notEqual(partial.status, 0);
          const partialPuts = puts(partial).map((args) => value(args, "--key"));
          assert.deepEqual(partialPuts, [
            "yomawari/dev/assets/main.js",
            "yomawari/dev/data/ships.json",
            "yomawari/dev/data/universe.json",
            "yomawari/dev/licenses.txt",
          ]);
          assert.ok(
            partialPuts.every((key) => !key.endsWith("/map") && !key.endsWith("/index.html")),
          );

          // Re-running v2 skips the 3 already-staged objects and finishes with map then index.html.
          const retry = await execStage(v2);
          assert.equal(retry.status, 0, retry.stderr);
          assert.deepEqual(
            puts(retry).map((args) => value(args, "--key")),
            ["yomawari/dev/licenses.txt", "yomawari/dev/map", "yomawari/dev/index.html"],
          );
          assert.ok(puts(retry).every((args) => args.includes("--if-match")));

          // Rolling back to v1 reverts all 6 objects via conditional ETag writes, entry points last.
          const rollback = await execStage(v1);
          assert.equal(rollback.status, 0, rollback.stderr);
          assert.deepEqual(
            puts(rollback).map((args) => value(args, "--key")),
            [
              "yomawari/dev/assets/main.js",
              "yomawari/dev/data/ships.json",
              "yomawari/dev/data/universe.json",
              "yomawari/dev/licenses.txt",
              "yomawari/dev/map",
              "yomawari/dev/index.html",
            ],
          );
          assert.ok(puts(rollback).every((args) => args.includes("--if-match")));
        } finally {
          const resolved = await realpath(work);
          assert.equal(dirname(resolved), await realpath(tmpdir()));
          await rm(resolved, { recursive: true, force: true });
        }
      },
    );
  },
);
