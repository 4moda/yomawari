import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const identity = workflow.jobs.websocket_identity;
const approvalStep = identity.steps.find((step) => step.id === "approval");
const stateStep = identity.steps.find((step) => step.id === "state");
const applyStep = identity.steps.find((step) => step.id === "identity");
const verifyStep = identity.steps.find((step) => step.id === "verify");

test("websocket_identity uses one entry point and reuses approval and phase-stack-evidence helpers", () => {
  assert.equal(identity.if, undefined);
  assert.deepEqual(identity.needs, ["resolve", "authorize", "admission"]);
  assert.deepEqual(Object.keys(identity.outputs), ["state", "approved", "id", "domain"]);
  assert.equal(approvalStep.with["optional-output-keys"], '["ManagedWebSocketApiId"]');
  assert.equal(
    identity.steps.filter((step) => step.uses === "./.github/actions/apply-cloudformation-stack")
      .length,
    1,
  );
  assert.equal(applyStep.with.operation, undefined);
  assert.equal(applyStep.with["keep-parameters"], '["DisableNativeEndpoint"]');
  assert.equal(workflow.jobs.websocket.if, "needs.websocket_identity.outputs.approved == 'true'");
});

const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, [
  "--noprofile",
  "--norc",
  "-c",
  "command -v jq && date -u --date=2026-12-21 +%s",
]);

