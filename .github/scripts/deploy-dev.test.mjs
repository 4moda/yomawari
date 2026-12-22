import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const step = (job, idOrName) => {
  const matches = workflow.jobs[job].steps.filter((s) => (s.id ?? s.name) === idOrName);
  assert.equal(matches.length, 1, "Expected one matching step: " + job + "/" + idOrName);
  return matches[0];
};

test("the Function template owns Tokyo Phase concurrency and memory without a parameter or fallback", async () => {
  const template = parse(
    await readFile(
      new URL("../../infra/ph/lambda-function-api.template.yaml", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(template.Conditions.IsDev, { "Fn::Equals": [{ Ref: "Phase" }, "dev"] });
  assert.deepEqual(template.Resources.ApiFunction.Properties.MemorySize, {
    "Fn::If": ["IsDev", 256, 512],
  });
  assert.deepEqual(template.Mappings.ApiReservedConcurrency, {
    "ap-northeast-1": { dev: "5", prd: "10" },
  });
  assert.equal(Object.hasOwn(template.Parameters, "ReservedConcurrentExecutions"), false);
  assert.equal(template.Parameters.WebSocketApiId.Default, "");
  assert.deepEqual(
    template.Resources.ApiFunction.Properties.Environment.Variables.YOMAWARI_WEBSOCKET_API_ID,
    {
      Ref: "WebSocketApiId",
    },
  );
  assert.deepEqual(template.Resources.ApiFunction.Properties.ReservedConcurrentExecutions, {
    "Fn::FindInMap": ["ApiReservedConcurrency", { Ref: "AWS::Region" }, { Ref: "Phase" }],
  });
});
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, [
  "--noprofile",
  "--norc",
  "-c",
  "command -v jq && command -v openssl && command -v python",
]);
const tag = "v0.1.0-snapshot.42";
const commit = "a".repeat(40);
const account = "123456789012";
const bucket = "fixture-bucket";
const region = "ap-northeast-1";
const apiArn = `arn:aws:lambda:${region}:${account}:function:eve-yomawari-dev-api`;
const role = (suffix, phase = "dev", id = account) =>
  `arn:aws:iam::${id}:role/eve-yomawari-${phase}-${suffix}`;
const apiOutput = {
  Phase: "dev",
  ApiFunctionArn: apiArn,
  ExpectedExecutionRoleArn: role("api-role"),
};
const verOutput = {
  ReleaseTag: "app-" + tag,
  ApiVersionArn: apiArn + ":27",
  ApiVersionNumber: "27",
};
const keyId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const functionStack = "eve-yomawari-dev-lambda-function-api";
const versionStack = "eve-yomawari-dev-lambda-version-api-v0-1-0-snapshot-42";
const syntheticDigest = Buffer.alloc(32, 1).toString("base64");

const common = {
  PHASE: "dev",
  ACCOUNT: account,
  AWS_REGION: region,
  RELEASE_TAG: tag,
  RELEASE_COMMIT: commit,
  ARTIFACT_TAG: tag,
  KIND: "snapshot",
  BUCKET: bucket,
  BUCKET_OUTPUTS: JSON.stringify({ ArtifactsBucketName: bucket }),
  DIGEST: syntheticDigest,
  KEY_ID: keyId,
  WS_API_ID: "",
  TABLE: "eve-yomawari-dev-table",
  WEB_ORIGIN: "https://dev.example.test",
  EVE_CLIENT_ID: "fixture-public-id",
  API_OUTPUTS: JSON.stringify(apiOutput),
  VERSION_OUTPUTS: JSON.stringify(verOutput),
  BOUND_ROLE: role("infra-cfn-role"),
  EXPECTED_ROLE: role("infra-cfn-role"),
  FIXTURE_PROBE: "present",
  FIXTURE_PUT: "success",
  FIXTURE_STACK: "absent",
  FIXTURE_LAMBDA: "active",
  FIXTURE_COMMIT: commit,
  FIXTURE_CORRUPT: "",
};
const mock = String.raw`
if [[ "$OSTYPE" == msys ]]; then
  jq() { command jq -b "$@"; }
fi
fail() {
  [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
  printf 'An error occurred (%s) when calling the %s operation: %s\n' "$@" >&2
  return 254
}
git() { printf '%s\n' "$FIXTURE_COMMIT"; }
gh() {
  printf '%s\t' gh "$@" >>"$RUNNER_TEMP/calls"
  printf '\n' >>"$RUNNER_TEMP/calls"
  case "$*" in
    *releases/tags/*) printf '%s\n' "$FIXTURE_RELEASE" ;;
    *releases/assets/*) cat "$RUNNER_TEMP/source/release.json" ;;
    *) return 99 ;;
  esac
}
aws() {
  printf '%s\t' "$@" >>"$RUNNER_TEMP/calls"
  printf '\n' >>"$RUNNER_TEMP/calls"
  case "$1 $2" in
    "s3api get-object")
      local path name out
      while (($#)); do if [[ "$1" == --key ]]; then path="$2"; shift; fi; out="$1"; shift; done
      name="$(basename "$path")"
      if [[ "$name" == "$FIXTURE_DENY_GET" ]]; then return 254; fi
      if [[ "$name" == release.json && "$FIXTURE_PROBE" != present ]]; then
        fail "$FIXTURE_PROBE" GetObject 'Unavailable'; return $?
      fi
      if [[ "$name" == "$FIXTURE_CORRUPT" ]]; then
        if [[ "$name" == release.json ]]; then
          sed 's/"a\{40\}"/"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"/' "$RUNNER_TEMP/source/$name" >"$out"
        else
          printf 'wrong-bytes' >"$out"
        fi
      else
        cp "$RUNNER_TEMP/source/$name" "$out"
      fi
      ;;
    "s3api put-object")
      local outcome="$FIXTURE_PUT"
      if [[ "$8" == */web.zip && -n "$FIXTURE_WEB_PUT" ]]; then outcome="$FIXTURE_WEB_PUT"; fi
      case "$outcome" in
        success) return 0 ;;
        ambiguous) printf 'unexpected stdout'; fail PreconditionFailed PutObject already-exists ;;
        *) fail "$outcome" PutObject fixture-error ;;
      esac
      ;;
    "cloudformation describe-stacks")
      if [[ "$4" == "eve-yomawari-$PHASE-kms-key" && -n "$FIXTURE_KMS" ]]; then
        printf '%s\n' "$FIXTURE_KMS"; return
      fi
      if [[ "$4" == "eve-yomawari-$PHASE-iam-role-api" && -n "$FIXTURE_RUNTIME" ]]; then
        printf '%s\n' "$FIXTURE_RUNTIME"; return
      fi
      case "$FIXTURE_STACK" in
        absent) fail ValidationError DescribeStacks "Stack with id $4 does not exist" ;;
        denied) fail AccessDenied DescribeStacks denied ;;
        *) printf '%s\n' "$FIXTURE_STACK" ;;
      esac
      ;;
    "lambda get-function-configuration")
      if [[ "$6" == FunctionArn && "$FIXTURE_LAMBDA" == absent ]]; then
        fail ResourceNotFoundException GetFunctionConfiguration missing
      else
        printf '%s\n' "$FIXTURE_LAMBDA"
      fi
      ;;
    *) return 99 ;;
  esac
}
`;

const path = (name) => name.replaceAll("\\", "/");
const fixtureWriter = `
import hashlib, json, base64, sys, shutil
from pathlib import Path
from zipfile import ZipFile
temp, tag, commit, custom = sys.argv[1:]
base = Path(temp)
src = base / "source"
src.mkdir()
api = base / "deploy-artifact/candidate/packages/server/dist/aws-api"
web = base / "deploy-artifact/candidate/dist/ci-web"
api.mkdir(parents=True)
web.mkdir(parents=True)
with ZipFile(api / "api.zip", "w") as z:
    z.writestr("release.txt", f"app-{custom or tag}\\n")
with ZipFile(web / "web.zip", "w") as z:
    z.writestr("index.html", "Synthetic fixture")
a = hashlib.sha256((api / "api.zip").read_bytes()).digest()
b = hashlib.sha256((web / "web.zip").read_bytes()).hexdigest()
link = {"filename": "api.zip", "packageTag": "app-" + tag, "codeSha256": base64.b64encode(a).decode()}
(api / "api-manifest.json").write_text(json.dumps({**link, "commitSha": commit}))
(web / "web-manifest.json").write_text(json.dumps({"filename": "web.zip", "sha256": b, "commitSha": commit, "api": link}))
shutil.copyfile(api / "api.zip", src / "api.zip")
shutil.copyfile(web / "web.zip", src / "web.zip")
(src / "release.json").write_text(json.dumps({"artifactTag": tag, "commitSha": commit, "sha256": {"api.zip": a.hex(), "web.zip": b}}))
`;

async function removeFixture(target, parent) {
  const resolved = await realpath(target);
  assert.equal(dirname(resolved), await realpath(parent));
  await rm(resolved, { recursive: true, force: true });
}

async function run(job, idOrName, overrides = {}, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "deploy-dev-test-"));
  try {
    if (options.archives) {
      const prepared = spawnSync(
        "python",
        ["-I", "-c", fixtureWriter, directory, tag, commit, options.package || ""],
        { encoding: "utf8" },
      );
      assert.equal(prepared.status, 0, prepared.stderr);
      if (!options.keepCandidate) {
        await removeFixture(join(directory, "deploy-artifact"), directory);
      } else if (options.provideReceipt) {
        await writeFile(
          join(directory, "deploy-artifact/expected.json"),
          await readFile(join(directory, "source/release.json")),
        );
      }
    }
    await writeFile(join(directory, "calls"), "");
    await writeFile(join(directory, "outputs"), "");
    const summary = join(directory, "summary");
    await writeFile(summary, "");
    const launcher = join(directory, "run.sh");
    const selected = step(job, idOrName);
    await writeFile(launcher, mock + (options.script ?? selected.run));
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", path(launcher)], {
      cwd: repository,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        ...common,
        ARCHIVE_PATH: selected?.env?.ARCHIVE_PATH ?? "",
        RUNNER_TEMP: path(directory),
        GITHUB_OUTPUT: path(join(directory, "outputs")),
        GITHUB_STEP_SUMMARY: path(summary),
        ...overrides,
      },
    });
    const calls = (await readFile(join(directory, "calls"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((s) => s.split("\t").slice(0, -1));
    return {
      ...result,
      calls,
      outputs: await readFile(join(directory, "outputs"), "utf8"),
      summary: await readFile(summary, "utf8"),
      functionParameters: await readFile(join(directory, "api-parameters.json"), "utf8").catch(
        () => null,
      ),
      receipt: await readFile(join(directory, "deploy-artifact/expected.json"), "utf8").catch(
        () => null,
      ),
    };
  } finally {
    await removeFixture(directory, tmpdir());
  }
}

function stack(
  name,
  cfnRole,
  params,
  outputs,
  phaseTags = true,
  phase = "dev",
  stackAccount = account,
) {
  return JSON.stringify({
    Stacks: [
      {
        StackId: `arn:aws:cloudformation:${region}:${stackAccount}:stack/${name}/${keyId}`,
        StackName: name,
        RoleARN: cfnRole,
        StackStatus: "CREATE_COMPLETE",
        Tags: Object.entries({
          Owner: "eve",
          Service: "yomawari",
          ...(phaseTags ? { Phase: phase } : {}),
        }).map(([Key, Value]) => ({ Key, Value })),
        Parameters: Object.entries({ Phase: phase, ...params }).map(
          ([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue }),
        ),
        Outputs: Object.entries(outputs).map(([OutputKey, OutputValue]) => ({
          OutputKey,
          OutputValue,
        })),
      },
    ],
  });
}

test("sole manual entry locks the selected Phase and requires authorized parallel prerequisites", async () => {
  assert.equal(workflow.name, "Deploy");
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["phase", "release_tag"]);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.phase, {
    description: "Phase",
    type: "choice",
    options: ["dev", "prd"],
    default: "dev",
    required: true,
  });
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.match(workflow.concurrency.group, /inputs\.phase == 'dev' && 'dev-api-release-stage'/);
  assert.match(workflow.concurrency.group, /inputs\.phase == 'prd' && 'prd-api-release-stage'/);
  assert.match(workflow.concurrency.group, /format\('deploy-invalid-\{0\}', github\.run_id\)/);
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  assert.match(workflow.jobs.resolve.if, /1485596854.*24502478.*github\.ref_protected/);
  assert.equal(workflow.jobs.resolve.steps[0].id, "phase");
  assert.match(workflow.jobs.resolve.steps[1].uses, /^actions\/checkout@/);
  assert.equal(workflow.jobs.authorize.permissions?.["id-token"], undefined);
  assert.equal(workflow.jobs.authorize.needs, "resolve");
  for (const name of ["artifact", "foundation"])
    assert.deepEqual(workflow.jobs[name].needs, ["resolve", "authorize"]);
  assert.deepEqual(workflow.jobs.dynamodb.needs, [
    "resolve",
    "authorize",
    "artifact",
    "foundation",
  ]);
  assert.deepEqual(workflow.jobs.function.needs, [
    "resolve",
    "artifact",
    "dynamodb",
    "foundation",
    "cloudfront",
  ]);
  assert.equal(
    workflow.jobs.function.env.WS_API_ID,
    "${{ needs.cloudfront.outputs.active-websocket-api-id }}",
  );
  assert.equal(
    step("version", "verified").env.WS_API_ID,
    "${{ needs.function.outputs.websocket-api-id }}",
  );
  assert.deepEqual(workflow.jobs.version.needs, ["resolve", "artifact", "function"]);
  // With the default success condition, GitHub skips all three stack jobs if either prerequisite fails.
  for (const name of ["dynamodb", "function", "version"])
    assert.equal(workflow.jobs[name].if, undefined);
  assert.ok(Object.values(workflow.jobs).every((job) => job.concurrency === undefined));
  for (const name of ["authorize", "artifact", "dynamodb", "foundation", "function", "version"]) {
    const job = workflow.jobs[name];
    assert.equal(job.environment, "${{ needs.resolve.outputs.phase }}");
    assert.equal(job.env.PHASE, job.environment);
    assert.doesNotMatch(JSON.stringify(job), /inputs\.phase/);
    assert.equal(job.env.ACCOUNT, "${{ secrets.AWS_ACCOUNT_ID }}");
    assert.equal(job.env.DEPLOYER_ROLE, "${{ secrets.DEPLOYER_ROLE_ARN }}");
  }
  for (const [name, expectedDeployerAssumptions] of [
    ["artifact", 5],
    ["dynamodb", 1],
    ["foundation", 1],
    ["function", 1],
    ["version", 1],
  ]) {
    const credentials = workflow.jobs[name].steps.filter((s) =>
      s.uses?.startsWith("aws-actions/configure-aws-credentials@"),
    );
    const assumptions = credentials.map((s) => s.with["role-to-assume"]);
    assert.equal(
      assumptions.filter((roleArn) => roleArn === "${{ env.DEPLOYER_ROLE }}").length,
      expectedDeployerAssumptions,
    );
    for (const s of credentials.filter(
      (item) => item.with["role-to-assume"] !== "${{ env.DEPLOYER_ROLE }}",
    )) {
      assert.equal(name, "artifact");
      assert.equal(s.with["role-to-assume"], "${{ env.PUBLISHER_ROLE }}");
      assert.match(s.if, /^env\.PHASE == 'dev'/);
    }
  }
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /(?:RELEASE|INFRA)_DEPLOYER_ROLE_ARN|(?:release|infra)-deployer-role/,
  );
  for (const name of ["authorize", "artifact"]) {
    const { PUBLISHER_ROLE, SHARED_STACK } = workflow.jobs[name].env;
    assert.equal(
      PUBLISHER_ROLE,
      "${{ needs.resolve.outputs.phase == 'dev' && secrets.ARTIFACT_PUBLISHER_ROLE_ARN || '' }}",
    );
    assert.equal(SHARED_STACK, "${{ secrets.SHARED_S3_STACK_NAME }}");
  }
  for (const env of [workflow.jobs.authorize.env, step("foundation", "foundation").env]) {
    assert.equal(env.FOUNDATION_ROLE, "${{ secrets.FOUNDATION_CFN_ROLE_ARN }}");
  }
  for (const env of [workflow.jobs.authorize.env, step("function", "prepare").env]) {
    assert.equal(env.WEB_ORIGIN, "${{ vars.WEB_ORIGIN }}");
    assert.equal(env.EVE_CLIENT_ID, "${{ vars.EVE_SSO_CLIENT_ID }}");
  }
  assert.doesNotMatch(JSON.stringify(workflow), /config-key|(?:secrets|vars)(?:\[|\.(?:DEV|PRD)_)/);
  assert.equal(step("dynamodb", "apply").with.operation, undefined);
  assert.equal(step("function", "apply").with.operation, undefined);
  assert.equal(step("version", "apply").with.operation, "create");
  assert.equal(step("version", "apply").if, "steps.plan.outputs.create == 'true'");
  for (const file of [
    "deploy-dev",
    "prepare-dev-release-candidate",
    "rehearse-dev-snapshot",
    "release-candidate",
    "stage-api-release",
    "stage-dev-api-release",
  ]) {
    await assert.rejects(access(new URL(`../workflows/${file}.yml`, import.meta.url)), {
      code: "ENOENT",
    });
  }
  const artifact = workflow.jobs.artifact.steps;
  for (const [a, b] of [
    ["Download CI artifact", "Verify CI artifact"],
    ["Verify CI artifact", "put-api"],
    ["put-api", "confirm-api"],
    ["confirm-api", "Upload Web ZIP if absent"],
    ["Upload Web ZIP if absent", "bytes"],
    ["bytes", "Write receipt if absent"],
    ["Write receipt if absent", "Verify stored receipt"],
  ])
    assert.ok(artifact.indexOf(step("artifact", a)) < artifact.indexOf(step("artifact", b)));
  assert.ok(
    artifact
      .filter((s) => s.run?.includes("s3api put-object"))
      .every((s) =>
        s.if.startsWith("env.PHASE == 'dev' && steps.receipt.outputs.need-original == 'true'"),
      ),
  );
});

