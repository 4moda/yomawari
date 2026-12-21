import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const actionDirectory = new URL("../actions/apply-cloudformation-stack/", import.meta.url);
const action = parse(await readFile(new URL("action.yml", actionDirectory), "utf8"));
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"], {
  encoding: "utf8",
  timeout: 10_000,
});
const role = "arn:aws:iam::123456789012:role/test-cfn";
const id = "arn:aws:cloudformation:ap-northeast-1:123456789012:stack/test-stack/abc-123";
const noChange = "No updates are to be performed.";
const diagnostic = (operation, message, code = "ValidationError", framing = "bare") => {
  const prefix = `An error occurred (${code}) when calling the ${operation} operation`;
  if (framing === "bare") return `${prefix}: ${message}\n`;
  if (framing === "prefixed") return `\naws: [ERROR]: ${prefix}: ${message}\n`;
  return `\r\naws: [ERROR]: ${prefix} (reached max retries: 0): ${message}\r\n`;
};

// Run the actual action script. The shell function prevents any real AWS call.
async function run(inputs = {}, mode = "success", error = "", stdout = "", mocked = {}) {
  const directory = await mkdtemp(join(tmpdir(), "cfn-action-"));
  try {
    const environment = {};
    for (const [key, expression] of Object.entries(action.runs.steps[0].env)) {
      const input = expression.match(/^\$\{\{ inputs\.([a-z-]+) \}\}$/)[1];
      environment[key] = inputs[input] ?? action.inputs[input].default ?? "";
    }
    const script = `
aws() {
  printf '%s\\0' "$@" >>calls
  printf '\\n' >>calls
  case "$2" in
    create-stack|update-stack)
      local previous= arg
      for arg in "$@"; do
        if [[ "$previous" == --parameters ]]; then cat "\${arg#file://}" >sent.json; break; fi
        previous="$arg"
      done
      if [[ "$MODE" == fail ]]; then echo 'AccessDenied' >&2; return 1; fi
      if [[ "$MODE" == unchanged ]]; then
        [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
        printf '%s' "$AWS_MOCK_ERROR" >&2
        printf '%s' "$AWS_MOCK_STDOUT"
        return 254
      fi
      printf '%s\\n' "$STACK_ID" ;;
    wait) [[ "$MODE" != waiter-fail ]] ;;
    describe-stacks)
      if [[ "$4" == test-stack ]]; then
        [[ "$AWS_MAX_ATTEMPTS" == 1 && "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
        cat before.json
        printf '%s' "$BEFORE_ERROR" >&2
        return "$BEFORE_STATUS"
      fi
      cat result.json ;;
    *) return 99 ;;
  esac
}
${action.runs.steps[0].run}`;
    await writeFile(join(directory, "run.sh"), script);
    await writeFile(join(directory, "parameters.json"), JSON.stringify(mocked.parameters ?? []));
    if (!mocked.missingTemplate)
      await writeFile(join(directory, "template.yaml"), "Resources: {}\n");
    await writeFile(join(directory, "before.json"), mocked.before ?? "");
    await writeFile(join(directory, "calls"), "");
    await writeFile(join(directory, "outputs"), "");
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        mocked.final ?? {
          Stacks: [
            {
              StackId: id,
              RoleARN: role,
              StackStatus:
                environment.OPERATION === "create" ? "CREATE_COMPLETE" : "UPDATE_COMPLETE",
              Outputs: [
                { OutputKey: "Phase", OutputValue: "dev" },
                { OutputKey: "Unrequested", OutputValue: "not-returned" },
              ],
            },
          ],
        },
      ),
    );
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", "run.sh"], {
      cwd: directory,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        ...environment,
        PARAMETERS_FILE: "parameters.json",
        TEMPLATE_FILE: "template.yaml",
        RUNNER_TEMP: ".",
        GITHUB_OUTPUT: "outputs",
        GITHUB_ACTION_PATH: fileURLToPath(actionDirectory),
        MODE: mode,
        AWS_MOCK_ERROR: error,
        AWS_MOCK_STDOUT: stdout,
        STACK_ID: mocked.id ?? id,
        BEFORE_ERROR: mocked.beforeError ?? "",
        BEFORE_STATUS: String(mocked.beforeStatus ?? 0),
      },
    });
    const calls = (await readFile(join(directory, "calls"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\0").slice(0, -1));
    const sent = await readFile(join(directory, "sent.json"), "utf8").catch(() => null);
    return {
      ...result,
      calls,
      outputs: await readFile(join(directory, "outputs"), "utf8"),
      parameters: sent && JSON.parse(sent),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test(
  "automatic CloudFormation apply preserves only named existing parameters on update",
  { skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const id =
      "arn:aws:cloudformation:ap-northeast-1:123456789012:stack/test-stack/11111111-2222-3333-4444-555555555555";
    const inputs = {
      stack: "test-stack",
      region: "ap-northeast-1",
      "role-arn": role,
      "resource-types": '["AWS::CloudFront::Distribution"]',
      "keep-parameters": '["TestFeature","NewFeature"]',
    };
    const known = {
      StackName: inputs.stack,
      StackId: id,
      RoleARN: role,
      StackStatus: "UPDATE_COMPLETE",
      Parameters: [
        { ParameterKey: "TestFeature", ParameterValue: "true" },
        { ParameterKey: "UnrelatedFeature", ParameterValue: "true" },
      ],
    };
    const before = JSON.stringify({ Stacks: [known] });
    const update = { id, before, final: { Stacks: [known] } };
    const preserve = await run(inputs, "success", "", "", update);
    assert.equal(preserve.status, 0, preserve.stderr);
    assert.deepEqual(preserve.parameters, [
      { ParameterKey: "TestFeature", UsePreviousValue: true },
    ]);

    const explicit = [{ ParameterKey: "TestFeature", ParameterValue: "false" }];
    const override = await run(inputs, "success", "", "", { ...update, parameters: explicit });
    assert.equal(override.status, 0, override.stderr);
    assert.deepEqual(override.parameters, explicit);

    const create = await run(inputs, "success", "", "", {
      id,
      beforeStatus: 254,
      beforeError: diagnostic("DescribeStacks", "Stack with id test-stack does not exist"),
      final: { Stacks: [{ ...known, StackStatus: "CREATE_COMPLETE" }] },
    });
    assert.equal(create.status, 0, create.stderr);
    assert.deepEqual(create.parameters, []);

    for (const invalid of [
      { "keep-parameters": '["TestFeature","TestFeature"]' },
      { "keep-parameters": '["bad key"]' },
      { operation: "update", stack: id },
    ]) {
      const result = await run({ ...inputs, ...invalid });
      assert.notEqual(result.status, 0);
      assert.deepEqual(result.calls, []);
    }
  },
);

test(
  "native CloudFormation authorization modes",
  { skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash and jq" },
  async (t) => {
    assert.equal(available.status, 0, "Bash and jq are required on the CI runner");
    for (const named of [false, true]) {
      for (const operation of ["create", "update"]) {
        const framings =
          operation === "update" ? [null, "bare", "prefixed", "single-attempt"] : [null];
        for (const framing of framings) {
          const mode = framing ? "unchanged" : "success";
          await t.test(
            `${named ? "named IAM" : "resource types"} ${operation} ${mode}${framing ? ` (${framing})` : ""}`,
            async () => {
              const result = await run(
                {
                  operation,
                  stack: operation === "create" ? "test-stack" : id,
                  "role-arn": role,
                  "output-keys": '["Phase"]',
                  ...(named
                    ? { "named-iam": "true" }
                    : { "resource-types": '["AWS::DynamoDB::Table"]' }),
                },
                mode,
                framing ? diagnostic("UpdateStack", noChange, "ValidationError", framing) : "",
              );
              assert.equal(result.status, 0, result.stderr);
              const [mutation, ...reads] = result.calls;
              assert.deepEqual(mutation.slice(0, 2), ["cloudformation", `${operation}-stack`]);
              assert.equal(mutation[mutation.indexOf("--role-arn") + 1], role);
              assert.equal(mutation.includes("--capabilities"), named);
              assert.equal(mutation.includes("--resource-types"), !named);
              assert.equal(mutation.includes("CAPABILITY_NAMED_IAM"), named);
              assert.ok(!mutation.includes("--on-failure"));
              assert.ok(!mutation.includes("--disable-rollback"));
              assert.ok(result.calls.every((args) => !args.includes("--region")));
              assert.ok(
                reads.every(
                  (args) => !args.includes("--capabilities") && !args.includes("--resource-types"),
                ),
              );
              assert.equal(
                reads.some((args) => args[1] === "wait"),
                mode !== "unchanged",
              );
              assert.match(result.outputs, /stack-outputs=\{"Phase":"dev"\}/);
              assert.ok(!result.outputs.includes("Unrequested"));
              assert.match(
                result.outputs,
                new RegExp(
                  `outcome=${mode === "unchanged" ? mode : operation === "create" ? "created" : "updated"}`,
                ),
              );
            },
          );
        }
      }
    }
    await t.test("only a create with preservation enabled disables rollback", async () => {
      for (const [operation, preserve, disablesRollback] of [
        ["create", "true", true],
        ["create", "false", false],
        ["update", "true", false],
      ]) {
        const result = await run({
          operation,
          stack: operation === "create" ? "test-stack" : id,
          "role-arn": role,
          "resource-types": '["AWS::DynamoDB::Table"]',
          "preserve-failed-create": preserve,
        });
        assert.equal(result.status, 0, result.stderr);
        const [mutation] = result.calls;
        assert.equal(mutation[1], `${operation}-stack`);
        assert.equal(mutation.includes("--disable-rollback"), disablesRollback);
        assert.ok(
          !mutation.includes("--on-failure") && !mutation.includes("--no-disable-rollback"),
        );
      }
    });
    for (const invalid of [
      {},
      { "named-iam": "yes" },
      { "named-iam": "CAPABILITY_IAM" },
      { "resource-types": "[]" },
      { "resource-types": "null" },
      { "resource-types": '["*"]' },
      { "named-iam": "true", "resource-types": "[]" },
      { "named-iam": "true", "resource-types": '["AWS::IAM::Role"]' },
    ]) {
      await t.test(`reject ${JSON.stringify(invalid)} before AWS`, async () => {
        const result = await run({
          operation: "create",
          stack: "test-stack",
          "role-arn": role,
          ...invalid,
        });
        assert.notEqual(result.status, 0);
        assert.deepEqual(result.calls, []);
        assert.equal(result.outputs, "");
      });
    }
    const exactError = diagnostic("UpdateStack", noChange, "ValidationError", "prefixed");
    const rejectedDiagnostics = [
      ["wrong code", diagnostic("UpdateStack", noChange, "AccessDenied")],
      ["wrong operation", diagnostic("CreateStack", noChange)],
      ["inexact message", diagnostic("UpdateStack", `${noChange} Not the exact message.`)],
      [
        "arbitrary retry count",
        diagnostic("UpdateStack", noChange, "ValidationError", "single-attempt").replace(
          "retries: 0",
          "retries: 1",
        ),
      ],
      ["extra diagnostic", `${exactError}AccessDenied\n`],
      ["duplicate diagnostic", exactError + exactError],
      ["nonempty stdout", exactError, id],
    ];
    for (const [label, error, stdout] of rejectedDiagnostics) {
      await t.test(`update rejects ${label} without waiting or describing`, async () => {
        const result = await run(
          {
            operation: "update",
            stack: id,
            "role-arn": role,
            "resource-types": '["AWS::DynamoDB::Table"]',
          },
          "unchanged",
          error,
          stdout,
        );
        assert.notEqual(result.status, 0);
        assert.deepEqual(
          result.calls.map((args) => args[1]),
          ["update-stack"],
        );
        assert.equal(result.outputs, "");
      });
    }
    await t.test("create cannot consume the exact UpdateStack no-change diagnostic", async () => {
      const result = await run(
        { operation: "create", stack: "test-stack", "role-arn": role, "named-iam": "true" },
        "unchanged",
        exactError,
      );
      assert.notEqual(result.status, 0);
      assert.deepEqual(
        result.calls.map((args) => args[1]),
        ["create-stack"],
      );
      assert.equal(result.outputs, "");
    });
    for (const mode of ["fail", "waiter-fail"]) {
      await t.test(`named IAM ${mode} stops without outputs`, async () => {
        const result = await run(
          { operation: "create", stack: "test-stack", "role-arn": role, "named-iam": "true" },
          mode,
        );
        assert.notEqual(result.status, 0);
        assert.equal(result.calls.length, mode === "fail" ? 1 : 2);
        assert.equal(result.outputs, "");
      });
    }
  },
);

const repository = fileURLToPath(new URL("../../", import.meta.url));
const workflows = [
  {
    file: "deploy",
    job: "dynamodb",
    step: "table",
    role: "infra",
    session: "infra",
  },
  {
    file: "deploy",
    job: "artifact",
    step: "Check private API boundary",
    role: "release",
    session: "stage",
  },
];

async function runPreflight(workflow, step, framing, overrides) {
  const directory = await mkdtemp(join(tmpdir(), "cfn-preflight-"));
  try {
    const mock = [
      "aws() {",
      '  printf "%s %s %s\\n" "$1" "$2" "$4" >>"$RUNNER_TEMP/calls"',
      '  case "$2" in',
      '    get-caller-identity) printf "%s\\n" "$IDENTITY"; return 0 ;;',
      "    describe-stacks)",
      '      if [[ "$4" == eve-yomawari-dev-lambda-function-api ]]; then echo "{}"; return 0; fi',
      '      [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99',
      '      if [[ "$2" == "$PRESENT" ]]; then echo "{}"; return 0; fi',
      '      if [[ "$2" == "$CONFLICTING_STDOUT" ]]; then echo "{}"; fi',
      '      printf "%s" "${DESCRIBE_ERROR//%STACK%/$4}" >&2 ;;',
      "    get-policy|get-function-url-config)",
      '      [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99',
      '      if [[ "$2" == "$PRESENT" ]]; then echo "{}"; return 0; fi',
      '      if [[ "$2" == get-policy ]]; then printf "%s" "$POLICY_ERROR" >&2;',
      '      else printf "%s" "$URL_ERROR" >&2; fi ;;',
      "    *) return 99 ;;",
      "  esac",
      "  return 254",
      "}",
    ].join("\n");
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", "-s"], {
      cwd: repository,
      input: mock + "\n" + step.run,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        PHASE: "dev",
        AWS_REGION: "ap-northeast-1",
        GITHUB_RUN_ID: "42",
        ACCOUNT: "123456789012",
        ARTIFACT_TAG: "v0.1.0-snapshot.42",
        IDENTITY:
          "arn:aws:sts::123456789012:assumed-role/eve-yomawari-dev-" +
          workflow.role +
          "-deployer-role/yomawari-dev-" +
          workflow.session +
          "-42",
        DESCRIBE_ERROR: diagnostic(
          "DescribeStacks",
          "Stack with id %STACK% does not exist",
          "ValidationError",
          framing,
        ),
        POLICY_ERROR: diagnostic(
          "GetPolicy",
          "A policy was not found",
          "ResourceNotFoundException",
          framing,
        ),
        URL_ERROR: diagnostic(
          "GetFunctionUrlConfig",
          "A function URL was not found",
          "ResourceNotFoundException",
          framing,
        ),
        RUNNER_TEMP: directory,
        GITHUB_OUTPUT: join(directory, "outputs"),
        PRESENT: "",
        CONFLICTING_STDOUT: "",
        ...overrides,
      },
    });
    return {
      ...result,
      calls: await readFile(join(directory, "calls"), "utf8"),
      outputs:
        result.status === 0 && workflow.job === "dynamodb"
          ? await readFile(join(directory, "outputs"), "utf8")
          : "",
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test(
  "deployment preflights recognize only the expected native absence",
  { skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash and jq" },
  async (t) => {
    assert.equal(available.status, 0, "Bash and jq are required on the CI runner");
    for (const workflow of workflows) {
      const document = parse(
        await readFile(new URL("../workflows/" + workflow.file + ".yml", import.meta.url), "utf8"),
      );
      const step = document.jobs[workflow.job].steps.find(
        ({ id, name }) => (id ?? name) === workflow.step,
      );
      for (const framing of ["bare", "prefixed", "single-attempt"]) {
        await t.test(workflow.file + " accepts " + framing, async () => {
          const { status, stderr, calls, outputs } = await runPreflight(workflow, step, framing);
          assert.equal(status, 0, stderr);
          assert.equal(calls.trim().split("\n").length, workflow.job === "dynamodb" ? 1 : 2);
          if (workflow.job === "dynamodb") {
            assert.match(
              outputs,
              /^role=arn:aws:iam::123456789012:role\/eve-yomawari-dev-infra-cfn-role\n/,
            );
          }
        });
      }
      const wrongStack = diagnostic(
        "DescribeStacks",
        "Stack with id unrelated does not exist",
        "ValidationError",
        "prefixed",
      );
      const denied = diagnostic(
        "DescribeStacks",
        "Stack with id %STACK% does not exist",
        "AccessDenied",
        "prefixed",
      );
      const extraError =
        diagnostic("DescribeStacks", "Stack with id %STACK% does not exist") + denied;
      const cases = [
        ...(workflow.job === "dynamodb"
          ? [
              ["unrelated stack", { DESCRIBE_ERROR: wrongStack }],
              ["access denied", { DESCRIBE_ERROR: denied }],
              ["ambiguous stderr", { DESCRIBE_ERROR: extraError }],
              ["contradictory stdout", { CONFLICTING_STDOUT: "describe-stacks" }],
            ]
          : []),
        ...(workflow.job === "artifact"
          ? [
              ["existing Lambda policy", { PRESENT: "get-policy" }],
              ["existing Lambda URL", { PRESENT: "get-function-url-config" }],
              [
                "wrong Lambda operation",
                {
                  POLICY_ERROR: diagnostic(
                    "GetFunctionUrlConfig",
                    "Not found",
                    "ResourceNotFoundException",
                  ),
                },
              ],
              [
                "Lambda access denied",
                {
                  URL_ERROR: diagnostic(
                    "GetFunctionUrlConfig",
                    "Not found",
                    "AccessDeniedException",
                  ),
                },
              ],
              [
                "missing Lambda message",
                { POLICY_ERROR: diagnostic("GetPolicy", "", "ResourceNotFoundException") },
              ],
              [
                "Lambda extra line",
                {
                  URL_ERROR:
                    diagnostic(
                      "GetFunctionUrlConfig",
                      "Not found",
                      "ResourceNotFoundException",
                      "prefixed",
                    ) + "Additional error details:\n",
                },
              ],
            ]
          : []),
      ];
      for (const [label, overrides] of cases) {
        await t.test(workflow.file + " rejects " + label, async () => {
          const result = await runPreflight(workflow, step, "prefixed", overrides);
          assert.notEqual(result.status, 0);
          assert.match(
            result.stderr,
            /Could not confirm the exact Phase table stack|blocks private deployment/,
          );
        });
      }
    }
  },
);

const automaticRegion = "ap-northeast-1";
const automaticId = id.replace(/abc-123$/, "aaf549a0-a413-11df-adb3-5081b3858e83");
const expectedTag = { Key: "Owner", Value: "eve" };
const automaticInputs = {
  stack: "test-stack",
  region: automaticRegion,
  "role-arn": role,
  "resource-types": '["AWS::DynamoDB::Table"]',
  "create-tags": JSON.stringify([expectedTag]),
  "output-keys": '["Phase"]',
};
const automaticStack = {
  StackId: automaticId,
  StackName: "test-stack",
  RoleARN: role,
  StackStatus: "CREATE_COMPLETE",
  Tags: [expectedTag, { Key: "Extra", Value: "preserved" }],
  Outputs: [
    { OutputKey: "Phase", OutputValue: "dev" },
    { OutputKey: "Unrequested", OutputValue: "must-not-return" },
  ],
};
const rolledBackStack = { ...automaticStack, StackStatus: "UPDATE_ROLLBACK_COMPLETE" };
const absentError = diagnostic(
  "DescribeStacks",
  "Stack with id test-stack does not exist",
  "ValidationError",
  "single-attempt",
);
const describe = (stack) => JSON.stringify({ Stacks: [stack] });
const absentStack = { beforeStatus: 254, beforeError: absentError };

function applyAutomatically(inputs = {}, mocked = {}, mode = "success", error = "") {
  return run({ ...automaticInputs, ...inputs }, mode, error, "", {
    before: describe(automaticStack),
    final: { Stacks: [automaticStack] },
    id: automaticId,
    ...mocked,
  });
}

function verifyAutomatic(result, outcome, operation, expectedCalls) {
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    result.calls.map((args) => args[1]),
    expectedCalls,
  );
  assert.deepEqual(result.calls[0].slice(0, 6), [
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    "test-stack",
    "--region",
    automaticRegion,
  ]);
  assert.ok(result.calls[0].includes("--no-paginate"));
  for (const args of result.calls)
    assert.equal(args[args.indexOf("--region") + 1], automaticRegion);
  const mutation = result.calls[1];
  assert.equal(mutation[mutation.indexOf("--role-arn") + 1], role);
  assert.equal(
    mutation[mutation.indexOf("--stack-name") + 1],
    operation === "create" ? "test-stack" : automaticId,
  );
  assert.equal(result.calls.at(-1)[result.calls.at(-1).indexOf("--stack-name") + 1], automaticId);
  assert.match(result.outputs, new RegExp("^operation=" + operation + "\n"));
  assert.match(result.outputs, new RegExp("\noutcome=" + outcome + "\n"));
  assert.match(result.outputs, /stack-outputs=\{"Phase":"dev"\}/);
  assert.ok(!result.outputs.includes("Unrequested"));
  return mutation;
}

test(
  "omitted operation uses one explicit probe and then native stack operations",
  { skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash and jq" },
  async (t) => {
    assert.equal(available.status, 0, "Bash and jq are required on the CI runner");
    assert.equal(action.inputs.operation.required, false);
    assert.equal(action.inputs.operation.default, "");
    assert.ok(!Object.hasOwn(automaticInputs, "operation"));
    await t.test(
      "confirmed absence creates, then a repeated run updates and accepts native no change",
      async () => {
        const created = await applyAutomatically({}, { ...absentStack, before: "" });
        const create = verifyAutomatic(created, "created", "create", [
          "describe-stacks",
          "create-stack",
          "wait",
          "describe-stacks",
        ]);
        assert.ok(create.includes("--disable-rollback") && !create.includes("--on-failure"));
        assert.deepEqual(JSON.parse(create[create.indexOf("--tags") + 1]), [expectedTag]);
        const noOp = await applyAutomatically(
          {},
          {},
          "unchanged",
          diagnostic("UpdateStack", noChange, "ValidationError", "prefixed"),
        );
        const update = verifyAutomatic(noOp, "unchanged", "update", [
          "describe-stacks",
          "update-stack",
          "describe-stacks",
        ]);
        assert.ok(!update.includes("--tags") && !update.includes("--on-failure"));
        assert.ok(!update.includes("--disable-rollback"));
        assert.ok(update.includes("--resource-types") && !update.includes("--capabilities"));
      },
    );

    await t.test("verified existing stack updates with explicitly selected named IAM", async () => {
      const updated = await applyAutomatically(
        { "resource-types": "", "named-iam": "true" },
        { final: { Stacks: [{ ...automaticStack, StackStatus: "UPDATE_COMPLETE" }] } },
      );
      const update = verifyAutomatic(updated, "updated", "update", [
        "describe-stacks",
        "update-stack",
        "wait",
        "describe-stacks",
      ]);
      assert.equal(update[update.indexOf("--capabilities") + 1], "CAPABILITY_NAMED_IAM");
      assert.ok(!update.includes("--tags") && !update.includes("--resource-types"));
    });

    for (const [label, inputs, mock] of [
      ["unsupported literal reconcile operation", { operation: "reconcile" }],
      ["unsupported literal auto operation", { operation: "auto" }],
      ["missing region", { region: "" }],
      ["invalid region", { region: "--debug" }],
      ["ID instead of a name", { stack: automaticId }],
      ["invalid stack name", { stack: "--debug" }],
      ["invalid tag shape", { "create-tags": '[{"Key":"Owner"}]' }],
      ["duplicate tag keys", { "create-tags": JSON.stringify([expectedTag, expectedTag]) }],
      ["invalid failure setting", { "preserve-failed-create": "yes" }],
      ["both authorization modes", { "named-iam": "true" }],
      ["neither authorization mode", { "resource-types": "" }],
      ["missing template", {}, { missingTemplate: true }],
    ]) {
      await t.test("block " + label + " before AWS", async () => {
        const result = await applyAutomatically(inputs, mock);
        assert.equal(result.status, 1);
        assert.deepEqual(result.calls, []);
        assert.equal(result.outputs, "");
      });
    }

    const rejected = [
      [
        "wrong account",
        {
          before: describe({
            ...automaticStack,
            StackId: automaticId.replace("123456789012", "000000000000"),
          }),
        },
      ],
      [
        "wrong region",
        {
          before: describe({
            ...automaticStack,
            StackId: automaticId.replace(automaticRegion, "us-east-1"),
          }),
        },
      ],
      ["wrong name", { before: describe({ ...automaticStack, StackName: "other-stack" }) }],
      ["malformed identity", { before: describe({ ...automaticStack, StackId: id }) }],
      ["wrong role", { before: describe({ ...automaticStack, RoleARN: role + "-other" }) }],
      [
        "failed stack",
        { before: describe({ ...automaticStack, StackStatus: "ROLLBACK_COMPLETE" }) },
      ],
      [
        "rolling back",
        { before: describe({ ...automaticStack, StackStatus: "UPDATE_ROLLBACK_IN_PROGRESS" }) },
      ],
      [
        "failed initial creation",
        { before: describe({ ...automaticStack, StackStatus: "CREATE_FAILED" }) },
      ],
      [
        "failed update rollback",
        { before: describe({ ...automaticStack, StackStatus: "UPDATE_ROLLBACK_FAILED" }) },
      ],
      [
        "update rollback still cleaning up",
        {
          before: describe({
            ...automaticStack,
            StackStatus: "UPDATE_ROLLBACK_COMPLETE_CLEANUP_IN_PROGRESS",
          }),
        },
      ],
      [
        "completed rollback with a different role",
        { before: describe({ ...rolledBackStack, RoleARN: role + "-other" }) },
      ],
      [
        "completed rollback with different tags",
        { before: describe({ ...rolledBackStack, Tags: [{ ...expectedTag, Value: "other" }] }) },
      ],
      [
        "in-progress update",
        { before: describe({ ...automaticStack, StackStatus: "UPDATE_IN_PROGRESS" }) },
      ],
      [
        "mismatched tags",
        { before: describe({ ...automaticStack, Tags: [{ ...expectedTag, Value: "other" }] }) },
      ],
      [
        "ambiguous tags",
        { before: describe({ ...automaticStack, Tags: [expectedTag, expectedTag] }) },
      ],
      ["missing required tags", { before: describe({ ...automaticStack, Tags: [] }) }],
      ["empty response isn't absence", { before: '{"Stacks":[]}' }],
      [
        "more than one stack",
        { before: JSON.stringify({ Stacks: [automaticStack, automaticStack] }) },
      ],
      [
        "more than one JSON document",
        { before: describe(automaticStack) + describe(automaticStack) },
      ],
      ["malformed response", { before: "not-json" }],
      [
        "paged response",
        { before: JSON.stringify({ Stacks: [automaticStack], NextToken: "more" }) },
      ],
      [
        "denied read",
        {
          before: "",
          beforeStatus: 254,
          beforeError: diagnostic(
            "DescribeStacks",
            "Stack with id test-stack does not exist",
            "AccessDenied",
          ),
        },
      ],
      [
        "other stack's absence",
        {
          before: "",
          beforeStatus: 254,
          beforeError: absentError.replace("test-stack", "other-stack"),
        },
      ],
      ["contradictory stdout", { ...absentStack, before: describe(automaticStack) }],
      [
        "contradictory stderr",
        { ...absentStack, before: "", beforeError: absentError + "AccessDenied\n" },
      ],
      ["successful read with warning", { beforeError: "unexpected stderr\n" }],
    ];
    for (const [label, mocked] of rejected) {
      await t.test("stop without writing on " + label, async () => {
        const result = await applyAutomatically({}, mocked);
        assert.equal(result.status, 1);
        assert.deepEqual(
          result.calls.map((args) => args[1]),
          ["describe-stacks"],
        );
        assert.equal(result.outputs, "");
        assert.equal(result.stdout, "");
      });
    }

    await t.test("a rejected create does not fall back to update", async () => {
      const result = await applyAutomatically({}, { ...absentStack, before: "" }, "fail");
      assert.equal(result.status, 1);
      assert.deepEqual(
        result.calls.map((args) => args[1]),
        ["describe-stacks", "create-stack"],
      );
      assert.equal(result.outputs, "");
    });

    await t.test("a completed update rollback can be updated with the native waiter", async () => {
      const result = await applyAutomatically(
        {},
        {
          before: describe(rolledBackStack),
          final: { Stacks: [{ ...automaticStack, StackStatus: "UPDATE_COMPLETE" }] },
        },
      );
      verifyAutomatic(result, "updated", "update", [
        "describe-stacks",
        "update-stack",
        "wait",
        "describe-stacks",
      ]);
      assert.equal(result.calls[2][2], "stack-update-complete");
    });

    await t.test("native no change accepts a verified completed update rollback", async () => {
      const result = await applyAutomatically(
        {},
        { before: describe(rolledBackStack), final: { Stacks: [rolledBackStack] } },
        "unchanged",
        diagnostic("UpdateStack", noChange, "ValidationError", "single-attempt"),
      );
      verifyAutomatic(result, "unchanged", "update", [
        "describe-stacks",
        "update-stack",
        "describe-stacks",
      ]);
    });

    await t.test("a new update that rolls back still fails without outputs", async () => {
      for (const mode of ["waiter-fail", "success"]) {
        const result = await applyAutomatically(
          {},
          { before: describe(rolledBackStack), final: { Stacks: [rolledBackStack] } },
          mode,
        );
        assert.equal(result.status, 1);
        assert.deepEqual(
          result.calls.map((args) => args[1]),
          [
            "describe-stacks",
            "update-stack",
            "wait",
            ...(mode === "success" ? ["describe-stacks"] : []),
          ],
        );
        assert.equal(result.outputs, "");
      }
    });

    await t.test(
      "native no change still requires final identity, role, tags and outputs",
      async () => {
        for (const finalStack of [
          { ...rolledBackStack, StackId: automaticId + "2" },
          { ...rolledBackStack, StackName: "other-stack" },
          { ...rolledBackStack, RoleARN: role + "-other" },
          { ...rolledBackStack, Tags: [] },
          { ...rolledBackStack, Tags: [expectedTag, expectedTag] },
          { ...rolledBackStack, Outputs: [] },
        ]) {
          const result = await applyAutomatically(
            {},
            { before: describe(rolledBackStack), final: { Stacks: [finalStack] } },
            "unchanged",
            diagnostic("UpdateStack", noChange),
          );
          assert.equal(result.status, 1);
          assert.deepEqual(
            result.calls.map((args) => args[1]),
            ["describe-stacks", "update-stack", "describe-stacks"],
          );
          assert.equal(result.outputs, "");
        }
      },
    );
  },
);
