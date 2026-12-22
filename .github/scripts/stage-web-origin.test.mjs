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
const [prepare] = action.runs.steps.map((step) => step.run);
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
    const output = join(work, "outputs");
    await writeFile(output, "");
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
          GITHUB_OUTPUT: shellPath(output),
          RUNNER_TEMP: shellPath(join(work, "runner")),
          WEB_ZIP: shellPath(zip),
          WEB_SHA256: wrongDigest ? Buffer.alloc(32).toString("base64") : digest,
          ACCOUNT: account,
          BUCKET: "fixture-web-bucket",
          PHASE: phase,
        },
      },
    );
    return {
      ...result,
      output: await readFile(output, "utf8"),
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
