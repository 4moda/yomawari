import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const readYaml = async (path) => parse(await readFile(new URL(path, import.meta.url), "utf8"));
const rehearsal = await readYaml("../workflows/rehearse-dev-snapshot.yml");
const publication = await readYaml("../workflows/release-candidate.yml");
const reusable = await readYaml("../workflows/stage-api-release.yml");
const apply = await readYaml("../actions/apply-cloudformation-stack/action.yml");
const steps = reusable.jobs.bootstrap.steps;
const findStep = (jobSteps, prefix) => jobSteps.find((step) => step.name?.startsWith(prefix));
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const bashArgs = ["--noprofile", "--norc", "-eo", "pipefail"];
const available = spawnSync(bash, [...bashArgs, "-c", "command -v jq"], { encoding: "utf8" });
const windowsMissingTools = process.platform === "win32" && available.status !== 0;
const unixPath = (path) => path.replaceAll("\\", "/");

const account = "123456789012";
const region = "ap-northeast-1";
const tag = "v0.1.0-snapshot.12";
const bucket = "candidate-test-only";
const commit = "a".repeat(40);
const archive = "synthetic archive bytes\n";
const hash = (format) => createHash("sha256").update(archive).digest(format);
const key = `Tyomawari/releases/${tag}/api.zip`;
const role = (name) => `arn:aws:iam::${account}:role/${name}`;
const releaseRole = role("eve-yomawari-dev-release-deployer-role");
const deployerRole = role("eve-yomawari-dev-infra-deployer-role");
const executionRole = role("eve-yomawari-dev-infra-cfn-role");
const runtimeRole = role("eve-yomawari-dev-api-role");
const foundationRole = role("example-foundation-service-role");
const lambdaArn = `arn:aws:lambda:${region}:${account}:function:eve-yomawari-dev-api`;
const kms = `arn:aws:kms:${region}:${account}:key/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`;
const table = "eve-yomawari-dev-table";
const target = "eve-yomawari-dev-lambda-function-api";
const stackId = (name) =>
  `arn:aws:cloudformation:${region}:${account}:stack/${name}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`;
const outputs = { Phase: "dev", ApiFunctionArn: lambdaArn, ExpectedExecutionRoleArn: runtimeRole };
const receipt = {
  artifactTag: tag,
  commitSha: commit,
  sha256: { "api.zip": hash("hex"), "web.zip": "b".repeat(64) },
};
const caller = "4moda/yomawari/.github/workflows";
const common = {
  AWS_REGION: region,
  RELEASE_TAG: tag,
  ARTIFACT_TAG: tag,
  RELEASE_COMMIT: commit,
  RESERVED_TAG: tag,
  BUCKET: bucket,
  EXPECTED_AWS_ACCOUNT_ID: account,
  READER_ROLE_ARN: releaseRole,
  INFRA_ROLE_ARN: deployerRole,
  FOUNDATION_ROLE_ARN: foundationRole,
  EXECUTION_ROLE: executionRole,
  RUNTIME_ROLE: runtimeRole,
  FUNCTION_ARN: lambdaArn,
  API_KEY: key,
  API_SHA256: hash("hex"),
  LAMBDA_SHA256: hash("base64"),
  WEB_ORIGIN: "https://dev.example.invalid",
  EVE_CLIENT_ID: "example-public-id",
  STACK_ID: stackId(target),
  OUTCOME: "created",
  BOUND_ROLE: executionRole,
  API_OUTPUTS: JSON.stringify(outputs),
  GITHUB_RUN_ID: "42",
  GITHUB_REPOSITORY: "4moda/yomawari",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REF_PROTECTED: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  CALLER_WORKFLOW_REF: `${caller}/rehearse-dev-snapshot.yml@refs/heads/main`,
  PHASE: "dev",
  SNAPSHOT_RECEIPT: JSON.stringify(receipt),
  SNAPSHOT_BUCKET: bucket,
  BOOTSTRAP_ONLY: "true",
  TRUSTED_MAIN_SHA: commit,
};