test(
  "offline AWS step simulations",
  {
    skip:
      process.platform === "win32" &&
      available.status !== 0 &&
      "requires Git Bash, jq, OpenSSL and Python",
  },
  async (t) => {
    assert.equal(available.status, 0);

    await t.test(
      "enum and selected Environment authorization fail closed before all AWS",
      async () => {
        for (const [request, accepted] of [
          ["dev", true],
          ["prd", true],
          ["", false],
          ["DEV", false],
          ["production", false],
        ]) {
          const result = await run("resolve", "phase", {
            REQUESTED_PHASE: request,
          });
          assert.equal(result.status === 0, accepted, result.stderr);
          assert.deepEqual(result.calls, []);
          assert.equal(result.outputs, accepted ? `phase=${request}\n` : "");
        }
        for (const phase of ["dev", "prd"]) {
          const targetAccount = phase === "dev" ? account : "210987654321";
          const exact = {
            PHASE: phase,
            ACCOUNT: targetAccount,
            SHARED_STACK: "example-common-artifacts",
            DEPLOYER_ROLE: role("deployer-role", phase, targetAccount),
            FOUNDATION_ROLE: role("example-foundation-cfn-role", phase, targetAccount),
            PUBLISHER_ROLE: phase === "dev" ? role("release-publisher-role") : "",
          };
          for (const [overrides, accepted] of [
            [exact, true],
            ...[
              "",
              role("deployer-role", phase === "dev" ? "prd" : "dev", targetAccount),
              role("deployer-role", phase, "999999999999"),
              role("release-publisher-role", phase, targetAccount),
              exact.FOUNDATION_ROLE,
              role("release-deployer-role", phase, targetAccount),
              role("infra-deployer-role", phase, targetAccount),
              exact.DEPLOYER_ROLE.replace(":role/", ":role/other/"),
            ].map((DEPLOYER_ROLE) => [{ ...exact, DEPLOYER_ROLE }, false]),
            [{ ...exact, ACCOUNT: "" }, false],
            [{ ...exact, PUBLISHER_ROLE: "" }, phase !== "dev"],
            [
              {
                ...exact,
                FOUNDATION_ROLE: role("example-foundation-cfn-role", phase, "999999999999"),
              },
              false,
            ],
          ]) {
            const result = await run("authorize", "settings", overrides);
            assert.equal(result.status === 0, accepted, result.stderr);
            assert.deepEqual(result.calls, []);
          }
        }
      },
    );

    await t.test("prd never produces the CI download or publication branch", async () => {
      for (const probe of ["present", "NoSuchKey", "AccessDenied", "403"]) {
        const result = await run(
          "artifact",
          "receipt",
          { PHASE: "prd", FIXTURE_PROBE: probe },
          { archives: true },
        );
        assert.equal(result.status === 0, probe === "present", result.stderr);
        assert.deepEqual(
          result.calls.map((args) => args[1]),
          ["get-object"],
        );
        if (probe === "present") assert.match(result.outputs, /need-original=false/);
        else assert.equal(result.outputs, "");
      }
      const candidate = step("artifact", "original");
      const download = step("artifact", "Download CI artifact");
      assert.match(candidate.if, /^env\.PHASE == 'dev' &&/);
      assert.match(download.if, /^env\.PHASE == 'dev' &&/);
      const prdReader = step("artifact", "Assume prd deployer");
      assert.equal(prdReader.if, "env.PHASE == 'prd'");
      assert.match(prdReader.with["role-to-assume"], /env\.DEPLOYER_ROLE/);
      for (const publish of workflow.jobs.artifact.steps.filter((s) =>
        s.with?.["role-to-assume"]?.includes("env.PUBLISHER_ROLE"),
      )) {
        assert.match(publish.if, /^env\.PHASE == 'dev'(?: &&|$)/);
      }
    });

    await t.test(
      "prd stack, functions, and numeric version use only its Phase/account bindings",
      async () => {
        const prod = "210987654321";
        const lambda = `arn:aws:lambda:${region}:${prod}:function:eve-yomawari-prd-api`;
        const table = "eve-yomawari-prd-table";
        const runtime = role("api-role", "prd", prod);
        const infra = role("infra-cfn-role", "prd", prod);
        const fnd = role("example-foundation-role", "prd", prod);
        const kms = `arn:aws:kms:${region}:${prod}:key/${keyId}`;
        const env = { PHASE: "prd", ACCOUNT: prod, TABLE: table, FOUNDATION_ROLE: fnd };
        const tableRead = await run("dynamodb", "table", env);
        assert.equal(tableRead.status, 0, tableRead.stderr);
        assert.equal(tableRead.calls[0][3], "eve-yomawari-prd-dynamodb-table");
        const foundation = await run("foundation", "foundation", {
          ...env,
          FIXTURE_KMS: stack(
            "eve-yomawari-prd-kms-key",
            fnd,
            {},
            { Phase: "prd", SessionRefreshTokenKeyArn: kms },
            true,
            "prd",
            prod,
          ),
          FIXTURE_RUNTIME: stack(
            "eve-yomawari-prd-iam-role-api",
            fnd,
            { SessionRefreshTokenKeyArn: kms },
            { Phase: "prd", ApiExecutionRoleArn: runtime },
            true,
            "prd",
            prod,
          ),
        });
        assert.equal(foundation.status, 0, foundation.stderr);
        const actual = {
          arn: lambda,
          role: runtime,
          state: "Active",
          update: "Successful",
          digest: syntheticDigest,
        };
        const existing = stack(
          "eve-yomawari-prd-lambda-function-api",
          infra,
          {},
          { Phase: "prd", ApiFunctionArn: lambda, ExpectedExecutionRoleArn: runtime },
          true,
          "prd",
          prod,
        );
        const functionResult = await run("function", "prepare", {
          ...env,
          FIXTURE_STACK: existing,
          FIXTURE_LAMBDA: JSON.stringify(actual),
        });
        assert.equal(functionResult.status, 0, functionResult.stderr);
        assert.equal(functionResult.calls[1][3], lambda);
        const wrongFunction = await run("function", "prepare", {
          ...env,
          FIXTURE_STACK: existing,
          FIXTURE_LAMBDA: JSON.stringify({ ...actual, arn: apiArn }),
        });
        assert.notEqual(wrongFunction.status, 0);
        const exactVersion = await run("version", "verified", {
          ...env,
          VERSION_OUTPUTS: JSON.stringify({ ...verOutput, ApiVersionArn: lambda + ":27" }),
          FIXTURE_LAMBDA: JSON.stringify({ ...actual, arn: lambda + ":27", version: "27" }),
        });
        assert.equal(exactVersion.status, 0, exactVersion.stderr);
        assert.deepEqual(exactVersion.calls[0].slice(2, 6), [
          "--function-name",
          lambda,
          "--qualifier",
          "27",
        ]);
      },
    );

    await t.test("existing durable receipt and matching ZIPs require no PUT", async () => {
      const prior = await run("artifact", "receipt", {}, { archives: true });
      assert.equal(prior.status, 0, prior.stderr);
      assert.match(prior.outputs, /need-original=false/);
      assert.equal(prior.calls.length, 1);
      const result = await run(
        "artifact",
        "bytes",
        {},
        { archives: true, keepCandidate: true, provideReceipt: true },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(
        result.calls.map((c) => c[1]),
        ["get-object", "get-object"],
      );
      assert.match(result.outputs, /api-code-sha256=/);
    });

    await t.test(
      "missing and unavailable receipt demand CI evidence; actual legacy ZIP refuses to publish",
      async () => {
        for (const status of ["NoSuchKey", "AccessDenied", "403"]) {
          const probe = await run(
            "artifact",
            "receipt",
            { FIXTURE_PROBE: status },
            { archives: true },
          );
          assert.equal(probe.status, 0, probe.stderr);
          assert.match(probe.outputs, /need-original=true/);
          assert.equal(probe.calls.length, 1);
          assert.equal(probe.receipt, null);
        }
        const invalid = await run(
          "artifact",
          "receipt",
          { FIXTURE_PROBE: "InternalError" },
          { archives: true },
        );
        assert.notEqual(invalid.status, 0);
        const verified = await run(
          "artifact",
          "Verify CI artifact",
          {},
          { archives: true, keepCandidate: true },
        );
        assert.equal(verified.status, 0, verified.stderr);
        assert.equal(JSON.parse(verified.receipt).artifactTag, tag);
        const legacy = await run(
          "artifact",
          "Verify CI artifact",
          {},
          { archives: true, keepCandidate: true, package: "v0.0.0-snapshot.42" },
        );
        assert.notEqual(legacy.status, 0);
        assert.deepEqual(legacy.calls, []);
        assert.equal(legacy.receipt, null);
      },
    );

    await t.test(
      "conditional 412 proceeds only to byte/receipt checks; 409, denied and ambiguous stop",
      async () => {
        for (const failure of [
          "success",
          "PreconditionFailed",
          "ConditionalRequestConflict",
          "AccessDenied",
          "ambiguous",
        ]) {
          const okay = ["success", "PreconditionFailed"].includes(failure);
          for (const name of ["put-api", "Write receipt if absent"]) {
            const result = await run(
              "artifact",
              name,
              { FIXTURE_PUT: failure },
              { archives: true, keepCandidate: true, provideReceipt: true },
            );
            assert.equal(result.status === 0, okay, result.stderr);
            assert.equal(result.calls.length, 1);
            for (const args of result.calls) {
              assert.deepEqual(args.slice(0, 2), ["s3api", "put-object"]);
              assert.equal(args[args.indexOf("--if-none-match") + 1], "*");
              assert.equal(args[args.indexOf("--expected-bucket-owner") + 1], account);
              const file = args[args.indexOf("--body") + 1];
              assert.ok(file.includes("deploy-artifact"));
              assert.match(args[args.indexOf("--checksum-sha256") + 1], /^[A-Za-z0-9+/]{43}=$/);
            }
          }
        }
        const mismatch = await run(
          "artifact",
          "bytes",
          { FIXTURE_CORRUPT: "api.zip" },
          { archives: true, keepCandidate: true, provideReceipt: true },
        );
        assert.notEqual(mismatch.status, 0);
        assert.equal(mismatch.outputs, "");
        const matching = await run(
          "artifact",
          "Verify stored receipt",
          {},
          { archives: true, keepCandidate: true, provideReceipt: true },
        );
        assert.equal(matching.status, 0, matching.stderr);
        const wrong = await run(
          "artifact",
          "Verify stored receipt",
          { FIXTURE_CORRUPT: "release.json" },
          { archives: true, keepCandidate: true, provideReceipt: true },
        );
        assert.notEqual(wrong.status, 0);
      },
    );

    await t.test("API collision proves matching bytes before any possible Web PUT", async () => {
      const putApi = step("artifact", "put-api");
      const verify = step("artifact", "confirm-api");
      const putWeb = step("artifact", "Upload Web ZIP if absent");
      assert.equal(verify.if, "env.PHASE == 'dev' && steps.put-api.outputs.collision == 'true'");
      assert.match(
        putWeb.if,
        /steps\.put-api\.outputs\.collision == 'false' \|\| steps\.confirm-api\.outcome == 'success'/,
      );
      assert.match(
        step("artifact", "Assume deployer on API conflict").with["role-to-assume"],
        /env\.DEPLOYER_ROLE/,
      );
      assert.match(
        step("artifact", "Resume publisher for Web ZIP").with["role-to-assume"],
        /env\.PUBLISHER_ROLE/,
      );
      assert.equal(putApi.run, putWeb.run);
      // Chain the real Bash bodies with the same success/collision conditions as the workflow.
      const script = `
put_api() {
${putApi.run}}
confirm_api() {
${verify.run}}
put_web() {
${putWeb.run}}
ARCHIVE_PATH=${putApi.env.ARCHIVE_PATH} put_api
if grep -qx 'collision=true' "$GITHUB_OUTPUT"; then
  confirm_api
fi
ARCHIVE_PATH=${putWeb.env.ARCHIVE_PATH} put_web
`;
      const options = { archives: true, keepCandidate: true, provideReceipt: true, script };
      const partial = { FIXTURE_PUT: "PreconditionFailed", FIXTURE_WEB_PUT: "success" };
      for (const override of [
        {},
        { FIXTURE_CORRUPT: "api.zip" },
        { FIXTURE_DENY_GET: "api.zip" },
      ]) {
        const result = await run("artifact", "put-api", { ...partial, ...override }, options);
        const accepted = Object.keys(override).length === 0;
        assert.equal(result.status === 0, accepted, result.stderr);
        assert.deepEqual(
          result.calls.map((args) => [args[1], args[args.indexOf("--key") + 1].split("/").at(-1)]),
          [
            ["put-object", "api.zip"],
            ["get-object", "api.zip"],
            ...(accepted ? [["put-object", "web.zip"]] : []),
          ],
        );
        assert.ok(
          result.calls.every(
            (args) => args[args.indexOf("--expected-bucket-owner") + 1] === account,
          ),
        );
      }
      const fresh = await run("artifact", "put-api", {}, options);
      assert.equal(fresh.status, 0, fresh.stderr);
      assert.deepEqual(
        fresh.calls.map((args) => args[1]),
        ["put-object", "put-object"],
      );
    });

    await t.test(
      "formal receipt must be published immutable and bind the original tag",
      async () => {
        const asset = { id: 42, name: "release.json", state: "uploaded", size: 123 };
        const formal = {
          tag_name: "v0.1.0",
          draft: false,
          immutable: true,
          published_at: "2026-01-01",
          assets: [asset],
        };
        for (const [metadata, success] of [
          [formal, true],
          [{ ...formal, immutable: false }, false],
          [{ ...formal, assets: [asset, asset] }, false],
        ]) {
          const result = await run(
            "artifact",
            "receipt",
            {
              PHASE: "prd",
              KIND: "formal",
              RELEASE_TAG: formal.tag_name,
              FIXTURE_RELEASE: JSON.stringify(metadata),
            },
            { archives: true },
          );
          assert.equal(result.status === 0, success, result.stderr);
          assert.ok(result.calls.every((call) => call[0] === "gh"));
          if (success) {
            assert.match(result.outputs, /need-original=false/);
            assert.match(result.outputs, /artifact-tag=v0.1.0-snapshot.42/);
          }
        }
      },
    );

    await t.test(
      "both Phases require exact original bytes and foundation evidence before stack jobs",
      async () => {
        for (const phase of ["dev", "prd"]) {
          const evidence = { archives: true, keepCandidate: true, provideReceipt: true };
          for (const [overrides, ok] of [
            [{}, true],
            [{ FIXTURE_CORRUPT: "api.zip" }, false],
            [{ FIXTURE_DENY_GET: "api.zip" }, false],
          ]) {
            const result = await run("artifact", "bytes", { PHASE: phase, ...overrides }, evidence);
            assert.equal(result.status === 0, ok, phase + ": " + result.stderr);
            assert.equal(result.outputs.includes("api-code-sha256="), ok);
            assert.ok(
              result.calls.every(
                ([service, command]) => service === "s3api" && command === "get-object",
              ),
            );
          }

          const expected = role("example-foundation-role", phase);
          const key = `arn:aws:kms:${region}:${account}:key/${keyId}`;
          const kms = stack(
            `eve-yomawari-${phase}-kms-key`,
            expected,
            {},
            { Phase: phase, SessionRefreshTokenKeyArn: key },
            true,
            phase,
          );
          const runtime = (bound) =>
            stack(
              `eve-yomawari-${phase}-iam-role-api`,
              bound,
              { SessionRefreshTokenKeyArn: key },
              { Phase: phase, ApiExecutionRoleArn: role("api-role", phase) },
              true,
              phase,
            );
          for (const [value, fallback, ok] of [
            [runtime(expected), "absent", true],
            [runtime(role("wrong-role", phase)), "absent", false],
            ["", "absent", false],
            ["", "denied", false],
          ]) {
            const result = await run("foundation", "foundation", {
              PHASE: phase,
              FOUNDATION_ROLE: expected,
              FIXTURE_KMS: kms,
              FIXTURE_RUNTIME: value,
              FIXTURE_STACK: fallback,
            });
            assert.equal(result.status === 0, ok, phase + ": " + result.stderr);
            assert.equal(result.outputs.includes(`key-id=${keyId}`), ok);
            assert.ok(
              result.calls.every(
                ([service, command]) =>
                  service === "cloudformation" && command === "describe-stacks",
              ),
            );
          }
        }
      },
    );

    await t.test("Function stack never accepts an overriding concurrency parameter", async () => {
      for (const phase of ["dev", "prd"]) {
        const name = `eve-yomawari-${phase}-api`;
        const arn = `arn:aws:lambda:${region}:${account}:function:${name}`;
        const runtime = role("api-role", phase);
        const physical = JSON.stringify({
          arn,
          update: "Successful",
          role: runtime,
          state: "Active",
        });
        const existing = (extra) =>
          stack(
            `eve-yomawari-${phase}-lambda-function-api`,
            role("infra-cfn-role", phase),
            extra,
            { Phase: phase, ApiFunctionArn: arn, ExpectedExecutionRoleArn: runtime },
            true,
            phase,
          );
        for (const [stackState, lambdaState, success] of [
          ["absent", "absent", true],
          [existing({}), physical, true],
          [existing({ ReservedConcurrentExecutions: "100" }), physical, true],
          [existing({}).replace("CREATE_COMPLETE", "CREATE_FAILED"), physical, false],
          [existing({}).replace("CREATE_COMPLETE", "UPDATE_IN_PROGRESS"), physical, false],
        ]) {
          const ws = phase === "dev" ? "d1e2v34567" : "p1r2d34567";
          const result = await run("function", "prepare", {
            PHASE: phase,
            WS_API_ID: ws,
            TABLE: `eve-yomawari-${phase}-table`,
            FIXTURE_STACK: stackState,
            FIXTURE_LAMBDA: lambdaState,
          });
          assert.equal(result.status === 0, success, phase + ": " + result.stderr);
          if (success) {
            const parameters = Object.fromEntries(
              JSON.parse(result.functionParameters).map(({ ParameterKey, ParameterValue }) => [
                ParameterKey,
                ParameterValue,
              ]),
            );
            assert.deepEqual(parameters, {
              Phase: phase,
              WebOrigin: common.WEB_ORIGIN,
              WebSocketApiId: ws,
              EveSsoClientId: common.EVE_CLIENT_ID,
              DynamoDbTableName: `eve-yomawari-${phase}-table`,
              SessionRefreshTokenKeyArn: `arn:aws:kms:${region}:${account}:key/${keyId}`,
              ArtifactsBucketName: bucket,
              ApiPackageS3Key: `yomawari/releases/${tag}/api.zip`,
            });
          } else {
            assert.equal(result.functionParameters, null);
            assert.equal(result.outputs, "");
          }
        }
      }
    });

    await t.test(
      "Function create/renew requires the exact binding and always matches loaded digest",
      async () => {
        const binding = {
          arn: apiArn,
          update: "Successful",
          role: role("api-role"),
          state: "Active",
          digest: syntheticDigest,
        };
        const existing = stack(functionStack, role("infra-cfn-role"), {}, apiOutput);
        for (const [overrides, success] of [
          [{ FIXTURE_LAMBDA: "absent" }, true],
          [{ FIXTURE_LAMBDA: JSON.stringify(binding) }, false],
          [{ FIXTURE_STACK: existing, FIXTURE_LAMBDA: JSON.stringify(binding) }, true],
          [
            {
              FIXTURE_STACK: existing.replace(role("infra-cfn-role"), role("release-cfn-role")),
              FIXTURE_LAMBDA: JSON.stringify(binding),
            },
            false,
          ],
          [{ FIXTURE_STACK: "denied" }, false],
          ...["Failed", "InProgress", null].map((update) => [
            { FIXTURE_STACK: existing, FIXTURE_LAMBDA: JSON.stringify({ ...binding, update }) },
            false,
          ]),
        ]) {
          const result = await run("function", "prepare", overrides);
          assert.equal(result.status === 0, success, result.stderr);
        }
        for (const modifier of [
          {},
          { digest: Buffer.alloc(32, 2).toString("base64") },
          { state: "Pending" },
          { envError: { ErrorCode: "KMSAccessDenied" } },
          { ws: "a1b2c3d4e5" },
          { update: "Failed" },
          { update: "InProgress" },
          { update: null },
        ]) {
          const result = await run("function", "configuration", {
            FIXTURE_LAMBDA: JSON.stringify({ ...binding, ...modifier }),
          });
          assert.equal(result.status === 0, Object.keys(modifier).length === 0, result.stderr);
        }
      },
    );

    await t.test("Version create-only, exact reuse and qualified byte verification", async () => {
      const existing = stack(
        versionStack,
        role("release-cfn-role"),
        { ReleaseTag: "app-" + tag, ApiPackageCodeSha256: syntheticDigest },
        verOutput,
        false,
      );
      const absent = await run("version", "plan");
      assert.equal(absent.status, 0, absent.stderr);
      assert.match(absent.outputs, /create=true/);
      const reuse = await run("version", "plan", {
        FIXTURE_STACK: existing,
      });
      assert.equal(reuse.status, 0, reuse.stderr);
      assert.match(reuse.outputs, /create=false/);
      const wrong = await run("version", "plan", {
        FIXTURE_STACK: existing.replace(syntheticDigest, "wrong"),
      });
      assert.notEqual(wrong.status, 0);
      const binding = {
        arn: apiArn + ":27",
        version: "27",
        role: role("api-role"),
        state: "Active",
        digest: syntheticDigest,
      };
      const result = await run("version", "verified", {
        FIXTURE_LAMBDA: JSON.stringify(binding),
      });
      assert.equal(result.status, 0, result.stderr);
      const ws = "a1b2c3d4e5";
      const active = await run("version", "verified", {
        WS_API_ID: ws,
        FIXTURE_LAMBDA: JSON.stringify({ ...binding, ws }),
      });
      assert.equal(active.status, 0, active.stderr);
      assert.deepEqual(result.calls[0].slice(0, 6), [
        "lambda",
        "get-function-configuration",
        "--function-name",
        apiArn,
        "--qualifier",
        "27",
      ]);
      for (const changed of [
        { FIXTURE_LAMBDA: JSON.stringify({ ...binding, digest: "wrong" }) },
        { WS_API_ID: "a1b2c3d4e5", FIXTURE_LAMBDA: JSON.stringify(binding) },
        {
          WS_API_ID: "a1b2c3d4e5",
          FIXTURE_LAMBDA: JSON.stringify({ ...binding, ws: "wrongphase" }),
        },
        {
          FIXTURE_LAMBDA: JSON.stringify({
            ...binding,
            envError: { ErrorCode: "AccessDeniedException" },
          }),
        },
        { VERSION_OUTPUTS: JSON.stringify({ ...verOutput, ApiVersionNumber: "alias" }) },
      ]) {
        const rejected = await run("version", "verified", changed);
        assert.notEqual(rejected.status, 0);
        assert.equal(rejected.summary, "");
      }
    });
  },
);

test("Deploy applies the retained private Feed ledger to the same Phase without scheduling reads", () => {
  const table = step("dynamodb", "apply");
  const feed = workflow.jobs.dynamodb.steps.find((item) => item.name === "Apply Feed state");
  assert.equal(feed.uses, table.uses);
  for (const key of ["region", "role-arn", "resource-types", "parameters-file", "create-tags"])
    assert.equal(feed.with[key], table.with[key]);
  assert.equal(feed.with.stack, "eve-yomawari-${{ env.PHASE }}-dynamodb-feed-state");
  assert.equal(feed.with["template-file"], "infra/ph/dynamodb-feed-state.template.yaml");
  assert.equal(feed.with.operation, undefined);
});

test(
  "HTTP identity uses one entry point for create, approval wait, rerun, and update across both Phases",
  { skip: available.status !== 0 && "requires Git Bash, jq, openssl, and python" },
  async () => {
    const identity = workflow.jobs.http_identity;
    assert.equal(
      identity.steps.filter((s) => s.uses === "./.github/actions/apply-cloudformation-stack")
        .length,
      1,
    );
    const apply = step("http_identity", "identity");
    assert.equal(apply.with.operation, undefined);
    assert.equal(workflow.jobs.http.if, "needs.http_identity.outputs.approved == 'true'");
    assert.ok(workflow.jobs.cloudfront.if.includes("needs.http_identity.outputs.approved == 'true'"));

    const inspectScript = `
date() {
  if [[ "$2" == --date=* ]]; then command date "$@"; else printf '%s\\n' '2026-12-21T03:30:00Z'; fi
}
aws() {
  printf '%s\\t' "$@" >>"$RUNNER_TEMP/calls"
  printf '\\n' >>"$RUNNER_TEMP/calls"
  if [[ "$1 $2" != "cloudformation describe-stacks" ]]; then return 99; fi
  if [[ "$4" == "eve-yomawari-$PHASE-iam-role-infrastructure" ]]; then
    printf '%s\\n' "$FIXTURE_INFRA_STACK"; return
  fi
  if [[ "$4" == "eve-yomawari-$PHASE-apigateway-http" ]]; then
    case "$FIXTURE_HTTP_STACK" in
      absent) fail ValidationError DescribeStacks "Stack with id $4 does not exist" ;;
      denied) fail AccessDenied DescribeStacks denied ;;
      *) printf '%s\\n' "$FIXTURE_HTTP_STACK" ;;
    esac
    return
  fi
  return 99
}
${step("http_identity", "state").run}
`;

    for (const phase of ["dev", "prd"]) {
      const apiId = "a1b2c3d4e5";
      const otherId = "z9y8x7w6v5";
      const domain = `${apiId}.execute-api.${region}.amazonaws.com`;
      const infraStack = (outputs) =>
        stack(`eve-yomawari-${phase}-iam-role-infrastructure`, role("infra-cfn-role", phase), {}, outputs, true, phase);
      const httpStack = (id = apiId, phaseTags = true) =>
        stack(
          `eve-yomawari-${phase}-apigateway-http`,
          role("infra-cfn-role", phase),
          {},
          { HttpApiId: id, HttpApiOriginDomainName: `${id}.execute-api.${region}.amazonaws.com` },
          phaseTags,
          phase,
        );
      const parseOutputs = (raw) =>
        Object.fromEntries(
          raw
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => {
              const index = line.indexOf("=");
              return [line.slice(0, index), line.slice(index + 1)];
            }),
        );

      let createCount = 0;

      // 1. Not created yet + active lease -> create_pending (apply=true, createCount becomes 1)
      const initial = await run(
        "http_identity",
        "state",
        {
          PHASE: phase,
          FIXTURE_INFRA_STACK: infraStack({ HttpApiIdentityBootstrapExpiresAt: "2026-12-21T03:35:00Z" }),
          FIXTURE_HTTP_STACK: "absent",
        },
        { script: inspectScript },
      );
      assert.equal(initial.status, 0, initial.stderr);
      const initialOut = parseOutputs(initial.outputs);
      assert.deepEqual(initialOut, {
        state: "create_pending",
        apply: "true",
        "api-id": "",
        "approved-id": "",
      });
      if (initialOut.apply === "true") createCount += 1;

      const verifyInitial = await run("http_identity", "verify", {
        PHASE: phase,
        MODE: initialOut.state,
        KNOWN_API_ID: initialOut["api-id"],
        APPROVED_ID: initialOut["approved-id"],
        STACK_OUTPUTS: JSON.stringify({ HttpApiId: apiId, HttpApiOriginDomainName: domain }),
      });
      assert.equal(verifyInitial.status, 0, verifyInitial.stderr);
      assert.deepEqual(parseOutputs(verifyInitial.outputs), {
        state: "pending_approval",
        approved: "false",
        id: "",
        domain: "",
      });
      assert.match(verifyInitial.summary, new RegExp(`Prepared ${phase} HTTP API \`${apiId}\``));

      // 2. Rerun while waiting for approval -> pending_approval (apply=false, no second create!)
      const waiting = await run(
        "http_identity",
        "state",
        {
          PHASE: phase,
          FIXTURE_INFRA_STACK: infraStack({ HttpApiIdentityBootstrapExpiresAt: "disabled" }),
          FIXTURE_HTTP_STACK: httpStack(apiId),
        },
        { script: inspectScript },
      );
      assert.equal(waiting.status, 0, waiting.stderr);
      const waitingOut = parseOutputs(waiting.outputs);
      assert.deepEqual(waitingOut, {
        state: "pending_approval",
        apply: "false",
        "api-id": apiId,
        "approved-id": "",
      });
      if (waitingOut.apply === "true") createCount += 1;
      assert.equal(createCount, 1, "initial create + approval-wait rerun must create the API once");

      const verifyWaiting = await run("http_identity", "verify", {
        PHASE: phase,
        MODE: waitingOut.state,
        KNOWN_API_ID: waitingOut["api-id"],
        APPROVED_ID: waitingOut["approved-id"],
        STACK_OUTPUTS: "",
      });
      assert.equal(verifyWaiting.status, 0, verifyWaiting.stderr);
      assert.deepEqual(parseOutputs(verifyWaiting.outputs), {
        state: "pending_approval",
        approved: "false",
        id: "",
        domain: "",
      });
      assert.match(verifyWaiting.summary, /waiting for owner approval/);

      // 3. Approved rerun -> approved (apply=true for normal update, outputs approved=true/id/domain)
      const approved = await run(
        "http_identity",
        "state",
        {
          PHASE: phase,
          FIXTURE_INFRA_STACK: infraStack({
            ManagedHttpApiId: apiId,
            HttpApiIdentityBootstrapExpiresAt: "disabled",
          }),
          FIXTURE_HTTP_STACK: httpStack(apiId),
        },
        { script: inspectScript },
      );
      assert.equal(approved.status, 0, approved.stderr);
      const approvedOut = parseOutputs(approved.outputs);
      assert.deepEqual(approvedOut, {
        state: "approved",
        apply: "true",
        "api-id": apiId,
        "approved-id": apiId,
      });

      const verifyApproved = await run("http_identity", "verify", {
        PHASE: phase,
        MODE: approvedOut.state,
        KNOWN_API_ID: approvedOut["api-id"],
        APPROVED_ID: approvedOut["approved-id"],
        STACK_OUTPUTS: JSON.stringify({ HttpApiId: apiId, HttpApiOriginDomainName: domain }),
      });
      assert.equal(verifyApproved.status, 0, verifyApproved.stderr);
      assert.deepEqual(parseOutputs(verifyApproved.outputs), {
        state: "approved",
        approved: "true",
        id: apiId,
        domain,
      });

      // 4. Error / stop cases distinguish mismatch, missing physical stack, unset, expired, invalid lease
      for (const [label, infraOutputs, httpFixture, expectedMessage] of [
        [
          "ID mismatch",
          { ManagedHttpApiId: otherId },
          httpStack(apiId),
          /HTTP API ID mismatch/,
        ],
        [
          "approved ID without physical stack",
          { ManagedHttpApiId: apiId, HttpApiIdentityBootstrapExpiresAt: "2026-12-21T03:35:00Z" },
          "absent",
          /Refusing to recreate automatically/,
        ],
        [
          "unset lease output",
          {},
          "absent",
          /unset or disabled/,
        ],
        [
          "disabled lease",
          { HttpApiIdentityBootstrapExpiresAt: "disabled" },
          "absent",
          /unset or disabled/,
        ],
        [
          "expired lease",
          { HttpApiIdentityBootstrapExpiresAt: "2026-12-21T03:30:00Z" },
          "absent",
          /has expired/,
        ],
        [
          "invalid lease format",
          { HttpApiIdentityBootstrapExpiresAt: "2026-12-21T03:35:00+00:00" },
          "absent",
          /canonical UTC timestamp/,
        ],
        [
          "denied describe-stacks",
          {},
          "denied",
          /Could not confirm HTTP API stack existence/,
        ],
        [
          "wrong stack tags",
          { ManagedHttpApiId: apiId },
          httpStack(apiId, false),
          /did not match/,
        ],
      ]) {
        const failed = await run(
          "http_identity",
          "state",
          {
            PHASE: phase,
            FIXTURE_INFRA_STACK: infraStack(infraOutputs),
            FIXTURE_HTTP_STACK: httpFixture,
          },
          { script: inspectScript },
        );
        assert.notEqual(failed.status, 0, `${phase} / ${label} must fail`);
        assert.equal(failed.outputs, "", `${phase} / ${label} must not emit outputs`);
        assert.match(failed.stderr, expectedMessage, `${phase} / ${label}`);
      }
    }
  },
);
