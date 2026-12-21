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
      logLevel: "silent", // Intrinsics remain their scalar/sequence values for these assertions.
    },
  );
}

test("WebSocket checks depend on the selected Environment pin, independently of HTTP/Web", () => {
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["phase", "release_tag"]);
  assert.equal(ws.if, "needs.authorize.outputs.websocket-api-id != ''");
  assert.deepEqual(ws.needs, ["resolve", "authorize", "artifact", "admission", "dynamodb"]);
  assert.equal(ws.environment, "${{ needs.resolve.outputs.phase }}");
  assert.deepEqual(ws.permissions, { contents: "read", "id-token": "write" });
  assert.equal(ws.env.DEPLOYER_ROLE, "${{ secrets.DEPLOYER_ROLE_ARN }}");
  assert.equal(workflow.jobs.authorize.env.WEBSOCKET_API_ID, "${{ vars.WEBSOCKET_API_ID }}");
  assert.equal(workflow.jobs.admission.steps.at(-1).env.WS_PACKAGE, `\${{ ${ws.if} }}`);
  assert.ok(!workflow.jobs.http.needs.includes("websocket"));
  assert.ok(!workflow.jobs.function.needs.includes("websocket"));
  assert.ok(!workflow.jobs.version.needs.includes("websocket"));
  assert.doesNotMatch(
    JSON.stringify(ws),
    /aws apigatewayv2 (update|create)|aws lambda invoke|secrets\..*proof/i,
  );
});

test("the verified artifact, native boundary reads and reusable stack steps remain visible", () => {
  assert.equal(ws.env.DIGEST, "${{ needs.artifact.outputs.api-code-sha256 }}");
  assert.equal(ws.env.TAG, "${{ needs.artifact.outputs.artifact-tag }}");
  const ordered = ws.steps.filter((step) => step.uses?.startsWith("./.github/actions/"));
  assert.deepEqual(
    ordered.map((step) => step.with.stack),
    [
      "eve-yomawari-${{ env.PHASE }}-apigateway-websocket",
      "eve-yomawari-${{ env.PHASE }}-iam-policy-websocket-infrastructure",
      "eve-yomawari-${{ env.PHASE }}-iam-role-websocket",
      "eve-yomawari-${{ env.PHASE }}-lambda-function-websocket",
      "eve-yomawari-${{ env.PHASE }}-apigateway-websocket-routes",
      "eve-yomawari-${{ env.PHASE }}-lambda-function-fanout",
    ],
  );
  for (const step of ordered.slice(3)) {
    assert.equal(step.uses, "./.github/actions/apply-cloudformation-stack");
    assert.equal(step.with.operation, undefined);
    assert.equal(
      step.with["role-arn"],
      "arn:aws:iam::${{ env.ACCOUNT }}:role/eve-yomawari-${{ env.PHASE }}-infra-cfn-role",
    );
  }
  assert.ok(
    ws.steps.findIndex((step) => step.name === "Verify pinned WebSocket gateway") <
      ws.steps.indexOf(ordered[3]),
  );
});

test("closed preparation does not start SQS polling", async () => {
  const fanout = await template("lambda-function-fanout");
  assert.equal(fanout.Parameters.EnableFanout.Default, "false");
  assert.deepEqual(fanout.Conditions.PollFanoutQueue, ["EnableFanout", "true"]);
  assert.deepEqual(fanout.Resources.FanoutConsumer.Properties.Enabled, [
    "PollFanoutQueue",
    true,
    false,
  ]);
  assert.deepEqual(fanout.Resources.FanoutConsumer.Properties.Tags, [
    { Key: "Owner", Value: "eve" },
    { Key: "Service", Value: "yomawari" },
    { Key: "Phase", Value: "Phase" },
  ]);
  assert.equal(fanout.Outputs.FanoutMappingUuid.Value, "FanoutConsumer");
  const apply = ws.steps.find((step) => step.name === "Apply fanout worker");
  assert.equal(apply.with["keep-parameters"], '["EnableFanout"]');
  assert.doesNotMatch(JSON.stringify(ws.steps.map((step) => step.run)), /EnableFanout/);
});