function stack(name, roleArn, values, parameters = {}, override = {}) {
  return JSON.stringify({
    Stacks: [
      {
        StackName: name,
        StackId: stackId(name),
        StackStatus: "CREATE_COMPLETE",
        RoleARN: roleArn,
        Parameters: Object.entries({ Phase: "dev", ...parameters }).map(
          ([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue }),
        ),
        Tags: [
          { Key: "Owner", Value: "eve" },
          { Key: "Service", Value: "yomawari" },
          { Key: "Phase", Value: "dev" },
        ],
        Outputs: Object.entries({ Phase: "dev", ...values }).map(([OutputKey, OutputValue]) => ({
          OutputKey,
          OutputValue,
        })),
        ...override,
      },
    ],
  });
}

const mock = String.raw`
# The workflow uses Linux jq; Windows native jq otherwise adds CRs to mapfile input.
if [[ "$OSTYPE" == msys ]]; then
  jq() { command jq -b "$@"; }
fi
native_error() {
  [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
  printf 'An error occurred (%s) when calling the %s operation: %s\n' "$@" >&2
  return 254
}
aws() {
  printf '%s\t' "$@" >>"$RUNNER_TEMP/calls"
  printf '\n' >>"$RUNNER_TEMP/calls"
  case "$1:$2" in
    sts:get-caller-identity)
      printf '%s\n' "$MOCK_IDENTITY" ;;
    s3api:get-object)
      local output
      for output in "$@"; do :; done
      printf '%s' "$MOCK_CONTENT" >"$output" ;;
    cloudformation:describe-stacks)
      case "$4" in
        eve-yomawari-dev-dynamodb-table) printf '%s\n' "$MOCK_TABLE" ;;
        eve-yomawari-dev-kms-key) printf '%s\n' "$MOCK_KMS" ;;
        eve-yomawari-dev-iam-role-api) printf '%s\n' "$MOCK_RUNTIME" ;;
        "$STACK_ID") printf '%s\n' "$MOCK_CREATED" ;;
        eve-yomawari-dev-apigateway-http|eve-yomawari-dev-lambda-function-api)
          case "$MOCK_TARGET" in
            existing) printf '%s\n' "$MOCK_CREATED" ;;
            hidden) native_error AccessDenied DescribeStacks forbidden ;;
            *) native_error ValidationError DescribeStacks "Stack with id $4 does not exist" ;;
          esac ;;
        *) return 99 ;;
      esac ;;
    cloudformation:create-stack)
      if [[ "$MOCK_TARGET" == no-change ]]; then
        native_error ValidationError CreateStack 'No updates are to be performed.'
      else
        printf '%s\n' "$STACK_ID"
      fi ;;
    cloudformation:wait) [[ "$MOCK_TARGET" != waiter-fail ]] ;;
    lambda:get-function-configuration)
      if [[ "$6" == FunctionArn ]]; then
        case "$MOCK_LAMBDA" in
          existing) printf '%s\n' "$FUNCTION_ARN" ;;
          hidden) native_error AccessDenied GetFunctionConfiguration forbidden ;;
          *) native_error ResourceNotFoundException GetFunctionConfiguration missing ;;
        esac
      else
        printf '%s\n' "$MOCK_FUNCTION"
      fi ;;
    *) return 99 ;;
  esac
}
git() {
  case "$1" in
    rev-parse) printf '%s\n' "$TRUSTED_MAIN_SHA" ;;
    merge-base) return 0 ;;
    *) return 99 ;;
  esac
}
gh() { return 99; }
`;
const sts = (roleName, purpose) =>
  `arn:aws:sts::${account}:assumed-role/${roleName}/yomawari-dev-bootstrap-${purpose}-42`;
const reader = "eve-yomawari-dev-release-deployer-role";
const infra = "eve-yomawari-dev-infra-deployer-role";

