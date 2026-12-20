import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(
  await readFile(new URL("../workflows/tag-main-snapshot.yml", import.meta.url), "utf8"),
);
// Exercise the actual privileged inline script, without network or credentials.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = new AsyncFunction(
  "github",
  "context",
  "core",
  workflow.jobs.tag.steps[0].with.script,
);
const sha = "a".repeat(40);
const repository = { id: 1485596854, full_name: "4moda/yomawari", owner: { id: 24502478 } };
const names = ["CI", "Windows installer CI"];
const paths = [".github/workflows/ci.yml", ".github/workflows/windows-installer.yml"];
const requiredJobs = [
  ["static", "unit-tests", "build", "api-tests", "e2e", "cfn-lint"],
  ["windows-installer"],
];

function fixture(triggerIndex = 0) {
  const runs = names.map((name, index) => ({
    id: 100 + index,
    name,
    path: paths[index],
    workflow_id: 200 + index,
    run_attempt: 1,
    run_number: 42 + index,
    event: "push",
    status: "completed",
    conclusion: "success",
    head_branch: "main",
    head_sha: sha,
    repository: structuredClone(repository),
    head_repository: structuredClone(repository),
  }));
  const state = {
    runs: runs.map((run) => [run]),
    jobs: requiredJobs.map((jobs) =>
      jobs.map((name) => ({ name, head_sha: sha, status: "completed", conclusion: "success" })),
    ),
    version: "0.1.0",
    protected: true,
    comparison: "ahead",
    existing: null,
    createError: null,
    creates: [],
    reads: [],
    workflows: names.map((name, index) => ({
      id: 200 + index,
      name,
      path: paths[index],
      state: "active",
    })),
    context: {
      eventName: "workflow_run",
      ref: "refs/heads/main",
      payload: {
        action: "completed",
        repository: structuredClone(repository),
        workflow_run: structuredClone(runs[triggerIndex]),
      },
    },
  };
  const github = {
    rest: {
      actions: {
        getWorkflow: async (args) => ({
          data: state.workflows[args.workflow_id === "ci.yml" ? 0 : 1],
        }),
        listWorkflowRuns: async (args) => {
          assert.equal(args.head_sha, sha);
          assert.equal(args.branch, "main");
          assert.equal(args.event, "push");
          assert.equal(args.status, undefined);
          return state.runs[args.workflow_id - 200];
        },
        listJobsForWorkflowRun: async (args) => {
          assert.equal(args.filter, "latest");
          return state.jobs[args.run_id - 100];
        },
      },
      repos: {
        getBranch: async () => ({
          data: { protected: state.protected, commit: { sha: "b".repeat(40) } },
        }),
        compareCommits: async (args) => {
          assert.equal(args.base, sha);
          assert.equal(args.head, "b".repeat(40));
          return { data: { status: state.comparison } };
        },
        getContent: async (args) => {
          state.reads.push(args);
          return {
            data: {
              type: "file",
              size: 100,
              encoding: "base64",
              content: Buffer.from(JSON.stringify({ version: state.version })).toString("base64"),
            },
          };
        },
      },
      git: {
        createRef: async (args) => {
          state.creates.push(args);
          if (state.createError) throw state.createError;
        },
        getRef: async () => ({ data: { object: state.existing } }),
      },
    },
    paginate: (method, args) => method(args),
  };
  const summary = { addHeading: () => summary, addRaw: () => summary, write: async () => {} };
  state.run = () => execute(github, state.context, { info: () => {}, summary });
  return state;
}