function parseOutputs(raw) {
  return Object.fromEntries(
    raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
}

test(
  "websocket_identity handles unconfigured, create-once, approval wait, approved reuse, and ID mismatches",
  { skip: available.status !== 0 && "requires Git Bash, jq and GNU date" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ws-identity-"));
    const posix = (path) => path.replaceAll("\\", "/");
    const stateScript = join(dir, "state.sh");
    const verifyScript = join(dir, "verify.sh");
    await writeFile(
      stateScript,
      `
date() {
  if [[ "$2" == --date=* ]]; then command date "$@"; else printf '%s\\n' '2026-12-21T03:30:00Z'; fi
}
aws() {
  if [[ "$*" == *"apigateway-websocket"* ]]; then
    case "$FIXTURE_WS_STACK" in
      absent)
        printf 'An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id %s does not exist\\n' "eve-yomawari-$PHASE-apigateway-websocket" >&2
        return 255
        ;;
      denied)
        printf 'An error occurred (AccessDenied) when calling the DescribeStacks operation: denied\\n' >&2
        return 255
        ;;
      *)
        printf '%s\\n' "$FIXTURE_WS_STACK"
        return 0
        ;;
    esac
  fi
  return 99
}
${stateStep.run}
`,
    );
    await writeFile(verifyScript, verifyStep.run);

    async function runStep(script, env) {
      const attempt = await mkdtemp(join(dir, "case-"));
      const output = join(attempt, "outputs");
      const summary = join(attempt, "summary");
      const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", posix(script)], {
        encoding: "utf8",
        timeout: 10_000,
        env: {
          ...process.env,
          AWS_REGION: "ap-northeast-1",
          RUNNER_TEMP: posix(attempt),
          GITHUB_OUTPUT: posix(output),
          GITHUB_STEP_SUMMARY: posix(summary),
          ...env,
        },
      });
      return {
        status: result.status,
        stderr: result.stderr,
        outputs: parseOutputs(await readFile(output, "utf8").catch(() => "")),
        summary: await readFile(summary, "utf8").catch(() => ""),
      };
    }

    try {
      const apiId = "a1b2c3d4e5";
      const otherId = "z9y8x7w6v5";
      const account = "123456789012";
      const uuid = "11111111-1111-1111-1111-111111111111";
      for (const phase of ["dev", "prd"]) {
        const domain = `${apiId}.execute-api.ap-northeast-1.amazonaws.com`;
        const baseEnv = {
          PHASE: phase,
          ACCOUNT: account,
          DEPLOYER_ROLE: `arn:aws:iam::${account}:role/eve-yomawari-${phase}-deployer-role`,
        };
        const wsStack = (id = apiId, overrides = {}) =>
          JSON.stringify({
            Stacks: [
              {
                StackName: `eve-yomawari-${phase}-apigateway-websocket`,
                StackId: `arn:aws:cloudformation:ap-northeast-1:${account}:stack/eve-yomawari-${phase}-apigateway-websocket/${uuid}`,
                RoleARN: `arn:aws:iam::${account}:role/eve-yomawari-${phase}-infra-cfn-role`,
                StackStatus: "UPDATE_COMPLETE",
                Tags: [
                  { Key: "Owner", Value: "eve" },
                  { Key: "Service", Value: "yomawari" },
                  { Key: "Phase", Value: phase },
                ],
                Outputs: [
                  { OutputKey: "WebSocketApiId", OutputValue: id },
                  {
                    OutputKey: "WebSocketOriginDomainName",
                    OutputValue: `${id}.execute-api.ap-northeast-1.amazonaws.com`,
                  },
                ],
                ...overrides,
              },
            ],
          });

        // 1. Unconfigured (disabled) and expired leases stay HTTP-only without creating.
        for (const [expiry, expectedState, summaryMatch] of [
          ["disabled", "disabled", /keeping HTTP-only/],
          ["2026-12-21T03:30:00Z", "expired", /lease has expired/],
        ]) {
          const st = await runStep(stateScript, {
            ...baseEnv,
            PINNED_ID: "",
            EXPIRES_AT: expiry,
            APPROVED_ID: "",
            FIXTURE_WS_STACK: "absent",
          });
          assert.equal(st.status, 0, st.stderr);
          assert.deepEqual(st.outputs, { state: expectedState, apply: "false", "known-id": "" });
          const ver = await runStep(verifyScript, {
            ...baseEnv,
            MODE: st.outputs.state,
            KNOWN_ID: st.outputs["known-id"],
            RUNTIME_OUTPUTS: "",
            STACK_OUTPUTS: "",
          });
          assert.equal(ver.status, 0, ver.stderr);
          assert.deepEqual(ver.outputs, {
            state: expectedState,
            approved: "false",
            id: "",
            domain: "",
          });
          assert.match(ver.summary, summaryMatch);
        }

        // 2. Initial create -> waiting rerun (creates only once) -> approved reuse.
        let createCount = 0;
        const created = await runStep(stateScript, {
          ...baseEnv,
          PINNED_ID: "",
          EXPIRES_AT: "2026-12-21T03:35:00Z",
          APPROVED_ID: "",
          FIXTURE_WS_STACK: "absent",
        });
        assert.equal(created.status, 0, created.stderr);
        assert.deepEqual(created.outputs, {
          state: "create_pending",
          apply: "true",
          "known-id": "",
        });
        if (created.outputs.apply === "true") createCount += 1;

        const verCreated = await runStep(verifyScript, {
          ...baseEnv,
          MODE: created.outputs.state,
          KNOWN_ID: created.outputs["known-id"],
          RUNTIME_OUTPUTS: "",
          STACK_OUTPUTS: JSON.stringify({
            WebSocketApiId: apiId,
            WebSocketOriginDomainName: domain,
          }),
        });
        assert.equal(verCreated.status, 0, verCreated.stderr);
        assert.deepEqual(verCreated.outputs, {
          state: "pending_approval",
          approved: "false",
          id: "",
          domain: "",
        });

        const waiting = await runStep(stateScript, {
          ...baseEnv,
          PINNED_ID: "",
          EXPIRES_AT: "disabled",
          APPROVED_ID: "",
          FIXTURE_WS_STACK: wsStack(apiId),
        });
        assert.equal(waiting.status, 0, waiting.stderr);
        assert.deepEqual(waiting.outputs, {
          state: "pending_approval",
          apply: "false",
          "known-id": apiId,
        });
        if (waiting.outputs.apply === "true") createCount += 1;
        assert.equal(createCount, 1);

        const approved = await runStep(stateScript, {
          ...baseEnv,
          PINNED_ID: apiId,
          EXPIRES_AT: "disabled",
          APPROVED_ID: apiId,
          FIXTURE_WS_STACK: wsStack(apiId),
        });
        assert.equal(approved.status, 0, approved.stderr);
        assert.deepEqual(approved.outputs, {
          state: "approved",
          apply: "true",
          "known-id": apiId,
        });
        const verApproved = await runStep(verifyScript, {
          ...baseEnv,
          MODE: approved.outputs.state,
          KNOWN_ID: approved.outputs["known-id"],
          RUNTIME_OUTPUTS: JSON.stringify({ WebSocketApiId: apiId }),
          STACK_OUTPUTS: JSON.stringify({
            WebSocketApiId: apiId,
            WebSocketOriginDomainName: domain,
          }),
        });
        assert.equal(verApproved.status, 0, verApproved.stderr);
        assert.deepEqual(verApproved.outputs, {
          state: "approved",
          approved: "true",
          id: apiId,
          domain,
        });

        // 3. Mismatch, incomplete pin, wrong role/tags, missing physical stack, and invalid lease fail closed.
        for (const overrides of [
          { PINNED_ID: apiId, APPROVED_ID: "", FIXTURE_WS_STACK: wsStack(apiId) },
          { PINNED_ID: "", APPROVED_ID: apiId, FIXTURE_WS_STACK: wsStack(apiId) },
          { PINNED_ID: otherId, APPROVED_ID: apiId, FIXTURE_WS_STACK: wsStack(apiId) },
          { PINNED_ID: apiId, APPROVED_ID: otherId, FIXTURE_WS_STACK: wsStack(apiId) },
          {
            PINNED_ID: apiId,
            APPROVED_ID: apiId,
            FIXTURE_WS_STACK: wsStack(apiId, {
              RoleARN: `arn:aws:iam::${account}:role/eve-yomawari-${phase}-deployer-role`,
            }),
          },
          {
            PINNED_ID: apiId,
            APPROVED_ID: apiId,
            FIXTURE_WS_STACK: wsStack(apiId, {
              Tags: [
                { Key: "Owner", Value: "eve" },
                { Key: "Service", Value: "yomawari" },
                { Key: "Phase", Value: phase === "dev" ? "prd" : "dev" },
              ],
            }),
          },
          {
            PINNED_ID: apiId,
            APPROVED_ID: apiId,
            FIXTURE_WS_STACK: "absent",
            EXPIRES_AT: "2026-12-21T03:35:00Z",
          },
          {
            PINNED_ID: "",
            APPROVED_ID: "",
            FIXTURE_WS_STACK: "absent",
            EXPIRES_AT: "2026-12-21T03:35:00+00:00",
          },
          { PINNED_ID: "", APPROVED_ID: "", FIXTURE_WS_STACK: "denied" },
        ]) {
          const failed = await runStep(stateScript, {
            ...baseEnv,
            EXPIRES_AT: "disabled",
            ...overrides,
          });
          assert.notEqual(failed.status, 0, JSON.stringify(overrides));
          assert.deepEqual(failed.outputs, {});
        }

        const runtimeMismatch = await runStep(verifyScript, {
          ...baseEnv,
          MODE: "approved",
          KNOWN_ID: apiId,
          RUNTIME_OUTPUTS: JSON.stringify({ WebSocketApiId: otherId }),
          STACK_OUTPUTS: JSON.stringify({
            WebSocketApiId: apiId,
            WebSocketOriginDomainName: domain,
          }),
        });
        assert.notEqual(runtimeMismatch.status, 0);
        assert.deepEqual(runtimeMismatch.outputs, {});
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
