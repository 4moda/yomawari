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
files = ["ads.txt", "assets/intel-deck.svg", "assets/main.js", "data/ships.json", "data/universe.json", "licenses.txt", "map", "index.html"]
bad = sys.argv[2]
if bad == "missing":
    files.remove("map")
if bad == "missing-assets":
    files = [name for name in files if not name.startswith("assets/")]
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

async function runPrepare({ phase = "dev", archive = "", wrongDigest = false } = {}) {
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
    const launcher = join(work, "prepare.sh");
    const outputPath = join(work, "outputs");
    await writeFile(outputPath, "");
    await writeFile(launcher, prepare);
    const result = spawnSync(
      bash,
      ["--noprofile", "--norc", "-eo", "pipefail", shellPath(launcher)],
      {
        encoding: "utf8",
        timeout: 15000,
        env: {
          ...process.env,
          GITHUB_ACTION_PATH: shellPath(actionPath),
          GITHUB_OUTPUT: shellPath(outputPath),
          RUNNER_TEMP: shellPath(join(work, "runner")),
          WEB_ZIP: shellPath(zip),
          WEB_SHA256: wrongDigest ? Buffer.alloc(32).toString("base64") : digest,
          ACCOUNT: account,
          BUCKET: "fixture-web-bucket",
          PHASE: phase,
        },
      },
    );
    const output = await readFile(outputPath, "utf8");
    const match = /^directory=(.+)\n$/m.exec(output);
    const manifest =
      result.status === 0 && match ? await readFile(join(match[1], "manifest"), "utf8") : "";
    return {
      ...result,
      output,
      manifest,
    };
  } finally {
    const resolved = await realpath(work);
    assert.equal(dirname(resolved), await realpath(tmpdir()));
    await rm(resolved, { recursive: true, force: true });
  }
}

test(
  "stage-web-origin validates and safely extracts Web archives",
  {
    skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash, jq, Python",
  },
  async (t) => {
    assert.equal(available.status, 0);

    await t.test("valid archive extracts and outputs directory", async () => {
      const result = await runPrepare({ phase: "dev" });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.output, /^directory=.+\n$/m);
      const entries = result.manifest
        .trimEnd()
        .split("\n")
        .map((line) => line.split("\t"));
      assert.equal(entries.length, 8);
      const trailing = entries.slice(-2).map(([name, , contentType]) => [name, contentType]);
      assert.deepEqual(trailing, [
        ["map", "text/html; charset=utf-8"],
        ["index.html", "text/html; charset=utf-8"],
      ]);
      assert.equal(entries.find(([name]) => name === "assets/main.js")?.[2], "text/javascript");
      assert.deepEqual(Object.fromEntries(entries.map(([name, , , cache]) => [name, cache])), {
        "ads.txt": "no-cache",
        "assets/intel-deck.svg": "no-cache",
        "assets/main.js": "max-age=31536000, immutable",
        "data/ships.json": "max-age=300",
        "data/universe.json": "max-age=300",
        "licenses.txt": "no-cache",
        map: "no-cache",
        "index.html": "no-cache",
      });
    });

    await t.test("rejects invalid phase, wrong digest, and unsafe archive members", async () => {
      for (const options of [
        { phase: "../prd" },
        { wrongDigest: true },
        ...["missing", "missing-assets", "traversal", "duplicate", "collision", "symlink"].map(
          (archive) => ({ archive }),
        ),
      ]) {
        const result = await runPrepare(options);
        assert.notEqual(result.status, 0, JSON.stringify(options));
        assert.equal(result.output, "");
      }
    });
  },
);

// Stands in for the AWS CLI: only map and data/ships.json are in the bucket, both with other content.
const fakeAws = `#!/usr/bin/env bash
key=""; for ((i = 1; i <= $#; i++)); do [[ "\${!i}" != --key ]] || { j=$((i + 1)); key="\${!j}"; }; done
if [[ "$2" == put-object ]]; then
  printf '%s\\n' "$key" >>"$PUTS"; printf 'digest\\n'
elif [[ "$key" == */map || "$key" == */data/ships.json ]]; then
  printf '{"etag":"e","digest":"old","type":"t","cache":"c"}'
else
  echo "An error occurred (403) when calling the HeadObject operation: Forbidden" >&2; exit 254
fi
`;

const noJq = spawnSync(bash, ["-c", "jq --version"]).status !== 0 && "needs jq";
test(
  "stage-web-origin writes a data file only when the bucket has none",
  { skip: noJq },
  async () => {
    const work = await mkdtemp(join(tmpdir(), "yomawari-web-stage-test-"));
    try {
      await writeFile(join(work, "aws"), fakeAws, { mode: 0o755 });
      await writeFile(join(work, "stage.sh"), `PATH="$FAKE_BIN:$PATH"\n${stage}`);
      await writeFile(
        join(work, "manifest"),
        ["data/ships.json", "data/universe.json", "map"]
          .map((name) => `${name}\tdigest\ttype\tcache\n`)
          .join(""),
      );
      const result = spawnSync(
        bash,
        [
          "--noprofile",
          "--norc",
          "-eo",
          "pipefail",
          "-c",
          'FAKE_BIN="$(cd "$WEB_DIR" && pwd)" . "$WEB_DIR/stage.sh"',
        ],
        {
          encoding: "utf8",
          timeout: 15000,
          env: {
            ...process.env,
            GITHUB_ACTION_PATH: shellPath(actionPath),
            WEB_DIR: shellPath(work),
            PUTS: shellPath(join(work, "puts")),
            ACCOUNT: account,
            BUCKET: "fixture-web-bucket",
            PHASE: "dev",
          },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        await readFile(join(work, "puts"), "utf8"),
        "yomawari/dev/data/universe.json\nyomawari/dev/map\n",
      );
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  },
);