test("write job uses trusted inline code only and cannot deploy or run manually", () => {
  assert.deepEqual(workflow.on, {
    workflow_run: { workflows: names, types: ["completed"], branches: ["main"] },
  });
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(workflow.jobs.tag.permissions, { actions: "read", contents: "write" });
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  assert.equal(workflow.jobs.tag.steps.length, 1);
  assert.match(workflow.jobs.tag.steps[0].uses, /^actions\/github-script@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow.jobs.tag.steps[0].with.script, /\$\{\{/);
});

for (const trigger of [0, 1]) {
  test(`either completion tags the exact tested main SHA with CI run number (${trigger})`, async () => {
    const f = fixture(trigger);
    await f.run();
    assert.deepEqual(f.creates, [
      { owner: "4moda", repo: "yomawari", ref: "refs/tags/v0.1.0-snapshot.42", sha },
    ]);
    assert.equal(f.reads[0].ref, sha);
    assert.equal(f.reads[0].path, "package.json");
  });
}

for (const mutate of [
  (f) => {
    f.context.ref = "refs/heads/feature";
  },
  (f) => {
    f.context.eventName = "workflow_dispatch";
  },
  (f) => {
    f.context.payload.workflow_run.event = "pull_request";
  },
  (f) => {
    f.context.payload.workflow_run.head_branch = "feature";
  },
  (f) => {
    f.context.payload.repository.id = 1;
  },
  (f) => {
    f.context.payload.workflow_run.head_repository.id = 1;
  },
  (f) => {
    f.context.payload.repository.owner.id = 1;
  },
  (f) => {
    f.context.payload.workflow_run.head_sha = "main";
  },
  (f) => {
    f.context.payload.workflow_run.conclusion = "failure";
  },
  (f) => {
    f.workflows[0].path = ".github/workflows/other.yml";
  },
  (f) => {
    f.workflows[0].name = "Other";
  },
  (f) => {
    f.runs[0][0].head_sha = "b".repeat(40);
  },
  (f) => {
    f.runs[0][0].workflow_id = 999;
  },
  (f) => {
    f.runs[1][0].head_repository.id = 1;
  },
  (f) => {
    f.jobs[0][0].conclusion = "skipped";
  },
  (f) => {
    f.jobs[1] = [];
  },
  (f) => {
    f.protected = false;
  },
  (f) => {
    f.comparison = "diverged";
  },
  (f) => {
    f.version = "0.1.0\nmalicious";
  },
  (f) => {
    f.version = "0.1.0-beta.1";
  },
  (f) => {
    f.version = "01.1.0";
  },
  (f) => {
    f.runs[0][0].run_number = -1;
  },
]) {
  test(`reject unsafe context or failed evidence: ${mutate.toString()}`, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.run());
    assert.equal(f.creates.length, 0);
  });
}

for (const conclusion of [null, "failure", "cancelled", "skipped"]) {
  test(`no tag until both workflows succeed: ${conclusion}`, async () => {
    const f = fixture();
    f.runs[1][0].conclusion = conclusion;
    await f.run();
    assert.equal(f.creates.length, 0);
  });
}

test("newer pending/failed run cannot be masked by an older success", async () => {
  const f = fixture();
  f.runs[1].push({ ...f.runs[1][0], id: 102, conclusion: "failure" });
  await f.run();
  assert.equal(f.creates.length, 0);
});

test("superseded attempt is ignored; rerun completion can recover", async () => {
  const f = fixture();
  f.runs[0][0].run_attempt = 2;
  await f.run();
  assert.equal(f.creates.length, 0);
  f.context.payload.workflow_run.run_attempt = 2;
  await f.run();
  assert.equal(f.creates.length, 1);
});

test("atomic create collision is idempotent only for the same direct commit", async () => {
  const f = fixture();
  f.createError = { status: 422 };
  f.existing = { type: "commit", sha };
  await f.run();
  f.existing.sha = "b".repeat(40);
  await assert.rejects(f.run(), /Conflicting tag/);
  f.existing = { type: "tag", sha };
  await assert.rejects(f.run(), /Conflicting tag/);
});

test("permission/API failures fail without alternate credentials or tag updates", async () => {
  const f = fixture();
  f.createError = new Error("Forbidden");
  f.createError.status = 403;
  await assert.rejects(f.run(), /Forbidden/);
  assert.equal(f.creates.length, 1);
});

const ci = parse(await readFile(new URL("../workflows/ci.yml", import.meta.url), "utf8"));
const ciBuild = ci.jobs.checks.strategy.matrix.include.find((job) => job.name === "build");
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, ["--version"], { encoding: "utf8" }).status === 0;

