import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSnapshotArtifactMetadata } from "./resolve-snapshot-artifact.mjs";

const commitSha = "a".repeat(40);
const tag = "v0.1.0-snapshot.42";
const expectedName = `api-web-ci-${commitSha}-123-2`;
const repo = { id: 1485596854, full_name: "4moda/yomawari", owner: { id: 24502478 } };
const workflow = { id: 400, name: "CI", state: "active", path: ".github/workflows/ci.yml" };
const success = { status: "completed", conclusion: "success" };

function fixture() {
  const run = {
    id: 123,
    run_attempt: 2,
    run_number: 42,
    head_sha: commitSha,
    head_branch: "main",
    workflow_id: workflow.id,
    path: workflow.path,
    name: workflow.name,
    event: "push",
    repository: repo,
    head_repository: repo,
    ...success,
  };
  const upload = { name: "Upload verified Web and API CI candidate", ...success };
  const build = {
    id: 891,
    run_id: run.id,
    head_sha: commitSha,
    head_branch: "main",
    workflow_name: "CI",
    name: "build",
    steps: [upload],
    ...success,
  };
  const artifact = {
    id: 777,
    name: expectedName,
    size_in_bytes: 100,
    expired: false,
    workflow_run: {
      id: run.id,
      repository_id: repo.id,
      head_repository_id: repo.id,
      head_branch: "main",
      head_sha: commitSha,
    },
  };
  const data = structuredClone({ workflow, runs: [run], jobs: [build], artifacts: [artifact] });
  const calls = [];
  const read =
    (key) =>
    async (...args) => {
      calls.push([key, ...args]);
      return data[key];
    };
  const reader = {
    getWorkflow: read("workflow"),
    listWorkflowRuns: read("runs"),
    listAttemptJobs: read("jobs"),
    listRunArtifacts: read("artifacts"),
  };
  const resolve = (override = {}) =>
    resolveSnapshotArtifactMetadata({ tag, commitSha, ...override }, reader);
  return { data, calls, resolve };
}

test("locates only the exact run, build attempt and immutable artifact; it never verifies archive contents", async () => {
  const f = fixture();
  const { runs, artifacts } = f.data;
  // Later runs of the same commit are not fallback matches.
  runs.unshift({ ...runs[0], id: 999, run_number: 43 });
  // A retry may leave a previous attempt's artifact alongside the current one.
  artifacts.unshift({ ...artifacts[0], id: 666, name: `api-web-ci-${commitSha}-123-1` });
  assert.deepEqual(await f.resolve(), {
    artifactId: 777,
    artifactName: expectedName,
    runId: 123,
    runAttempt: 2,
    commitSha,
    expectedPackageTag: "app-" + tag,
    contentVerified: false,
  });
  assert.deepEqual(f.calls, [
    ["workflow", "ci.yml"],
    ["runs", 400, { event: "push", branch: "main", head_sha: commitSha }],
    ["jobs", 123, 2],
    ["artifacts", 123, { name: expectedName }],
  ]);
});

test("legacy synthetic candidates are indistinguishable in metadata and are not authorized for use", async () => {
  const f = fixture();
  const pointer = await f.resolve();
  assert.equal(pointer.contentVerified, false);
  assert.equal(pointer.expectedPackageTag, "app-v0.1.0-snapshot.42");
  assert.notEqual(pointer.expectedPackageTag, "app-v0.0.0-snapshot.42");
  assert.equal(f.calls.length, 4); // No download, repack, tag, or other operations.
});

for (const invalid of [
  { tag: "v1.0.0" },
  { tag: "v1.0.0-snapshot.042" },
  { tag: "v01.0.0-snapshot.42" },
  { tag: "v1.0.0-snapshot.0" },
  { tag: "v1.0.0-snapshot.9007199254740992" },
  { tag: "v1.0.0-snapshot.42\n" },
  { tag: "refs/tags/" + tag },
  { tag: "v" + "1".repeat(65) + ".0.0-snapshot.42" },
  { tag: null },
  { commitSha: "main" },
  { commitSha: "A".repeat(40) },
]) {
  test(`rejects malformed input before reads: ${JSON.stringify(invalid)}`, async () => {
    const f = fixture();
    await assert.rejects(f.resolve(invalid), /canonical snapshot/);
    assert.deepEqual(f.calls, []);
  });
}