test("CloudFront has an optional exact /ws behavior and only forwards admission fields", async () => {
  const cf = await template("cloudfront-distribution");
  assert.equal(cf.Parameters.EnableWebSocket.Default, "false");
  const config = cf.Resources.Distribution.Properties.DistributionConfig;
  assert.equal(config.Logging, undefined);
  const [httpEnabled, behaviors, disabled] = config.CacheBehaviors;
  assert.equal(httpEnabled, "HasHttpApiOrigin");
  assert.equal(disabled, "AWS::NoValue");
  const [feature, edge, absent] = behaviors[0];
  assert.equal(feature, "HasWebSocketOrigin");
  assert.equal(absent, "AWS::NoValue");
  assert.equal(edge.PathPattern, "/ws");
  assert.equal(edge.TargetOriginId, "websocket");
  assert.equal(edge.ViewerProtocolPolicy, "https-only");
  assert.equal(edge.RealtimeLogConfigArn, undefined);
  assert.deepEqual(edge.AllowedMethods, ["GET", "HEAD"]);
  assert.equal(edge.CachePolicyId, "4135ea2d-6df8-44a3-9df3-4b5a84be39ad");
  assert.deepEqual(edge.FunctionAssociations, [
    {
      EventType: "viewer-request",
      FunctionARN:
        "arn:${AWS::Partition}:cloudfront::${AWS::AccountId}:function/eve-yomawari-${Phase}-api-viewer-gate",
    },
  ]);
  assert.equal(
    edge.OriginRequestPolicyId["Fn::ImportValue"],
    "eve-yomawari-${Phase}-websocket-origin-request-policy-id",
  );
  const [originCondition, origin] = config.Origins.at(-1);
  assert.equal(originCondition, feature);
  assert.equal(origin.Id, edge.TargetOriginId);
  assert.equal(origin.OriginPath, undefined);
  assert.equal(origin.OriginCustomHeaders, undefined);
  assert.equal(origin.CustomOriginConfig.OriginProtocolPolicy, "https-only");
  assert.deepEqual(origin.DomainName["Fn::Sub"], [
    "${WsApiId}.execute-api.${AWS::Region}.${AWS::URLSuffix}",
    { WsApiId: { "Fn::ImportValue": "eve-yomawari-${Phase}-websocket-api-id" } },
  ]);
  const policy = await template("cloudfront-websocket-origin-request-policy");
  const p = policy.Resources.WebSocketOriginRequestPolicy.Properties.OriginRequestPolicyConfig;
  assert.deepEqual(p.CookiesConfig, {
    CookieBehavior: "whitelist",
    Cookies: ["__Host-yomawari_session"],
  });
  assert.deepEqual(p.QueryStringsConfig, { QueryStringBehavior: "all" });
  assert.deepEqual(p.HeadersConfig, {
    HeaderBehavior: "whitelist",
    Headers: [
      "Origin",
      "Sec-WebSocket-Key",
      "Sec-WebSocket-Version",
      "Sec-WebSocket-Extensions",
      "Sec-WebSocket-Protocol",
    ],
  });
});

const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const jq = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"]);
const id = "a1b2c3d4e5";

test("only verified admission and edge can activate the protected origin before REST ticket publication", () => {
  const edge = workflow.jobs.cloudfront;
  const read = edge.steps.find((step) => step.id === "ws_policy");
  const verify = edge.steps.find((step) => step.name === "Verify protected WebSocket stage");
  const apply = edge.steps.find((step) => step.id === "apply");
  assert.equal(
    read.if,
    "needs.websocket.result == 'success' && vars.WEB_DISTRIBUTION_ENABLED == 'true'",
  );
  assert.equal(read["continue-on-error"], undefined);
  assert.equal(read.uses, "./.github/actions/describe-cloudformation-stack");
  assert.deepEqual(read.with, {
    stack: "eve-yomawari-${{ env.PHASE }}-cloudfront-websocket-origin-request-policy",
    "account-id": "${{ env.ACCOUNT }}",
    region: "ap-northeast-1",
    "output-keys": '["WebSocketOriginRequestPolicyId"]',
  });
  assert.equal(verify.if, "steps.ws_policy.outcome == 'success'");
  assert.equal(verify["continue-on-error"], undefined);
  assert.equal(verify.env.API_ID, "${{ needs.authorize.outputs.websocket-api-id }}");
  assert.ok(edge.steps.indexOf(read) < edge.steps.indexOf(verify));
  assert.ok(edge.steps.indexOf(verify) < edge.steps.indexOf(apply));
  assert.equal(apply.if, undefined);
  assert.equal(apply.with["keep-parameters"], '["EnableWebSocket"]');
  const origin = edge.steps.find((step) => step.id === "ws_origin");
  const transport = edge.steps.find((step) => step.id === "transport");
  assert.equal(origin.if, "steps.ws_policy.outcome == 'success'");
  assert.equal(origin.with.stack, "eve-yomawari-${{ env.PHASE }}-apigateway-websocket");
  assert.equal(origin.with["resource-types"], '["AWS::ApiGatewayV2::Api"]');
  assert.ok(edge.steps.indexOf(apply) < edge.steps.indexOf(origin));
  assert.ok(edge.steps.indexOf(origin) < edge.steps.indexOf(transport));
  assert.equal(transport.if, "steps.ws_origin.outcome == 'success'");
  assert.equal(edge.outputs["active-websocket-api-id"], "${{ steps.transport.outputs.api-id }}");
  assert.ok(workflow.jobs.function.needs.includes("cloudfront"));
  assert.doesNotMatch(JSON.stringify(edge), /update-api|YOMAWARI_WEBSOCKET_API_ID|EnableFanout/);
});