async function run(step, overrides = {}, files = {}) {
  const temp = await mkdtemp(join(tmpdir(), "dev-api-bootstrap-"));
  const folder = unixPath(temp);
  try {
    await Promise.all(
      Object.entries(files).map(([name, value]) => writeFile(join(temp, name), value)),
    );
    for (const name of ["calls", "outputs", "summary"]) await writeFile(join(temp, name), "");
    await writeFile(join(temp, "run.sh"), mock + step.run);
    const result = spawnSync(bash, [...bashArgs, unixPath(join(temp, "run.sh"))], {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        ...common,
        RUNNER_TEMP: folder,
        GITHUB_OUTPUT: `${folder}/outputs`,
        GITHUB_STEP_SUMMARY: `${folder}/summary`,
        GITHUB_ACTION_PATH: ".github/actions/apply-cloudformation-stack",
        PARAMETERS_FILE: `${folder}/parameters.json`,
        MOCK_IDENTITY: sts(reader, "read"),
        MOCK_CONTENT: archive,
        MOCK_TARGET: "",
        MOCK_LAMBDA: "",
        MOCK_FUNCTION: JSON.stringify({
          arn: lambdaArn,
          role: runtimeRole,
          state: "Active",
          digest: hash("base64"),
        }),
        MOCK_TABLE: stack("eve-yomawari-dev-dynamodb-table", executionRole, {
          TableName: table,
          TableArn: `arn:aws:dynamodb:${region}:${account}:table/${table}`,
        }),
        MOCK_KMS: stack("eve-yomawari-dev-kms-key", foundationRole, {
          SessionRefreshTokenKeyArn: kms,
        }),
        MOCK_RUNTIME: stack(
          "eve-yomawari-dev-iam-role-api",
          foundationRole,
          {
            ApiExecutionRoleArn: runtimeRole,
          },
          { SessionRefreshTokenKeyArn: kms },
        ),
        MOCK_CREATED: stack(target, executionRole, outputs),
        ...overrides,
      },
    });
    const read = async (name) => readFile(join(temp, name), "utf8");
    const calls = (await read("calls"))
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t").slice(0, -1));
    return {
      ...result,
      calls,
      outputs: await read("outputs"),
      summary: await read("summary"),
      parameters: await read("api-bootstrap-parameters.json").then(JSON.parse, () => null),
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

test("bootstrap is opt-in, snapshot-only, single-publisher, and mutually exclusive with normal stage", () => {
  assert.equal(rehearsal.on.workflow_dispatch.inputs.bootstrap_only.default, false);
  assert.equal(reusable.on.workflow_call.inputs.bootstrap_only.default, false);
  assert.equal(rehearsal.jobs.stage.needs, "publish");
  assert.equal(rehearsal.jobs.stage.with.snapshot_receipt, "${{ needs.publish.outputs.receipt }}");
  assert.match(
    rehearsal.jobs.stage.with.snapshot_bucket,
    /inputs\.bootstrap_only && needs\.publish\.outputs\.artifact-bucket/,
  );
  assert.equal(reusable.jobs.stage.if, "${{ !inputs.bootstrap_only }}");
  assert.equal(reusable.jobs.bootstrap.if, "inputs.bootstrap_only");
  assert.equal(reusable.jobs.bootstrap.concurrency.group, "dev-api-release-stage");
  assert.equal(reusable.jobs.bootstrap.needs, "resolve");
  assert.equal(
    publication.jobs.publish.steps.filter((step) => step.run?.includes("s3api put-object")).length,
    1,
  );
  assert.equal(steps.filter((step) => step.uses?.includes("configure-aws-credentials")).length, 3);
  assert.ok(
    steps
      .filter((step) => step.uses?.includes("configure-aws-credentials"))
      .every(
        (step) =>
          step.with["role-chaining"] === false && step.with["unset-current-credentials"] === true,
      ),
  );
  assert.ok(
    steps.every(
      (step) => !step.run?.match(/s3api put-object|lambda invoke|create-alias|publish-version/),
    ),
  );
});

test(
  "workflow bootstrap shell steps with actual tools and no AWS or GitHub network",
  {
    skip: windowsMissingTools && "requires Git Bash and jq",
  },
  async (t) => {
    assert.equal(available.status, 0, "Bash and jq must be present on CI");

    await t.test(
      "validates protected-main snapshot receipt while preserving the default and formal modes",
      async () => {
        const guard = reusable.jobs.resolve.steps[0];
        const formal = {
          CALLER_WORKFLOW_REF: `${caller}/stage-dev-api-release.yml@refs/heads/main`,
          RELEASE_TAG: "v0.1.0",
          BOOTSTRAP_ONLY: "false",
          SNAPSHOT_BUCKET: "",
          SNAPSHOT_RECEIPT: "",
        };
        for (const env of [{}, { BOOTSTRAP_ONLY: "false", SNAPSHOT_BUCKET: "" }, formal]) {
          assert.equal((await run(guard, env)).status, 0);
        }
        for (const env of [
          { ...formal, BOOTSTRAP_ONLY: "true", SNAPSHOT_BUCKET: bucket },
          { GITHUB_REF_PROTECTED: "false" },
          { PHASE: "prd" },
          { SNAPSHOT_BUCKET: "newline\nbucket" },
          { SNAPSHOT_RECEIPT: "" },
        ]) {
          assert.notEqual((await run(guard, env)).status, 0);
        }
        const resolve = findStep(reusable.jobs.resolve.steps, "Read the original");
        assert.match((await run(resolve)).outputs, new RegExp(`api-sha256=${hash("hex")}`));
        assert.notEqual(
          (
            await run(resolve, {
              SNAPSHOT_RECEIPT: JSON.stringify({ ...receipt, artifactTag: tag + "9" }),
            })
          ).status,
          0,
        );
      },
    );

    await t.test(
      "emits receipt and validated bucket separately and rejects disabled owner gate",
      async () => {
        const receiptStep = findStep(publication.jobs.publish.steps, "Record the publication");
        const result = await run(
          receiptStep,
          {},
          {
            "dev-release-publish-receipt.json": JSON.stringify({
              releaseTag: tag,
              commitSha: commit,
              bucket,
              api: { checksumSha256: hash("base64") },
              web: { checksumSha256: Buffer.from("b".repeat(64), "hex").toString("base64") },
            }),
          },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
          result.outputs,
          `receipt=${JSON.stringify(receipt)}\nartifact-bucket=${bucket}\n`,
        );
        const publishSteps = publication.jobs.publish.steps;
        const gate = findStep(publishSteps, "Check bootstrap reservation");
        assert.ok(
          publishSteps.indexOf(gate) <
            publishSteps.findIndex((step) => step.run?.includes("s3api put-object")),
        );
        assert.equal((await run(gate)).status, 0);
        for (const env of [
          { RESERVED_TAG: "" },
          { RESERVED_TAG: tag + "9" },
          { INFRA_ROLE_ARN: "" },
          { INFRA_ROLE_ARN: releaseRole },
          { READER_ROLE_ARN: "" },
          { READER_ROLE_ARN: deployerRole },
          { FOUNDATION_ROLE_ARN: "" },
          { FOUNDATION_ROLE_ARN: foundationRole.replace(account, "000000000000") },
          { WEB_ORIGIN: "" },
          { WEB_ORIGIN: "http://dev.example.invalid" },
          { EVE_CLIENT_ID: "" },
          { EVE_CLIENT_ID: "invalid:client" },
        ]) {
          const failed = await run(gate, env);
          assert.notEqual(failed.status, 0, JSON.stringify(env));
          assert.deepEqual(failed.calls, []);
        }
        const config = steps.find((step) => step.id === "configuration");
        assert.equal((await run(config)).status, 0);
        assert.notEqual((await run(config, { INFRA_ROLE_ARN: releaseRole })).status, 0);
        assert.notEqual(
          (await run(config, { WEB_ORIGIN: "https://user:secret@example.invalid" })).status,
          0,
        );
        assert.notEqual((await run(config, { RESERVED_TAG: tag + "9" })).status, 0);
      },
    );

    await t.test("keeps ordinary publication and staging off the reserved tag", async () => {
      const publish = findStep(publication.jobs.publish.steps, "Check bootstrap reservation");
      const stage = findStep(reusable.jobs.stage.steps, "Validate the Phase role configuration");
      const normal = {
        BOOTSTRAP_ONLY: "false",
        DEPLOYER_ROLE_ARN: releaseRole,
        INFRA_ROLE_ARN: "",
        FOUNDATION_ROLE_ARN: "",
        WEB_ORIGIN: "",
        EVE_CLIENT_ID: "",
      };
      const snapshotAsFormalArtifact = { RELEASE_TAG: "v0.1.0", ARTIFACT_TAG: tag };
      assert.notEqual((await run(publish, normal)).status, 0);
      assert.notEqual((await run(stage, normal)).status, 0);
      assert.notEqual((await run(stage, { ...normal, ...snapshotAsFormalArtifact })).status, 0);
      assert.equal((await run(publish, { ...normal, RESERVED_TAG: "" })).status, 0);
      assert.equal(
        (await run(stage, { ...normal, ...snapshotAsFormalArtifact, RESERVED_TAG: "" })).status,
        0,
      );
      assert.equal((await run(publish, { ...normal, RELEASE_TAG: tag + "9" })).status, 0);
      assert.equal(
        (await run(stage, { ...normal, RELEASE_TAG: tag + "9", ARTIFACT_TAG: tag + "9" })).status,
        0,
      );
    });

    await t.test(
      "accepts only native absence and the actual owner-checked API archive",
      async () => {
        const before = findStep(steps, "Require no dev HTTP");
        const result = await run(before);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.outputs, `lambda-sha256=${hash("base64")}\n`);
        assert.deepEqual(result.calls.at(-1).slice(0, 8), [
          "s3api",
          "get-object",
          "--bucket",
          bucket,
          "--expected-bucket-owner",
          account,
          "--key",
          key,
        ]);
        for (const env of [
          { MOCK_CONTENT: "changed bytes" },
          { MOCK_TARGET: "hidden" },
          { MOCK_TARGET: "existing" },
          { MOCK_IDENTITY: sts(infra, "infra") },
        ]) {
          const failed = await run(before, env);
          assert.notEqual(failed.status, 0);
          assert.equal(failed.outputs, "");
        }
      },
    );

    await t.test(
      "first-create plan requires exact absent function and stable Phase outputs",
      async () => {
        const plan = findStep(steps, "Verify exact dev prerequisites");
        const assumed = { MOCK_IDENTITY: sts(infra, "infra") };
        const result = await run(plan, assumed);
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(
          Object.fromEntries(result.parameters.map((p) => [p.ParameterKey, p.ParameterValue])),
          {
            Phase: "dev",
            WebOrigin: common.WEB_ORIGIN,
            EveSsoClientId: common.EVE_CLIENT_ID,
            DynamoDbTableName: table,
            SessionRefreshTokenKeyArn: kms,
            ArtifactsBucketName: bucket,
            ApiPackageS3Key: key,
          },
        );
        for (const env of [
          { MOCK_TARGET: "existing" },
          { MOCK_TARGET: "hidden" },
          { MOCK_LAMBDA: "existing" },
          { MOCK_LAMBDA: "hidden" },
          {
            MOCK_RUNTIME: stack(
              "eve-yomawari-dev-iam-role-api",
              foundationRole,
              { ApiExecutionRoleArn: runtimeRole },
              { Phase: "prd" },
            ),
          },
          {
            MOCK_KMS: stack("eve-yomawari-dev-kms-key", executionRole, {
              SessionRefreshTokenKeyArn: kms,
            }),
          },
          {
            MOCK_KMS: stack("eve-yomawari-dev-kms-key", executionRole, {
              SessionRefreshTokenKeyArn: kms,
            }),
            MOCK_RUNTIME: stack(
              "eve-yomawari-dev-iam-role-api",
              executionRole,
              { ApiExecutionRoleArn: runtimeRole },
              { SessionRefreshTokenKeyArn: kms },
            ),
          },
          {
            MOCK_KMS: stack(
              "eve-yomawari-dev-kms-key",
              foundationRole,
              { SessionRefreshTokenKeyArn: kms },
              {},
              { StackStatus: "UPDATE_IN_PROGRESS" },
            ),
          },
        ]) {
          const failed = await run(plan, { ...assumed, ...env });
          assert.notEqual(failed.status, 0);
          assert.equal(failed.parameters, null);
          assert.ok(failed.calls.every((call) => !call[1].endsWith("-stack")));
        }
      },
    );

    await t.test(
      "calls the actual apply composite with exact native flags and never retries a failed create",
      async () => {
        const create = steps.find((step) => step.id === "create-api");
        assert.equal(create.uses, "./.github/actions/apply-cloudformation-stack");
        const env = {
          OPERATION: create.with.operation,
          STACK: create.with.stack,
          ROLE_ARN: executionRole,
          RESOURCE_TYPES: create.with["resource-types"],
          NAMED_IAM: apply.inputs["named-iam"].default,
          TEMPLATE_FILE: create.with["template-file"],
          CREATE_TAGS: create.with["create-tags"],
          PRESERVE_FAILED_CREATE: create.with["preserve-failed-create"],
          OUTPUT_KEYS: create.with["output-keys"],
        };
        const action = apply.runs.steps[0];
        const files = { "parameters.json": "[{}]" };
        const result = await run(action, env, files);
        assert.equal(result.status, 0, result.stderr);
        const args = result.calls[0];
        assert.deepEqual(args.slice(0, 6), [
          "cloudformation",
          "create-stack",
          "--stack-name",
          target,
          "--role-arn",
          executionRole,
        ]);
        assert.deepEqual(
          args.slice(args.indexOf("--resource-types") + 1, args.indexOf("--parameters")),
          ["AWS::Lambda::Function", "AWS::Logs::LogGroup"],
        );
        assert.equal(args[args.indexOf("--on-failure") + 1], "DO_NOTHING");
        assert.equal(
          args[args.indexOf("--template-body") + 1],
          `file://${create.with["template-file"]}`,
        );
        assert.deepEqual(JSON.parse(args[args.indexOf("--tags") + 1]), [
          { Key: "Owner", Value: "eve" },
          { Key: "Service", Value: "yomawari" },
          { Key: "Phase", Value: "dev" },
        ]);
        assert.ok(
          ["--template-url", "--disable-rollback", "--capabilities"].every(
            (flag) => !args.includes(flag),
          ),
        );
        for (const mode of ["no-change", "waiter-fail"]) {
          const failed = await run(action, { ...env, MOCK_TARGET: mode }, files);
          assert.notEqual(failed.status, 0);
          assert.equal(failed.calls.filter((call) => call[1] === "create-stack").length, 1);
          assert.ok(
            failed.calls.every((call) => !["update-stack", "delete-stack"].includes(call[1])),
          );
          assert.equal(failed.outputs, "");
        }
      },
    );

    await t.test(
      "matches Lambda CodeSha256 then re-reads the archive; mismatch never reports success",
      async () => {
        const confirm = findStep(steps, "Match created stack");
        assert.equal((await run(confirm)).status, 0);
        for (const env of [
          { OUTCOME: "unchanged" },
          { BOUND_ROLE: foundationRole },
          { API_OUTPUTS: JSON.stringify({ ...outputs, Phase: "prd" }) },
          {
            MOCK_FUNCTION: JSON.stringify({
              arn: lambdaArn,
              role: runtimeRole,
              state: "Active",
              digest: Buffer.alloc(32).toString("base64"),
            }),
          },
        ]) {
          assert.notEqual((await run(confirm, env)).status, 0);
        }
        const after = findStep(steps, "Re-read the owner-checked ZIP");
        const assumed = { MOCK_IDENTITY: sts(reader, "post") };
        const result = await run(after, assumed);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.summary, /Verified Lambda and S3 ZIP SHA256/);
        const failed = await run(after, { ...assumed, MOCK_CONTENT: "different bytes" });
        assert.notEqual(failed.status, 0);
        assert.equal(failed.summary, "");
      },
    );
  },
);
