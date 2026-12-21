import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const identity = workflow.jobs.websocket_identity;
const apply = identity.steps.find((step) => step.id === "identity");
const lease = identity.steps.find((step) => step.id === "lease");
const report = identity.steps.find((step) => step.name === "Report WebSocket API ID");

test("the existing Deploy only bootstraps an unpinned identity with the owner lease", () => {
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["phase", "release_tag"]);
  assert.equal(identity.if, "needs.authorize.outputs.websocket-api-id == ''");
  assert.equal(workflow.jobs.websocket.if, "needs.authorize.outputs.websocket-api-id != ''");
  assert.deepEqual(identity.needs, ["resolve", "authorize"]);
  assert.equal(identity.environment, "${{ needs.resolve.outputs.phase }}");
  assert.equal(identity.outputs, undefined);
  for (const name of [
    "artifact",
    "admission",
    "dynamodb",
    "function",
    "version",
    "http",
    "cloudfront",
  ]) {
    assert.ok(!workflow.jobs[name].needs.includes("websocket_identity"));
  }
  assert.deepEqual(identity.permissions, { contents: "read", "id-token": "write" });
  assert.deepEqual(identity.env, {
    PHASE: "${{ needs.resolve.outputs.phase }}",
    ACCOUNT: "${{ secrets.AWS_ACCOUNT_ID }}",
    DEPLOYER_ROLE: "${{ secrets.DEPLOYER_ROLE_ARN }}",
  });
  const approval = identity.steps.find((step) => step.id === "approval");
  assert.equal(approval.uses, "./.github/actions/describe-cloudformation-stack");
  assert.deepEqual(approval.with, {
    stack: "eve-yomawari-${{ env.PHASE }}-iam-policy-websocket-infrastructure",
    "account-id": "${{ env.ACCOUNT }}",
    region: "ap-northeast-1",
    "output-keys": '["WebSocketIdentityBootstrapExpiresAt"]',
  });
  assert.equal(approval["continue-on-error"], undefined);
  assert.equal(
    lease.env.EXPIRES_AT,
    "${{ fromJSON(steps.approval.outputs.stack-outputs).WebSocketIdentityBootstrapExpiresAt }}",
  );
  assert.equal(apply.if, "steps.lease.outputs.active == 'true'");
  assert.equal(apply.uses, "./.github/actions/apply-cloudformation-stack");
  assert.equal(identity.steps.filter((step) => step.uses === apply.uses).length, 1);
  assert.equal(apply.with.stack, "eve-yomawari-${{ env.PHASE }}-apigateway-websocket");
  assert.equal(
    apply.with["role-arn"],
    "arn:aws:iam::${{ env.ACCOUNT }}:role/eve-yomawari-${{ env.PHASE }}-infra-cfn-role",
  );
  assert.equal(apply.with["resource-types"], '["AWS::ApiGatewayV2::Api"]');
  assert.equal(apply.with["template-file"], "infra/ph/apigateway-websocket.template.yaml");
  assert.equal(apply.with.operation, undefined);
  // GitHub can evaluate step env before skipping it. Empty output must remain just a string.
  assert.equal(report.if, apply.if);
  assert.deepEqual(report.env, { STACK_OUTPUTS: "${{ steps.identity.outputs.stack-outputs }}" });
});

const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, [
  "--noprofile",
  "--norc",
  "-c",
  "command -v jq && date -u --date=2026-12-21 +%s",
]);

test(
  "both Phases prepare only the Phase parameter during an unexpired canonical lease",
  {
    skip: available.status !== 0 && "requires Git Bash, jq and GNU date",
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ws-lease-"));
    const script = join(dir, "run.sh");
    try {
      // Freeze only the current UTC time; parse the owner deadline with real GNU date.
      await writeFile(
        script,
        `date() {
  if [[ "$2" == --date=* ]]; then command date "$@"; else printf '%s\\n' '2026-12-21T03:30:00Z'; fi
}
${lease.run}`,
      );
      for (const phase of ["dev", "prd"]) {
        for (const [expiry, expected] of [
          ["disabled", "skip"],
          ["2026-12-21T03:29:59Z", "expired"],
          ["2026-12-21T03:30:00Z", "expired"],
          ["2026-12-21T03:35:00Z", "active"],
          ["2026-12-21T03:35:00+00:00", "invalid"],
          ["2026-12-21T03:35:00.000Z", "invalid"],
          ["2026-02-30T03:35:00Z", "invalid"],
          ["", "invalid"],
        ]) {
          const attempt = await mkdtemp(join(dir, "case-"));
          const output = join(attempt, "outputs");
          const summary = join(attempt, "summary");
          const posix = (path) => path.replaceAll("\\", "/");
          const result = spawnSync(
            bash,
            ["--noprofile", "--norc", "-eo", "pipefail", posix(script)],
            {
              encoding: "utf8",
              timeout: 10_000,
              env: {
                ...process.env,
                PHASE: phase,
                EXPIRES_AT: expiry,
                RUNNER_TEMP: posix(attempt),
                GITHUB_OUTPUT: posix(output),
                GITHUB_STEP_SUMMARY: posix(summary),
              },
            },
          );
          const parameters = await readFile(join(attempt, "ws-identity.json"), "utf8").catch(
            () => "",
          );
          const outputs = await readFile(output, "utf8").catch(() => "");
          const reported = await readFile(summary, "utf8").catch(() => "");
          assert.equal(result.status, expected === "invalid" ? 1 : 0, result.stderr);
          assert.equal(outputs.trim(), expected === "active" ? "active=true" : "");
          assert.equal(reported.includes("lease has expired"), expected === "expired");
          assert.deepEqual(
            parameters && JSON.parse(parameters),
            expected === "active" ? [{ ParameterKey: "Phase", ParameterValue: phase }] : "",
          );
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "an active identity report requires a matching ID and native host before writing any summary",
  { skip: available.status !== 0 && "requires Git Bash, jq and GNU date" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ws-report-"));
    try {
      const script = join(dir, "run.sh");
      const summary = join(dir, "summary");
      await writeFile(script, report.run);
      const id = "a1b2c3d4e5";
      const valid = {
        WebSocketApiId: id,
        WebSocketOriginDomainName: `${id}.execute-api.ap-northeast-1.amazonaws.com`,
      };
      for (const phase of ["dev", "prd"]) {
        for (const [outputs, success] of [
          ["", false],
          ["malformed", false],
          [`{}\n${JSON.stringify(valid)}`, false],
          [JSON.stringify({ ...valid, WebSocketApiId: 1234567890 }), false],
          [JSON.stringify({ ...valid, WebSocketOriginDomainName: "other.example" }), false],
          [JSON.stringify(valid), true],
        ]) {
          await writeFile(summary, "");
          const result = spawnSync(
            bash,
            ["--noprofile", "--norc", "-eo", "pipefail", script.replaceAll("\\", "/")],
            {
              encoding: "utf8",
              timeout: 10_000,
              env: {
                ...process.env,
                PHASE: phase,
                AWS_REGION: "ap-northeast-1",
                STACK_OUTPUTS: outputs,
                GITHUB_STEP_SUMMARY: summary.replaceAll("\\", "/"),
              },
            },
          );
          const reported = await readFile(summary, "utf8");
          if (success) {
            assert.equal(result.status, 0, result.stderr);
            assert.ok(reported.includes(`Prepared ${phase} WebSocket identity \`${id}\`.`));
          } else {
            assert.notEqual(result.status, 0);
            assert.equal(reported, "");
          }
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
