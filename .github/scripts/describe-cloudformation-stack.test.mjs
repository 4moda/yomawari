import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const actionDirectory = new URL("../actions/describe-cloudformation-stack/", import.meta.url);
const action = parse(await readFile(new URL("action.yml", actionDirectory), "utf8"));
const step = action.runs.steps[0];
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"], {
  encoding: "utf8",
  timeout: 10_000,
});
const name = "test-stack";
const account = "123456789012";
const region = "ap-northeast-1";
const uuid = "aaf549a0-a413-11df-adb3-5081b3858e83";
const id = "arn:aws:cloudformation:" + region + ":" + account + ":stack/" + name + "/" + uuid;
const privateValue = "unrequested-fixture-value";
const escapedValue = "value 雪\r\nanother-output=do not create this";
const fixture = {
  StackId: id,
  StackName: name,
  Parameters: [{ ParameterKey: "Unrequested", ParameterValue: privateValue }],
  Outputs: [
    { OutputKey: "Phase", OutputValue: "dev" },
    { OutputKey: "Escaped", OutputValue: escapedValue },
    { OutputKey: "Unrequested", OutputValue: privateValue },
  ],
};
const nativeCall = (target) => [
  "cloudformation",
  "describe-stacks",
  "--stack-name",
  target,
  "--region",
  region,
  "--output",
  "json",
  "--no-paginate",
  "--no-cli-pager",
  "--no-cli-auto-prompt",
];

// Execute the actual Action step, replacing AWS with one local fixture function.
async function run(overrides = {}, response = JSON.stringify({ Stacks: [fixture] }), fail = false) {
  const tmp = await mkdtemp(join(tmpdir(), "cfn-describe-"));
  try {
    const inputs = {
      stack: name,
      "account-id": account,
      region,
      "output-keys": '["Phase","Escaped"]',
      "optional-output-keys": "[]",
      ...overrides,
    };
    const inputEnv = Object.fromEntries(
      Object.entries(step.env).map(([name, expression]) => [
        name,
        inputs[expression.match(/^\$\{\{ inputs\.([a-z-]+) \}\}$/)[1]] ?? "",
      ]),
    );
    for (const [path, data] of Object.entries({ response, calls: "", outputs: "" })) {
      await writeFile(join(tmp, path), data);
    }
    const mock = [
      "aws() {",
      '  printf "%s\\0" "$@" >>calls',
      '  printf "\\n" >>calls',
      "  cat response",
      '  if [[ "$FAIL" == true ]]; then echo "unrequested-fixture-value" >&2; return 254; fi',
      "}",
    ].join("\n");
    const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", "-s"], {
      cwd: tmp,
      input: mock + "\n" + step.run,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        ...inputEnv,
        GITHUB_OUTPUT: "outputs",
        GITHUB_ACTION_PATH: fileURLToPath(actionDirectory),
        FAIL: String(fail),
      },
    });
    return {
      ...result,
      calls: (await readFile(join(tmp, "calls"), "utf8"))
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").slice(0, -1)),
      outputs: await readFile(join(tmp, "outputs"), "utf8"),
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

test(
  "read only explicitly selected CloudFormation Outputs",
  { skip: process.platform === "win32" && available.status !== 0 && "requires Git Bash and jq" },
  async (t) => {
    assert.equal(available.status, 0, "Bash and jq are required on the CI runner");
    for (const target of [name, id]) {
      await t.test(
        "read " + target + " with exactly one explicit DescribeStacks call",
        async () => {
          const result = await run({ stack: target });
          assert.equal(result.status, 0, result.stderr);
          assert.deepEqual(result.calls, [nativeCall(target)]);
          assert.equal(result.stdout, "");
          assert.equal(result.stderr, "");
          assert.match(result.outputs, /^stack-outputs=[^\n]+\n$/);
          assert.deepEqual(JSON.parse(result.outputs.slice("stack-outputs=".length)), {
            Phase: "dev",
            Escaped: escapedValue,
          });
          assert.ok(!result.outputs.includes(privateValue));
        },
      );
    }

    await t.test(
      "return empty string for absent optional-output-keys without failing",
      async () => {
        const result = await run({ "optional-output-keys": '["PhaseOpt"]' });
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.outputs.slice("stack-outputs=".length)), {
          Phase: "dev",
          Escaped: escapedValue,
          PhaseOpt: "",
        });
        const overlap = await run({ "optional-output-keys": '["Escaped"]' });
        assert.equal(overlap.status, 1);
        assert.deepEqual(overlap.calls, []);
      },
    );

    for (const invalid of [
      { stack: "" },
      { stack: "--debug" },
      { stack: id.replace(account, "000000000000") },
      { stack: id.replace(region, "us-east-1") },
      { stack: id.replace(uuid, "bad-stack-id") },
      { "account-id": "" },
      { region: "--debug" },
      { "output-keys": "" },
      { "output-keys": "[]" },
      { "output-keys": '["Phase","Phase"]' },
      { "output-keys": '["Phase","bad-key"]' },
      { "output-keys": '["Phase"] ["Escaped"]' },
    ]) {
      await t.test("reject invalid inputs before AWS: " + JSON.stringify(invalid), async () => {
        const result = await run(invalid);
        assert.equal(result.status, 1, result.stderr);
        assert.deepEqual(result.calls, []);
        assert.equal(result.outputs, "");
      });
    }

    const withStack = (stack) => JSON.stringify({ Stacks: [stack] });
    const failures = [
      ["unknown stack even if there is output", {}, withStack(fixture), true],
      ["invalid JSON", {}, "{" + privateValue],
      ["more than one JSON document", {}, withStack(fixture) + withStack(fixture)],
      ["empty stack result", {}, JSON.stringify({ Stacks: [] })],
      ["more than one stack", {}, JSON.stringify({ Stacks: [fixture, fixture] })],
      ["incomplete response", {}, JSON.stringify({ Stacks: [fixture], NextToken: "more" })],
      ["wrong returned name", {}, withStack({ ...fixture, StackName: "other" })],
      [
        "wrong returned account",
        {},
        withStack({ ...fixture, StackId: id.replace(account, "000000000000") }),
      ],
      [
        "wrong returned Region",
        {},
        withStack({ ...fixture, StackId: id.replace(region, "us-east-1") }),
      ],
      [
        "malformed returned stack ID",
        {},
        withStack({ ...fixture, StackId: id.replace(uuid, "-".repeat(36)) }),
      ],
      [
        "replacement stack when given an ARN",
        { stack: id },
        withStack({ ...fixture, StackId: id.replace(uuid, uuid.replace(/^a/, "b")) }),
      ],
      ["missing selected output", {}, withStack({ ...fixture, Outputs: [fixture.Outputs[0]] })],
      [
        "duplicate selected output",
        {},
        withStack({ ...fixture, Outputs: [...fixture.Outputs, fixture.Outputs[0]] }),
      ],
      [
        "non-string selected output",
        {},
        withStack({
          ...fixture,
          Outputs: [{ ...fixture.Outputs[0], OutputValue: 123 }, fixture.Outputs[1]],
        }),
      ],
    ];
    for (const [label, overrides, response, fail] of failures) {
      await t.test("reject " + label + " without exposing stack data", async () => {
        const result = await run(overrides, response, fail);
        assert.equal(result.status, 1);
        assert.deepEqual(result.calls, [nativeCall(overrides.stack ?? name)]);
        assert.equal(result.outputs, "");
        assert.equal(result.stdout, "");
        assert.match(
          result.stderr,
          /^Could not verify the specified CloudFormation stack and requested outputs\.\n$/,
        );
      });
    }
  },
);
