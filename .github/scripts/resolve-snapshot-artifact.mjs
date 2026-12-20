const ciPath = ".github/workflows/ci.yml";
const ciName = "CI";
const repoName = "4moda/yomawari";
const repoId = 1485596854;
const ownerId = 24502478;
const branch = "main";
const uploadStep = "Upload verified Web and API CI candidate";
const snapshotPattern =
  /^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)-snapshot\.([1-9][0-9]*)$/u;

const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const succeeded = (value) => value.status === "completed" && value.conclusion === "success";
const officialRepo = (repo) =>
  repo?.id === repoId && repo.full_name === repoName && repo.owner?.id === ownerId;

function requireUnique(rows, matches, message) {
  if (Array.isArray(rows)) {
    const found = rows.filter((row) => row && matches(row));
    if (found.length === 1) return found[0];
  }
  throw new Error(message);
}

/**
 * Locate metadata for a snapshot whose exact tag, commit and protected-main
 * ancestry the caller has already validated. The trusted reader supplies
 * decoded GitHub REST metadata scoped to 4moda/yomawari (all pages for lists):
 *   getWorkflow(file)
 *   listWorkflowRuns(workflowId, { event, branch, head_sha })
 *   listAttemptJobs(runId, attempt)    // the attempt endpoint, not filter=latest
 *   listRunArtifacts(runId, { name })
 *
 * This does not download or authorize use of the artifact. Before use, verify
 * the archive's actual package tag, commit and digests against the expected
 * identity. Legacy synthetic bundles used the same artifact name convention.
 */
export async function resolveSnapshotArtifactMetadata({ tag, commitSha }, reader) {
  const number =
    typeof tag === "string" && tag.length <= 80 ? Number(snapshotPattern.exec(tag)?.[1]) : NaN;
  if (
    !positiveInteger(number) ||
    typeof commitSha !== "string" ||
    !/^[a-f0-9]{40}$/u.test(commitSha)
  ) {
    throw new Error("Expected a canonical snapshot tag and its validated full commit SHA.");
  }

  const workflow = await reader.getWorkflow("ci.yml");
  if (
    !positiveInteger(workflow?.id) ||
    workflow.path !== ciPath ||
    workflow.name !== ciName ||
    workflow.state !== "active"
  ) {
    throw new Error("The official CI workflow could not be verified.");
  }

  const run = requireUnique(
    await reader.listWorkflowRuns(workflow.id, { event: "push", branch, head_sha: commitSha }),
    (row) => row.run_number === number,
    "Expected one official CI run with the exact snapshot run number.",
  );
  if (
    !positiveInteger(run.id) ||
    !positiveInteger(run.run_attempt) ||
    run.workflow_id !== workflow.id ||
    run.path !== ciPath ||
    run.name !== ciName ||
    run.event !== "push" ||
    run.head_branch !== branch ||
    run.head_sha !== commitSha ||
    !officialRepo(run.repository) ||
    !officialRepo(run.head_repository) ||
    !succeeded(run)
  ) {
    throw new Error("The exact CI run is not a successful official main push for this commit.");
  }

  const job = requireUnique(
    await reader.listAttemptJobs(run.id, run.run_attempt),
    (row) => row.name === "build",
    "Expected one CI build job in the exact run attempt.",
  );
  if (
    !positiveInteger(job.id) ||
    job.run_id !== run.id ||
    (job.run_attempt !== undefined && job.run_attempt !== run.run_attempt) ||
    job.head_sha !== commitSha ||
    job.head_branch !== branch ||
    job.workflow_name !== ciName ||
    !succeeded(job)
  ) {
    throw new Error("The exact CI attempt has no verified successful build job.");
  }
  const upload = requireUnique(
    job.steps,
    (step) => step.name === uploadStep,
    "Expected one candidate upload step in the exact CI build.",
  );
  if (!succeeded(upload)) throw new Error("The CI candidate upload did not succeed.");

  const artifactName = `api-web-ci-${commitSha}-${run.id}-${run.run_attempt}`;
  const artifact = requireUnique(
    await reader.listRunArtifacts(run.id, { name: artifactName }),
    (row) => row.name === artifactName,
    "Expected one candidate artifact of the exact CI run and attempt.",
  );
  const source = artifact.workflow_run;
  if (
    !positiveInteger(artifact.id) ||
    !positiveInteger(artifact.size_in_bytes) ||
    artifact.expired !== false ||
    source?.id !== run.id ||
    source.repository_id !== repoId ||
    source.head_repository_id !== repoId ||
    source.head_branch !== branch ||
    source.head_sha !== commitSha
  ) {
    throw new Error("The exact CI candidate is expired, malformed, or bound to another source.");
  }

  return {
    artifactId: artifact.id,
    artifactName,
    runId: run.id,
    runAttempt: run.run_attempt,
    commitSha,
    expectedPackageTag: "app-" + tag,
    contentVerified: false,
  };
}