test(
  "HTTP-only parameters remain intact until exact Phase stage and policy are verified",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "yomawari-websocket-edge-"));
    try {
      const verify = workflow.jobs.cloudfront.steps.find(
        (step) => step.name === "Verify protected WebSocket stage",
      );
      const file = join(directory, "run.sh");
      const params = join(directory, "web-parameters.json");
      const initial = [{ ParameterKey: "HttpApiOriginDomainName", ParameterValue: "fixture" }];
      await writeFile(
        file,
        `aws() { [[ "$*" == "apigatewayv2 get-stage --api-id ${id} --stage-name ws --output json" ]] && printf '%s\\n' "$FIXTURE"; }\n${verify.run}`,
      );
      for (const phase of ["dev", "prd"]) {
        const stage = {
          StageName: "ws",
          DeploymentId: "abc12",
          AutoDeploy: true,
          DefaultRouteSettings: { LoggingLevel: "OFF", DataTraceEnabled: false },
          Tags: { Owner: "eve", Service: "yomawari", Phase: phase },
        };
        const policy = JSON.stringify({
          WebSocketOriginRequestPolicyId: "172cab65-7dcb-4ed9-9a3e-2e43ab716122",
        });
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
                API_ID: id,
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
          parameters: [...initial, { ParameterKey: "EnableWebSocket", ParameterValue: "true" }],
        });
        for (const overrides of [
          { API_ID: "invalid" },
          { POLICY_OUTPUTS: "" },
          { POLICY_OUTPUTS: '{"WebSocketOriginRequestPolicyId":"wrong"}' },
          { POLICY_OUTPUTS: `${policy}\n${policy}` },
          { FIXTURE: "{}" },
          { FIXTURE: JSON.stringify({ ...stage, StageName: "other" }) },
          { FIXTURE: JSON.stringify({ ...stage, DeploymentId: "" }) },
          { FIXTURE: JSON.stringify({ ...stage, Tags: { ...stage.Tags, Phase: "other" } }) },
          { FIXTURE: JSON.stringify({ ...stage, AccessLogSettings: { Format: "query" } }) },
          {
            FIXTURE: JSON.stringify({
              ...stage,
              RouteSettings: { $connect: { LoggingLevel: "INFO" } },
            }),
          },
          {
            FIXTURE: JSON.stringify({
              ...stage,
              DefaultRouteSettings: { LoggingLevel: "OFF", DataTraceEnabled: true },
            }),
          },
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
const domain = `${id}.execute-api.ap-northeast-1.amazonaws.com`;
const synthetic = (phase) => ({
  ApiId: id,
  Name: `eve-yomawari-${phase}-apigateway-websocket`,
  ProtocolType: "WEBSOCKET",
  DisableExecuteApiEndpoint: true,
  Tags: { Owner: "eve", Service: "yomawari", Phase: phase },
});

test(
  "both Phases prepare the same parameters from verified formal and snapshot tags",
  { skip: jq.status !== 0 && "requires Git Bash and jq" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-websocket-parameters-"));
    try {
      const prepare = ws.steps.find((step) => step.name === "Prepare WebSocket parameters");
      const script = join(dir, "run.sh");
      await writeFile(script, prepare.run);
      async function parameters(name) {
        const entries = JSON.parse(await readFile(join(dir, `ws-${name}.json`), "utf8"));
        return Object.fromEntries(
          entries.map(({ ParameterKey, ParameterValue }) => [ParameterKey, ParameterValue]),
        );
      }
      for (const phase of ["dev", "prd"]) {
        const account = phase === "dev" ? "123456789012" : "210987654321";
        const role = `arn:aws:iam::${account}:role/eve-yomawari-${phase}-deployer-role`;
        for (const tag of ["v0.1.0", "v0.1.0-snapshot.42"]) {
          const digest = Buffer.alloc(32, 1).toString("base64");
          const run = (overrides = {}) =>
            spawnSync(
              bash,
              ["--noprofile", "--norc", "-eo", "pipefail", script.replaceAll("\\", "/")],
              {
                encoding: "utf8",
                timeout: 10_000,
                env: {
                  ...process.env,
                  RUNNER_TEMP: dir.replaceAll("\\", "/"),
                  PHASE: phase,
                  ACCOUNT: account,
                  DEPLOYER_ROLE: role,
                  EXPECTED_ID: id,
                  BUCKET: "fixture-bucket",
                  TAG: tag,
                  DIGEST: digest,
                  ...overrides,
                },
              },
            );
          const result = run();
          assert.equal(result.status, 0, result.stderr);
          const common = {
            Phase: phase,
            ArtifactsBucketName: "fixture-bucket",
            ApiPackageS3Key: `yomawari/releases/${tag}/api.zip`,
          };
          assert.deepEqual(await parameters("phase"), { Phase: phase });
          assert.deepEqual(await parameters("admission"), { ...common, CodeSha256: digest });
          assert.deepEqual(await parameters("fanout"), { ...common, WebSocketApiId: id });
          const otherPhase = phase === "dev" ? "prd" : "dev";
          assert.notEqual(
            run({ DEPLOYER_ROLE: role.replace(`-${phase}-`, `-${otherPhase}-`) }).status,
            0,
          );
          assert.notEqual(run({ ACCOUNT: "111111111111" }).status, 0);
          assert.notEqual(run({ EXPECTED_ID: "" }).status, 0);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "boundary check accepts only exact pinned Phase APIs on both first activation and rerun",
  {
    skip: jq.status !== 0 && "requires Git Bash and jq",
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-websocket-boundary-"));
    try {
      const check = ws.steps.find((step) => step.name === "Verify pinned WebSocket gateway");
      const script = join(dir, "run.sh");
      await writeFile(
        script,
        `aws() { [[ "$*" == "apigatewayv2 get-api --api-id ${id} --output json" ]] && printf '%s\\n' "$FIXTURE"; }\n${check.run}`,
      );
      const verify = (phase, overrides) =>
        spawnSync(
          bash,
          ["--noprofile", "--norc", "-eo", "pipefail", script.replaceAll("\\", "/")],
          {
            timeout: 10_000,
            env: {
              ...process.env,
              PHASE: phase,
              AWS_REGION: "ap-northeast-1",
              EXPECTED_ID: id,
              POLICY: id,
              RUNTIME: id,
              IDENTITY: JSON.stringify({ WebSocketApiId: id, WebSocketOriginDomainName: domain }),
              FIXTURE: JSON.stringify(synthetic(phase)),
              ...overrides,
            },
          },
        );
      for (const phase of ["dev", "prd"]) {
        const native = synthetic(phase);
        assert.equal(verify(phase).status, 0);
        assert.equal(
          verify(phase, {
            FIXTURE: JSON.stringify({ ...native, DisableExecuteApiEndpoint: false }),
          }).status,
          0,
        );
        for (const overrides of [
          { POLICY: "abcde12345" },
          { RUNTIME: "abcde12345" },
          {
            IDENTITY: JSON.stringify({
              WebSocketApiId: id,
              WebSocketOriginDomainName: "example.test",
            }),
          },
          { FIXTURE: JSON.stringify({ ...native, DisableExecuteApiEndpoint: null }) },
          { FIXTURE: JSON.stringify({ ...native, ProtocolType: "HTTP" }) },
          { FIXTURE: JSON.stringify(synthetic(phase === "dev" ? "prd" : "dev")) },
          {
            FIXTURE: JSON.stringify({
              ...native,
              Tags: { ...native.Tags, Phase: phase === "dev" ? "prd" : "dev" },
            }),
          },
          { FIXTURE: "{}" },
        ])
          assert.notEqual(verify(phase, overrides).status, 0, JSON.stringify(overrides));
      }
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
