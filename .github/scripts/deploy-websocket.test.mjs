import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const ws = workflow.jobs.websocket;
async function template(name) {
  return parse(
    await readFile(new URL(`../../infra/ph/${name}.template.yaml`, import.meta.url), "utf8"),
    {
      logLevel: "silent",
    },
  );
}

test("WebSocket jobs depend on verified websocket_identity outputs and pass explicit parameters", async () => {
  assert.equal(ws.if, "needs.websocket_identity.outputs.approved == 'true'");
  assert.deepEqual(ws.needs, [
    "resolve",
    "authorize",
    "artifact",
    "admission",
    "dynamodb",
    "websocket_identity",
  ]);
  const ordered = ws.steps.filter((step) => step.uses?.startsWith("./.github/actions/"));
  assert.deepEqual(
    ordered.map((step) => step.with.stack),
    [
      "eve-yomawari-${{ env.PHASE }}-lambda-function-websocket",
      "eve-yomawari-${{ env.PHASE }}-apigateway-websocket-routes",
      "eve-yomawari-${{ env.PHASE }}-lambda-function-fanout",
    ],
  );
  const routesApply = ws.steps.find((step) => step.name === "Apply WebSocket routes");
  assert.equal(routesApply.with["parameters-file"], "${{ runner.temp }}/ws-routes.json");
  assert.equal(
    ws.steps.find((step) => step.name === "Apply fanout worker").with["keep-parameters"],
    '["EnableFanout"]',
  );

  const cf = await template("cloudfront-distribution");
  const config = cf.Resources.Distribution.Properties.DistributionConfig;
  const [, behaviors] = config.CacheBehaviors;
  const [, edge] = behaviors[0];
  assert.equal(edge.OriginRequestPolicyId, "WebSocketOriginRequestPolicyId");
  assert.equal(config.Origins.at(-1)[1].DomainName, "WebSocketOriginDomainName");
  assert.doesNotMatch(JSON.stringify(cf), /Fn::ImportValue/);
});

const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const jq = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"]);
const id = "a1b2c3d4e5";
const domain = `${id}.execute-api.ap-northeast-1.amazonaws.com`;

test("CloudFront activates WebSocket only after verified stage/policy and clears EnableWebSocket when detached", () => {
  const edge = workflow.jobs.cloudfront;
  const read = edge.steps.find((step) => step.id === "ws_policy");
  const verify = edge.steps.find((step) => step.name === "Verify protected WebSocket stage");
  const apply = edge.steps.find((step) => step.id === "apply");
  const origin = edge.steps.find((step) => step.id === "ws_origin");
  const transport = edge.steps.find((step) => step.id === "transport");
  assert.equal(
    read.if,
    "needs.websocket_identity.outputs.approved == 'true' && needs.websocket.result == 'success' && vars.WEB_DISTRIBUTION_ENABLED == 'true'",
  );
  assert.equal(verify.if, "steps.ws_policy.outcome == 'success'");
  assert.equal(verify.env.API_ID, "${{ needs.websocket_identity.outputs.id }}");
  assert.equal(verify.env.WS_DOMAIN, "${{ needs.websocket_identity.outputs.domain }}");
  assert.equal(apply.with["keep-parameters"], undefined);
  assert.ok(edge.steps.indexOf(read) < edge.steps.indexOf(verify));
  assert.ok(edge.steps.indexOf(verify) < edge.steps.indexOf(apply));
  assert.ok(edge.steps.indexOf(apply) < edge.steps.indexOf(origin));
  assert.ok(edge.steps.indexOf(origin) < edge.steps.indexOf(transport));
  assert.equal(edge.outputs["active-websocket-api-id"], "${{ steps.transport.outputs.api-id }}");
});

