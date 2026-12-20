import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const action = parse(
  await readFile(
    new URL("../actions/apply-cloudformation-stack/action.yml", import.meta.url),
    "utf8",
  ),
);
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"], {
  encoding: "utf8",
  timeout: 10_000,
});
const role = "arn:aws:iam::123456789012:role/test-cfn";
const id = "arn:aws:cloudformation:ap-northeast-1:123456789012:stack/test-stack/abc-123";

// Run the actual action script. The shell function prevents any real AWS call.
async function run(inputs = {}, mode = "success") {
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
        echo 'An error occurred (ValidationError) when calling the UpdateStack operation: No updates are to be performed.' >&2
        return 1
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
        MODE: mode,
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
        for (const mode of operation === "update" ? ["success", "unchanged"] : ["success"]) {
          await t.test(
            `${named ? "named IAM" : "resource types"} ${operation} ${mode}`,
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
