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
async function run(inputs = {}, mode = "success", error = "", stdout = "") {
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
      if [[ "$MODE" == fail ]]; then echo 'AccessDenied' >&2; return 1; fi
      if [[ "$MODE" == unchanged ]]; then
        [[ "$AWS_CLI_ERROR_FORMAT" == legacy ]] || return 99
        printf '%s' "$AWS_MOCK_ERROR" >&2
        printf '%s' "$AWS_MOCK_STDOUT"
        return 254
      fi
      printf '%s\\n' "$STACK_ID" ;;
    wait) [[ "$MODE" != waiter-fail ]] ;;
    describe-stacks) cat result.json ;;
    *) return 99 ;;
  esac
}
${action.runs.steps[0].run}`;
    await writeFile(join(directory, "run.sh"), script);
    await writeFile(join(directory, "parameters.json"), "[]");
    await writeFile(join(directory, "template.yaml"), "Resources: {}\n");
    await writeFile(join(directory, "calls"), "");
    await writeFile(join(directory, "outputs"), "");
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify({
        Stacks: [
          {
            StackId: id,
            RoleARN: role,
            StackStatus: environment.OPERATION === "create" ? "CREATE_COMPLETE" : "UPDATE_COMPLETE",
            Outputs: [
              { OutputKey: "Phase", OutputValue: "dev" },
              { OutputKey: "Unrequested", OutputValue: "not-returned" },
            ],
          },
        ],
      }),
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
        STACK_ID: id,
      },
    });
    const calls = (await readFile(join(directory, "calls"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\0").slice(0, -1));
    return { ...result, calls, outputs: await readFile(join(directory, "outputs"), "utf8") };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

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
    file: "deploy-dev",
    job: "deploy",
    step: "Verify the dev table stack or confirm that it is absent",
    role: "infra",
    session: "infra",
  },
  {
    file: "stage-api-release",
    job: "stage",
    step: "Verify the existing function, no-live-traffic boundary, and version availability",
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
        EXPECTED_AWS_ACCOUNT_ID: "123456789012",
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
        result.status === 0 && workflow.job === "deploy"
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
      const step = document.jobs[workflow.job].steps.find(({ name }) => name === workflow.step);
      for (const framing of ["bare", "prefixed", "single-attempt"]) {
        await t.test(workflow.file + " accepts " + framing, async () => {
          const { status, stderr, calls, outputs } = await runPreflight(workflow, step, framing);
          assert.equal(status, 0, stderr);
          assert.equal(calls.trim().split("\n").length, workflow.job === "deploy" ? 2 : 6);
          if (workflow.job === "deploy") {
            assert.match(outputs, /^operation=create\nstack=eve-yomawari-dev-dynamodb-table\n/);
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
        ["unrelated stack", { DESCRIBE_ERROR: wrongStack }],
        ["access denied", { DESCRIBE_ERROR: denied }],
        ["ambiguous stderr", { DESCRIBE_ERROR: extraError }],
        ["contradictory stdout", { CONFLICTING_STDOUT: "describe-stacks" }],
        ...(workflow.job === "stage"
          ? [
              ["existing stack", { PRESENT: "describe-stacks" }],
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
            /could not confirm stack existence|blocks staging|Lambda (policy|URL) absence could not be verified/,
          );
        });
      }
    }
  },
);