test(
  "CloudFront WebSocket parameters stay disabled until exact Phase stage, domain, and policy are verified",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "yomawari-websocket-edge-"));
    try {
      const verify = workflow.jobs.cloudfront.steps.find(
        (step) => step.name === "Verify protected WebSocket stage",
      );
      const file = join(directory, "run.sh");
      const params = join(directory, "web-parameters.json");
      const initial = [
        { ParameterKey: "HttpApiOriginDomainName", ParameterValue: "fixture" },
        { ParameterKey: "EnableWebSocket", ParameterValue: "false" },
        { ParameterKey: "WebSocketOriginDomainName", ParameterValue: "" },
        { ParameterKey: "WebSocketOriginRequestPolicyId", ParameterValue: "" },
      ];
      await writeFile(
        file,
        `aws() { [[ "$*" == "apigatewayv2 get-stage --api-id $API_ID --stage-name ws --output json" ]] && printf '%s\\n' "$FIXTURE"; }\n${verify.run}`,
      );
      const policyId = "172cab65-7dcb-4ed9-9a3e-2e43ab716122";
      for (const phase of ["dev", "prd"]) {
        const stage = {
          StageName: "ws",
          DeploymentId: "abc12",
          AutoDeploy: true,
          DefaultRouteSettings: { LoggingLevel: "OFF", DataTraceEnabled: false },
          Tags: { Owner: "eve", Service: "yomawari", Phase: phase },
        };
        const policy = JSON.stringify({ WebSocketOriginRequestPolicyId: policyId });
        async function run(overrides = {}) {
          await writeFile(params, JSON.stringify(initial));
          const result = spawnSync(
            bash,
            ["--noprofile", "--norc", "-eo", "pipefail", file.replaceAll("\\", "/")],
            {
              timeout: 10000,
              env: {
                ...process.env,
                PHASE: phase,
                AWS_REGION: "ap-northeast-1",
                API_ID: id,
                WS_DOMAIN: domain,
                POLICY_OUTPUTS: policy,
                FIXTURE: JSON.stringify(stage),
                RUNNER_TEMP: directory.replaceAll("\\", "/"),
                ...overrides,
              },
            },
          );
          return { status: result.status, parameters: JSON.parse(await readFile(params, "utf8")) };
        }
        assert.deepEqual(await run(), {
          status: 0,
          parameters: [
            { ParameterKey: "HttpApiOriginDomainName", ParameterValue: "fixture" },
            { ParameterKey: "EnableWebSocket", ParameterValue: "true" },
            { ParameterKey: "WebSocketOriginDomainName", ParameterValue: domain },
            { ParameterKey: "WebSocketOriginRequestPolicyId", ParameterValue: policyId },
          ],
        });
        for (const overrides of [
          { API_ID: "invalid" },
          { WS_DOMAIN: "wrong12345.execute-api.ap-northeast-1.amazonaws.com" },
          { POLICY_OUTPUTS: "" },
          { POLICY_OUTPUTS: '{"WebSocketOriginRequestPolicyId":"wrong"}' },
          { POLICY_OUTPUTS: `${policy}\n${policy}` },
          { FIXTURE: "{}" },
          { FIXTURE: JSON.stringify({ ...stage, Tags: { ...stage.Tags, Phase: "other" } }) },
          { FIXTURE: JSON.stringify({ ...stage, AccessLogSettings: { Format: "query" } }) },
        ]) {
          const result = await run(overrides);
          assert.notEqual(result.status, 0, JSON.stringify(overrides));
          assert.deepEqual(result.parameters, initial);
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "both Phases prepare explicit routes, admission, and fanout parameters and validate the gateway",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-websocket-parameters-"));
    try {
      const prepare = ws.steps.find((step) => step.name === "Prepare WebSocket parameters");
      const check = ws.steps.find((step) => step.name === "Verify pinned WebSocket gateway");
      const prepScript = join(dir, "prep.sh");
      const checkScript = join(dir, "check.sh");
      await writeFile(prepScript, prepare.run);
      await writeFile(
        checkScript,
        `aws() { [[ "$*" == "apigatewayv2 get-api --api-id $EXPECTED_ID --output json" ]] && printf '%s\\n' "$FIXTURE"; }\n${check.run}`,
      );
      async function parameters(name) {
        const entries = JSON.parse(await readFile(join(dir, `ws-${name}.json`), "utf8"));
        return Object.fromEntries(
          entries.map(({ ParameterKey, ParameterValue }) => [ParameterKey, ParameterValue]),
        );
      }
      for (const phase of ["dev", "prd"]) {
        const account = phase === "dev" ? "123456789012" : "210987654321";
        const role = `arn:aws:iam::${account}:role/eve-yomawari-${phase}-deployer-role`;
        const digest = Buffer.alloc(32, 1).toString("base64");
        const prepRes = spawnSync(
          bash,
          ["--noprofile", "--norc", "-eo", "pipefail", prepScript.replaceAll("\\", "/")],
          {
            encoding: "utf8",
            timeout: 10_000,
            env: {
              ...process.env,
              AWS_REGION: "ap-northeast-1",
              RUNNER_TEMP: dir.replaceAll("\\", "/"),
              PHASE: phase,
              ACCOUNT: account,
              DEPLOYER_ROLE: role,
              EXPECTED_ID: id,
              EXPECTED_DOMAIN: domain,
              BUCKET: "fixture-bucket",
              TAG: "v0.1.0",
              DIGEST: digest,
            },
          },
        );
        assert.equal(prepRes.status, 0, prepRes.stderr);
        const common = {
          Phase: phase,
          ArtifactsBucketName: "fixture-bucket",
          ApiPackageS3Key: "yomawari/releases/v0.1.0/api.zip",
        };
        assert.deepEqual(await parameters("routes"), { Phase: phase, WebSocketApiId: id });
        assert.deepEqual(await parameters("admission"), { ...common, CodeSha256: digest });
        assert.deepEqual(await parameters("fanout"), { ...common, WebSocketApiId: id });

        const native = {
          ApiId: id,
          Name: `eve-yomawari-${phase}-apigateway-websocket`,
          ProtocolType: "WEBSOCKET",
          DisableExecuteApiEndpoint: true,
          Tags: { Owner: "eve", Service: "yomawari", Phase: phase },
        };
        for (const [fixture, ok] of [
          [native, true],
          [{ ...native, DisableExecuteApiEndpoint: false }, true],
          [{ ...native, ProtocolType: "HTTP" }, false],
          [{ ...native, Tags: { ...native.Tags, Phase: phase === "dev" ? "prd" : "dev" } }, false],
        ]) {
          const res = spawnSync(
            bash,
            ["--noprofile", "--norc", "-eo", "pipefail", checkScript.replaceAll("\\", "/")],
            {
              timeout: 10_000,
              env: {
                ...process.env,
                PHASE: phase,
                EXPECTED_ID: id,
                FIXTURE: JSON.stringify(fixture),
              },
            },
          );
          assert.equal(res.status === 0, ok);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "exchange, detach, mismatch stop, re-approval, resume, and rollback to previous config",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ws-exchange-"));
    const posix = (path) => path.replaceAll("\\", "/");
    const stateStep = workflow.jobs.websocket_identity.steps.find((s) => s.id === "state");
    const verifyStep = workflow.jobs.websocket_identity.steps.find((s) => s.id === "verify");
    const cfSettings = workflow.jobs.cloudfront.steps.find((s) => s.id === "settings");
    const cfVerify = workflow.jobs.cloudfront.steps.find(
      (s) => s.name === "Verify protected WebSocket stage",
    );

    const stateScript = join(dir, "state.sh");
    const verifyScript = join(dir, "verify.sh");
    const cfSettingsScript = join(dir, "cf-settings.sh");
    const cfVerifyScript = join(dir, "cf-verify.sh");

    await writeFile(
      stateScript,
      `
aws() {
  if [[ "$*" == *"iam-policy-websocket-infrastructure"* ]]; then printf '%s\\n' "$POLICY_ID"; return 0; fi
  if [[ "$*" == *"apigateway-websocket"* ]]; then printf '%s\\n' "$WS_STACK"; return 0; fi
  return 99
}
${stateStep.run}`,
    );
    await writeFile(verifyScript, verifyStep.run);
    await writeFile(cfSettingsScript, cfSettings.run);
    await writeFile(cfVerifyScript, `aws() { printf '%s\\n' "$STAGE_FIXTURE"; }\n${cfVerify.run}`);

    const parseOut = (raw) =>
      Object.fromEntries(
        raw
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => {
            const i = l.indexOf("=");
            return [l.slice(0, i), l.slice(i + 1)];
          }),
      );

    async function runIdentityAndEdge({ physId, envPin, policyPin, runtimePin }) {
      const attempt = await mkdtemp(join(dir, "step-"));
      const runBash = async (script, extraEnv) => {
        const out = join(attempt, "out");
        await writeFile(out, "");
        const res = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", posix(script)], {
          encoding: "utf8",
          timeout: 10_000,
          env: {
            ...process.env,
            AWS_REGION: "ap-northeast-1",
            PHASE: "dev",
            ACCOUNT: "123456789012",
            DEPLOYER_ROLE: "arn:aws:iam::123456789012:role/eve-yomawari-dev-deployer-role",
            RUNNER_TEMP: posix(attempt),
            GITHUB_OUTPUT: posix(out),
            GITHUB_STEP_SUMMARY: posix(join(attempt, "summary")),
            ...extraEnv,
          },
        });
        return {
          status: res.status,
          stderr: res.stderr,
          outputs: parseOut(await readFile(out, "utf8")),
        };
      };

      const physDomain = `${physId}.execute-api.ap-northeast-1.amazonaws.com`;
      const wsStack = JSON.stringify({
        Stacks: [
          {
            Outputs: [
              { OutputKey: "WebSocketApiId", OutputValue: physId },
              { OutputKey: "WebSocketOriginDomainName", OutputValue: physDomain },
            ],
          },
        ],
      });
      const st = await runBash(stateScript, {
        PINNED_ID: envPin,
        POLICY_ID: policyPin,
        EXPIRES_AT: "disabled",
        WS_STACK: wsStack,
      });
      if (st.status !== 0) return { approved: false, stopped: true };
      const ver = await runBash(verifyScript, {
        MODE: st.outputs.state,
        KNOWN_ID: st.outputs["known-id"],
        RUNTIME_OUTPUTS: runtimePin ? JSON.stringify({ WebSocketApiId: runtimePin }) : "",
        STACK_OUTPUTS:
          st.outputs.apply === "true"
            ? JSON.stringify({ WebSocketApiId: physId, WebSocketOriginDomainName: physDomain })
            : "",
      });
      if (ver.status !== 0) return { approved: false, stopped: true };

      const cfSet = await runBash(cfSettingsScript, {
        WEB_DOMAIN: "eve-common-web.s3.ap-northeast-1.amazonaws.com",
        HTTP_DOMAIN: "http123456.execute-api.ap-northeast-1.amazonaws.com",
        ENABLED: "true",
      });
      assert.equal(cfSet.status, 0, cfSet.stderr);

      const policyId = "172cab65-7dcb-4ed9-9a3e-2e43ab716122";
      if (ver.outputs.approved === "true") {
        const cfVer = await runBash(cfVerifyScript, {
          API_ID: ver.outputs.id,
          WS_DOMAIN: ver.outputs.domain,
          POLICY_OUTPUTS: JSON.stringify({ WebSocketOriginRequestPolicyId: policyId }),
          STAGE_FIXTURE: JSON.stringify({
            StageName: "ws",
            DeploymentId: "dep1",
            AutoDeploy: true,
            DefaultRouteSettings: { LoggingLevel: "OFF", DataTraceEnabled: false },
            Tags: { Owner: "eve", Service: "yomawari", Phase: "dev" },
          }),
        });
        assert.equal(cfVer.status, 0, cfVer.stderr);
      }
      const webParams = Object.fromEntries(
        JSON.parse(await readFile(join(attempt, "web-parameters.json"), "utf8")).map((p) => [
          p.ParameterKey,
          p.ParameterValue,
        ]),
      );
      return {
        approved: ver.outputs.approved === "true",
        stopped: false,
        id: ver.outputs.id,
        webParams,
      };
    }

    try {
      const oldId = "old1111111";
      const newId = "new2222222";

      // 1. Active old API
      const active = await runIdentityAndEdge({
        physId: oldId,
        envPin: oldId,
        policyPin: oldId,
        runtimePin: oldId,
      });
      assert.equal(active.approved, true);
      assert.equal(active.id, oldId);
      assert.equal(active.webParams.EnableWebSocket, "true");
      assert.equal(
        active.webParams.WebSocketOriginDomainName,
        `${oldId}.execute-api.ap-northeast-1.amazonaws.com`,
      );

      // 2. Stop ticket issuance & detach CloudFront reference (unpin env + policy)
      const detached = await runIdentityAndEdge({
        physId: oldId,
        envPin: "",
        policyPin: "",
        runtimePin: oldId,
      });
      assert.equal(detached.stopped, false);
      assert.equal(detached.approved, false);
      assert.equal(detached.id, "");
      assert.equal(detached.webParams.EnableWebSocket, "false");
      assert.equal(detached.webParams.WebSocketOriginDomainName, "");
      assert.equal(detached.webParams.WebSocketOriginRequestPolicyId, "");

      // 3. Exchange mismatch: new physical API with old pin does NOT activate
      const mismatch = await runIdentityAndEdge({
        physId: newId,
        envPin: newId,
        policyPin: oldId,
        runtimePin: newId,
      });
      assert.equal(mismatch.stopped, true);
      assert.equal(mismatch.approved, false);

      const runtimeMismatch = await runIdentityAndEdge({
        physId: newId,
        envPin: newId,
        policyPin: newId,
        runtimePin: oldId,
      });
      assert.equal(runtimeMismatch.stopped, true);
      assert.equal(runtimeMismatch.approved, false);

      // 4. Re-approve & resume with new API
      const resumed = await runIdentityAndEdge({
        physId: newId,
        envPin: newId,
        policyPin: newId,
        runtimePin: newId,
      });
      assert.equal(resumed.approved, true);
      assert.equal(resumed.id, newId);
      assert.equal(resumed.webParams.EnableWebSocket, "true");
      assert.equal(
        resumed.webParams.WebSocketOriginDomainName,
        `${newId}.execute-api.ap-northeast-1.amazonaws.com`,
      );

      // 5. Rollback to previous API configuration
      const rolledBack = await runIdentityAndEdge({
        physId: oldId,
        envPin: oldId,
        policyPin: oldId,
        runtimePin: oldId,
      });
      assert.equal(rolledBack.approved, true);
      assert.equal(rolledBack.id, oldId);
      assert.equal(rolledBack.webParams.EnableWebSocket, "true");
      assert.equal(
        rolledBack.webParams.WebSocketOriginDomainName,
        `${oldId}.execute-api.ap-northeast-1.amazonaws.com`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "ticket activation requires the actual active deployment, including on a no-change retry",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ws-deployed-"));
    const script = join(dir, "check.sh").replaceAll("\\", "/");
    const output = join(dir, "outputs").replaceAll("\\", "/");
    const check = workflow.jobs.cloudfront.steps.find((step) => step.id === "transport");
    try {
      await writeFile(
        script,
        [
          "sleep() { :; }",
          'aws() { case "$*" in',
          '  "apigatewayv2 get-api --api-id $API_ID --output json") echo "$API";;',
          '  "cloudformation describe-stacks --stack-name $STACK --query Stacks[0].LastUpdatedTime --output text") echo "$SINCE";;',
          '  "apigatewayv2 get-stage --api-id $API_ID --stage-name ws --output json") echo "$STAGE";;',
          '  "apigatewayv2 get-deployment --api-id $API_ID --deployment-id abc123 --output json") echo "$DEPLOYMENT";;',
          "  *) return 99;; esac; }",
          check.run,
        ].join("\n"),
      );
      const live = {
        DeploymentId: "abc123",
        AutoDeployed: true,
        DeploymentStatus: "DEPLOYED",
        CreatedDate: "2026-12-21T03:01:00Z",
      };
      for (const [overrides, ok] of [
        [{}, true],
        [{ SINCE: "2026-12-21T03:03:00Z" }, false],
        [{ SINCE: "None" }, false],
        [{ CLOSED_DEPLOYMENT: "abc123" }, false],
        [{ DEPLOYMENT: JSON.stringify({ ...live, AutoDeployed: false }) }, false],
        [{ DEPLOYMENT: JSON.stringify({ ...live, DeploymentStatus: "PENDING" }) }, false],
        [{ DEPLOYMENT: JSON.stringify({ ...live, DeploymentId: "wrong" }) }, false],
        [
          { STAGE: JSON.stringify({ StageName: "ws", AutoDeploy: false, DeploymentId: "abc123" }) },
          false,
        ],
        [{ API: JSON.stringify({ ApiId: id, DisableExecuteApiEndpoint: true }) }, false],
        [{ OUTPUTS: JSON.stringify({ WebSocketApiId: "wrong" }) }, false],
      ]) {
        await writeFile(output, "");
        const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail", script], {
          encoding: "utf8",
          timeout: 30000,
          env: {
            ...process.env,
            API_ID: id,
            API: JSON.stringify({ ApiId: id, DisableExecuteApiEndpoint: false }),
            STAGE: JSON.stringify({ StageName: "ws", AutoDeploy: true, DeploymentId: "abc123" }),
            DEPLOYMENT: JSON.stringify(live),
            SINCE: "2026-12-21T03:00:00Z",
            STACK: "fixture",
            OUTPUTS: JSON.stringify({ WebSocketApiId: id }),
            GITHUB_OUTPUT: output,
            ...overrides,
          },
        });
        assert.equal(result.status === 0, ok, result.stderr);
        assert.equal((await readFile(output, "utf8")).trim(), ok ? "api-id=" + id : "");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