async function runCiBuild(version, runNumber, trusted = true) {
  const directory = await mkdtemp(join(tmpdir(), "ci-canonical-snapshot-"));
  try {
    await writeFile(join(directory, "package.json"), JSON.stringify({ version }));
    await writeFile(join(directory, "calls"), "");
    await writeFile(
      join(directory, "run.sh"),
      `yarn() { printf 'yarn %s sha=%s\\n' "$*" "$YOMAWARI_CI_API_COMMIT_SHA" >>calls; }
python() { printf 'python %s\\n' "$*" >>calls; }
${ciBuild.command}`,
    );
    // Exercise the actual CI Bash (with package/build commands stubbed out).
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", "run.sh"], {
      cwd: directory,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        CI_API_CANDIDATE: String(trusted),
        GITHUB_RUN_NUMBER: String(runNumber),
        GITHUB_SHA: sha,
        YOMAWARI_CI_API_COMMIT_SHA: "",
      },
    });
    return {
      ...result,
      calls: (await readFile(join(directory, "calls"), "utf8")).trim().split("\n").filter(Boolean),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("CI candidate keeps its existing read-only triggers, trusted upload, and four artifact paths", () => {
  assert.deepEqual(ci.on, { pull_request: null, push: { branches: ["main"] } });
  assert.deepEqual(ci.permissions, { contents: "read" });
  assert.equal(
    ci.jobs.checks.env.CI_API_CANDIDATE,
    "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && github.repository == '4moda/yomawari' }}",
  );
  const upload = ci.jobs.checks.steps.find(
    (step) => step.name === "Upload verified Web and API CI candidate",
  );
  assert.equal(
    upload.if,
    "${{ success() && matrix.name == 'build' && env.CI_API_CANDIDATE == 'true' && steps.check.outcome == 'success' }}",
  );
  assert.equal(
    upload.with.name,
    "api-web-ci-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}",
  );
  assert.equal(upload.with["retention-days"], 14);
  assert.equal(upload.with["if-no-files-found"], "error");
  assert.deepEqual(upload.with.path.trim().split("\n"), [
    "packages/server/dist/aws-api/api.zip",
    "packages/server/dist/aws-api/api-manifest.json",
    "dist/ci-web/web.zip",
    "dist/ci-web/web-manifest.json",
  ]);
});

test(
  "trusted CI packages the exact snapshot tag produced by the unchanged tag writer",
  {
    skip: process.platform === "win32" && !available && "requires Git Bash",
  },
  async () => {
    assert.ok(available, "Bash is required on CI");
    for (const [version, number] of [
      ["0.1.0", 42],
      ["17.204.8", 1],
      ["1.0.0", Number.MAX_SAFE_INTEGER],
      ["1".repeat(64) + ".0.0", 1],
    ]) {
      const tagger = fixture(1);
      tagger.version = version;
      tagger.runs[0][0].run_number = number;
      await tagger.run();
      const tag = tagger.creates[0].ref.slice("refs/tags/".length);
      const candidate = await runCiBuild(version, number);
      assert.equal(candidate.status, 0, candidate.stderr);
      assert.deepEqual(candidate.calls, [
        `yarn build sha=${sha}`,
        `yarn workspace @yomawari/server package:api app-${tag} sha=${sha}`,
        `yarn workspace @yomawari/server package:api:smoke sha=${sha}`,
        "python -I packages/web/scripts/package-web.py",
      ]);
    }
  },
);

test(
  "CI rejects unsafe canonical names before packaging; noncandidate build remains synthetic",
  {
    skip: process.platform === "win32" && !available && "requires Git Bash",
  },
  async () => {
    for (const [version, number] of [
      ["01.2.3", 42],
      ["1.2.3-beta.1", 42],
      ["1.2.3+metadata", 42],
      ["1.2.3\n", 42],
      [null, 42],
      ["1.2.3", 0],
      ["1.2.3", Number.MAX_SAFE_INTEGER + 1],
      ["1".repeat(65) + ".0.0", 1],
    ]) {
      const tagger = fixture();
      tagger.version = version;
      tagger.runs[0][0].run_number = number;
      await assert.rejects(tagger.run());
      assert.equal(tagger.creates.length, 0);
      const candidate = await runCiBuild(version, number);
      assert.notEqual(candidate.status, 0);
      assert.deepEqual(candidate.calls, []);
    }
    for (const number of ["", "01", "+1", "2e1", "42\n"]) {
      const candidate = await runCiBuild("1.2.3", number);
      assert.notEqual(candidate.status, 0);
      assert.deepEqual(candidate.calls, []);
    }
    const ordinary = await runCiBuild("not a release version", "not a CI number", false);
    assert.equal(ordinary.status, 0, ordinary.stderr);
    assert.deepEqual(ordinary.calls, [
      "yarn build sha=",
      "yarn workspace @yomawari/server package:api app-v0.0.0-snapshot.0 sha=",
      "yarn workspace @yomawari/server package:api:smoke sha=",
      "python -I packages/web/scripts/package-web.py",
    ]);
  },
);