const hold = [
  [
    "missing workflow",
    (d) => {
      d.workflow = null;
    },
    1,
  ],
  [
    "wrong workflow path",
    (d) => {
      d.workflow.path = ".github/workflows/fake.yml";
    },
    1,
  ],
  [
    "disabled workflow",
    (d) => {
      d.workflow.state = "disabled_manually";
    },
    1,
  ],
  [
    "wrong workflow ID",
    (d) => {
      d.runs[0].workflow_id = 401;
    },
    2,
  ],
  [
    "duplicate runs",
    (d) => {
      d.runs.push({ ...d.runs[0], id: 124 });
    },
    2,
  ],
  [
    "missing exact run",
    (d) => {
      d.runs[0].run_number = 43;
    },
    2,
  ],
  [
    "wrong branch",
    (d) => {
      d.runs[0].head_branch = "feature";
    },
    2,
  ],
  [
    "wrong commit",
    (d) => {
      d.runs[0].head_sha = "b".repeat(40);
    },
    2,
  ],
  [
    "PR run",
    (d) => {
      d.runs[0].event = "pull_request";
    },
    2,
  ],
  [
    "incomplete run",
    (d) => {
      d.runs[0].status = "in_progress";
    },
    2,
  ],
  [
    "failed run",
    (d) => {
      d.runs[0].conclusion = "failure";
    },
    2,
  ],
  [
    "malformed attempt",
    (d) => {
      d.runs[0].run_attempt = "2";
    },
    2,
  ],
  [
    "wrong repo",
    (d) => {
      d.runs[0].repository = { ...repo, id: 1 };
    },
    2,
  ],
  [
    "wrong head owner",
    (d) => {
      d.runs[0].head_repository = { ...repo, owner: { id: 1 } };
    },
    2,
  ],
  [
    "missing build in exact attempt",
    (d) => {
      d.jobs = [];
    },
    3,
  ],
  [
    "duplicate builds",
    (d) => {
      d.jobs.push({ ...d.jobs[0], id: 899 });
    },
    3,
  ],
  [
    "wrong build run",
    (d) => {
      d.jobs[0].run_id = 124;
    },
    3,
  ],
  [
    "wrong explicit build attempt",
    (d) => {
      d.jobs[0].run_attempt = 1;
    },
    3,
  ],
  [
    "wrong build commit",
    (d) => {
      d.jobs[0].head_sha = "b".repeat(40);
    },
    3,
  ],
  [
    "failed build",
    (d) => {
      d.jobs[0].conclusion = "failure";
    },
    3,
  ],
  [
    "missing candidate upload",
    (d) => {
      d.jobs[0].steps = [];
    },
    3,
  ],
  [
    "skipped candidate upload",
    (d) => {
      d.jobs[0].steps[0].conclusion = "skipped";
    },
    3,
  ],
  [
    "missing artifact",
    (d) => {
      d.artifacts = [];
    },
    4,
  ],
  [
    "only an older attempt artifact",
    (d) => {
      d.artifacts[0].name = `api-web-ci-${commitSha}-123-1`;
    },
    4,
  ],
  [
    "duplicate exact artifact name",
    (d) => {
      d.artifacts.push({ ...d.artifacts[0], id: 778 });
    },
    4,
  ],
  [
    "expired exact artifact with another live artifact",
    (d) => {
      d.artifacts.push({ ...d.artifacts[0], id: 778, name: `api-web-ci-${commitSha}-123-1` });
      d.artifacts[0].expired = true;
    },
    4,
  ],
  [
    "missing explicit expiration state",
    (d) => {
      delete d.artifacts[0].expired;
    },
    4,
  ],
  [
    "invalid artifact ID",
    (d) => {
      d.artifacts[0].id = "777";
    },
    4,
  ],
  [
    "invalid artifact size",
    (d) => {
      d.artifacts[0].size_in_bytes = 0;
    },
    4,
  ],
  [
    "wrong artifact source run",
    (d) => {
      d.artifacts[0].workflow_run.id = 124;
    },
    4,
  ],
  [
    "wrong artifact source repo",
    (d) => {
      d.artifacts[0].workflow_run.repository_id = 1;
    },
    4,
  ],
  [
    "wrong artifact source head repo",
    (d) => {
      d.artifacts[0].workflow_run.head_repository_id = 1;
    },
    4,
  ],
  [
    "wrong artifact source commit",
    (d) => {
      d.artifacts[0].workflow_run.head_sha = "b".repeat(40);
    },
    4,
  ],
];
for (const [label, mutate, calls] of hold) {
  test(`holds without fallback: ${label}`, async () => {
    const f = fixture();
    mutate(f.data);
    await assert.rejects(f.resolve());
    assert.equal(f.calls.length, calls);
  });
}
