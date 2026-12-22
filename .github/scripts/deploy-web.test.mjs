import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const web = workflow.jobs.cloudfront;
const artifact = workflow.jobs.artifact;
const byName = (name) => artifact.steps.find((s) => s.name === name);
const settings = web.steps.find((s) => s.id === "settings");
const apply = web.steps.find((s) => s.id === "apply");
const bash =
  process.platform === "win32" ? join(process.env.ProgramFiles, "Git/bin/bash.exe") : "bash";
const available = spawnSync(bash, ["--noprofile", "--norc", "-c", "command -v jq"]);
const account = "123456789012";

async function prepare(overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), "yomawari-web-settings-"));
  try {
    const script = join(directory, "run.sh");
    const output = join(directory, "outputs");
    await writeFile(output, "");
    await writeFile(script, settings.run);
    const result = spawnSync(
      bash,
      ["--noprofile", "--norc", "-eo", "pipefail", script.replaceAll("\\", "/")],
      {
        encoding: "utf8",
        timeout: 10000,
        env: {
          ...process.env,
          PHASE: "dev",
          ACCOUNT: account,
          DEPLOYER_ROLE: `arn:aws:iam::${account}:role/eve-yomawari-dev-deployer-role`,
          WEB_DOMAIN: "eve-common-web.s3.ap-northeast-1.amazonaws.com",
          HTTP_DOMAIN: "abc123abcd.execute-api.ap-northeast-1.amazonaws.com",
          ENABLED: "false",
          RUNNER_TEMP: directory.replaceAll("\\", "/"),
          GITHUB_OUTPUT: output.replaceAll("\\", "/"),
          ...overrides,
        },
      },
    );
    const parameters = await readFile(join(directory, "web-parameters.json"), "utf8").catch(
      () => null,
    );
    return {
      ...result,
      parameters: parameters && JSON.parse(parameters),
      output: await readFile(output, "utf8"),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("artifact only passes verified Web ZIP and digest without writing live Web origin", () => {
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["phase", "release_tag"]);
  assert.deepEqual(JSON.parse(byName("Read artifact bucket").with["output-keys"]), [
    "ArtifactsBucketName",
    "WebOriginBucketName",
    "WebOriginBucketRegionalDomainName",
  ]);
  assert.equal(byName("Stage Web files"), undefined);
  assert.equal(
    artifact.steps.find((s) => s.uses === "./.github/actions/stage-web-origin"),
    undefined,
  );
  assert.doesNotMatch(
    JSON.stringify(artifact.steps),
    /eve-common-web.*put-object|stage-web-origin/i,
  );

  const webArchive = byName("Pass verified Web ZIP to delivery");
  assert.equal(webArchive.if, undefined);
  assert.match(webArchive.uses, /^actions\/upload-artifact@/);
  assert.equal(webArchive.with.path, "${{ runner.temp }}/deploy-artifact/web.zip");
  assert.equal(webArchive.with["if-no-files-found"], "error");
  assert.ok(
    artifact.steps.indexOf(webArchive) > artifact.steps.indexOf(byName("Verify stored receipt")),
  );
  assert.ok(artifact.steps.indexOf(webArchive) > artifact.steps.findIndex((s) => s.id === "bytes"));

  const metadata = byName("Check Web origin");
  assert.equal(metadata.if, undefined);
  assert.match(metadata.run, /release-artifact-evidence\.py zip-sha256/);
  assert.match(metadata.run, /WebOriginBucketName == "eve-common-web"/);
  assert.match(
    metadata.run,
    /WebOriginBucketRegionalDomainName == "eve-common-web\.s3\.ap-northeast-1\.amazonaws\.com"/,
  );
  assert.doesNotMatch(metadata.run, /aws |curl |yarn |npm /);
  assert.equal(artifact.outputs["web-bucket"], "${{ steps.web.outputs.bucket }}");
  assert.equal(artifact.outputs["web-domain"], "${{ steps.web.outputs.domain }}");
  assert.equal(artifact.outputs["web-zip-sha256"], "${{ steps.web.outputs.digest }}");
  assert.equal(artifact.outputs["web-archive"], "${{ steps.web-archive.outputs.artifact-id }}");
});

test("both Phases stage Web files only after foundation, admission and required API checks", () => {
  assert.deepEqual(web.needs, [
    "resolve",
    "authorize",
    "artifact",
    "foundation",
    "http_identity",
    "websocket_identity",
    "websocket",
  ]);
  assert.match(web.if, /!cancelled\(\)/);
  for (const job of [
    "resolve",
    "authorize",
    "artifact",
    "foundation",
    "http_identity",
    "websocket_identity",
  ]) {
    assert.ok(web.if.includes(`needs.${job}.result == 'success'`), job);
  }
  assert.ok(web.if.includes("needs.websocket.result == 'success'"));
  assert.ok(
    web.if.includes(
      "needs.websocket_identity.outputs.approved != 'true' && needs.websocket.result == 'skipped'",
    ),
  );
  // admission is required transitively via http_identity (and websocket when pinned).
  assert.ok(workflow.jobs.http_identity.needs.includes("admission"));

  const download = web.steps.find((s) => s.name === "Download verified Web ZIP");
  const stage = web.steps.find((s) => s.name === "Stage Web files");
  const wsVerify = web.steps.findIndex((s) => s.name === "Verify protected WebSocket stage");
  assert.match(download.uses, /^actions\/download-artifact@/);
  assert.equal(download.with["artifact-ids"], "${{ needs.artifact.outputs.web-archive }}");
  assert.equal(stage.if, undefined);
  assert.equal(stage.uses, "./.github/actions/stage-web-origin");
  assert.deepEqual(stage.with, {
    "web-zip-file": "${{ runner.temp }}/web-archive/web.zip",
    "web-zip-sha256": "${{ needs.artifact.outputs.web-zip-sha256 }}",
    "web-bucket": "${{ needs.artifact.outputs.web-bucket }}",
    "account-id": "${{ env.ACCOUNT }}",
    phase: "${{ env.PHASE }}",
  });
  assert.ok(wsVerify < web.steps.indexOf(download));
  assert.ok(web.steps.indexOf(download) < web.steps.indexOf(stage));
  assert.ok(web.steps.indexOf(stage) < web.steps.indexOf(apply));

  assert.equal(web.outputs["active-websocket-api-id"], "${{ steps.transport.outputs.api-id }}");
  assert.equal(settings.env.HTTP_DOMAIN, "${{ needs.http_identity.outputs.domain }}");
  assert.equal(web.environment, "${{ needs.resolve.outputs.phase }}");
  assert.deepEqual(web.permissions, { contents: "read", "id-token": "write" });
  assert.equal(web.env.DEPLOYER_ROLE, "${{ secrets.DEPLOYER_ROLE_ARN }}");
  assert.equal(settings.env.ENABLED, "${{ vars.WEB_DISTRIBUTION_ENABLED || 'false' }}");
  assert.ok(
    web.steps.indexOf(settings) < web.steps.findIndex((s) => s.uses?.startsWith("aws-actions/")),
  );
  assert.equal(apply.uses, "./.github/actions/apply-cloudformation-stack");
  assert.equal(apply.with.operation, undefined);
  assert.equal(apply.with.stack, "eve-yomawari-${{ env.PHASE }}-cloudfront-distribution");
  assert.equal(apply.with["role-arn"], "${{ steps.settings.outputs.role }}");
  assert.deepEqual(JSON.parse(apply.with["resource-types"]), [
    "AWS::CloudFront::Distribution",
    "AWS::CloudFront::OriginAccessControl",
    "AWS::CloudFront::ResponseHeadersPolicy",
  ]);
  assert.equal(apply.with["template-file"], "infra/ph/cloudfront-distribution.template.yaml");
  assert.deepEqual(JSON.parse(apply.with["output-keys"]), [
    "DistributionId",
    "DistributionDomainName",
    "WebOriginAccessControlId",
  ]);
  assert.doesNotMatch(
    JSON.stringify(web),
    /lambda invoke|route53|spaceship|s3api put|update-distribution|create-distribution|secret.*password/i,
  );
});

test("failed admission or foundation blocks every job that stages live Web origin", () => {
  const jobsThatStageWeb = Object.entries(workflow.jobs)
    .filter(([, job]) =>
      job.steps.some((step) => step.uses === "./.github/actions/stage-web-origin"),
    )
    .map(([name]) => name);
  assert.deepEqual(jobsThatStageWeb, ["cloudfront"]);

  // Transitive reachability from prerequisite jobs to any Web-staging job.
  const canReach = (start, failed) => {
    const results = new Map();
    for (const name of Object.keys(workflow.jobs)) {
      results.set(name, name === failed ? "failure" : "success");
    }
    const check = (name) => {
      if (results.get(name) === "failure") return false;
      const job = workflow.jobs[name];
      const needs = Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];
      for (const dep of needs) {
        if (dep === failed) return false;
        if (!check(dep)) return false;
      }
      return true;
    };
    return check(start);
  };

  for (const failed of ["admission", "foundation", "http_identity", "websocket"]) {
    assert.equal(
      canReach("cloudfront", failed),
      false,
      `cloudfront must not run when ${failed} fails`,
    );
  }
});

test(
  "CloudFront readiness fails closed before credentials",
  { skip: available.status !== 0 && "requires Git Bash and jq" },
  async () => {
    for (const phase of ["dev", "prd"]) {
      for (const enabled of ["false", "true"]) {
        const result = await prepare({
          PHASE: phase,
          DEPLOYER_ROLE: `arn:aws:iam::${account}:role/eve-yomawari-${phase}-deployer-role`,
          ENABLED: enabled,
        });
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(
          Object.fromEntries(result.parameters.map((p) => [p.ParameterKey, p.ParameterValue])),
          {
            Phase: phase,
            WebBucketRegionalDomainName: "eve-common-web.s3.ap-northeast-1.amazonaws.com",
            EnableDistribution: enabled,
            EnableWebSocket: "false",
            WebSocketOriginDomainName: "",
            WebSocketOriginRequestPolicyId: "",
            ViewerGateFunctionName: enabled === "true" ? `eve-yomawari-${phase}-viewer-gate` : "",
            HttpApiOriginDomainName:
              enabled === "true" ? "abc123abcd.execute-api.ap-northeast-1.amazonaws.com" : "",
          },
        );
        assert.equal(
          result.output,
          `role=arn:aws:iam::${account}:role/eve-yomawari-${phase}-infra-cfn-role\n`,
        );
      }
    }
    for (const override of [
      { HTTP_DOMAIN: "abc123abcd.execute-api.us-east-1.amazonaws.com" },
      { ENABLED: "TRUE" },
      { ENABLED: "" },
      { ENABLED: "1" },
      { PHASE: "prd" }, // A dev role may not publish prd.
      { PHASE: "prd", DEPLOYER_ROLE: "" },
      {
        PHASE: "other",
        DEPLOYER_ROLE: `arn:aws:iam::${account}:role/eve-yomawari-other-deployer-role`,
      },
      { WEB_DOMAIN: "other.s3.ap-northeast-1.amazonaws.com" },
      { WEB_DOMAIN: "eve-common-web.s3.us-east-1.amazonaws.com" },
      { ACCOUNT: "123" },
      { DEPLOYER_ROLE: "arn:aws:iam::123456789012:role/eve-yomawari-prd-deployer-role" },
      { DEPLOYER_ROLE: "arn:aws:iam::999999999999:role/eve-yomawari-dev-deployer-role" },
    ]) {
      const result = await prepare(override);
      assert.notEqual(result.status, 0, JSON.stringify(override));
      assert.equal(result.parameters, null);
      assert.equal(result.output, "");
    }
  },
);

test("HTTP admission runs the verified S3 bytes without AWS permissions before moving the live alias", () => {
  const admission = workflow.jobs.admission;
  const identity = workflow.jobs.http_identity;
  const http = workflow.jobs.http;
  assert.deepEqual(admission.permissions, { contents: "read" });
  assert.equal(admission.environment, undefined);
  assert.ok(admission.needs.includes("artifact"));
  assert.equal(admission.steps[0].with["persist-credentials"], false);
  const download = admission.steps.find((step) =>
    step.uses?.startsWith("actions/download-artifact@"),
  );
  assert.equal(download.with["artifact-ids"], "${{ needs.artifact.outputs.api-archive }}");
  const smoke = admission.steps.at(-1);
  assert.equal(smoke.env.DIGEST, "${{ needs.artifact.outputs.api-code-sha256 }}");
  assert.match(smoke.run, /openssl dgst -sha256/);
  assert.match(smoke.run, /--network none --read-only --cap-drop ALL/);
  assert.doesNotMatch(
    JSON.stringify(admission),
    /role-to-assume|secrets\.|configure-aws-credentials/,
  );
  assert.equal(http.if, "needs.http_identity.outputs.approved == 'true'");
  assert.ok(web.if.includes("needs.http_identity.outputs.approved == 'true'"));
  assert.equal(http.environment, "${{ needs.resolve.outputs.phase }}");
  assert.equal(http.env.DEPLOYER_ROLE, "${{ secrets.DEPLOYER_ROLE_ARN }}");
  assert.deepEqual(identity.needs, ["resolve", "admission"]);
  assert.deepEqual(http.needs, ["resolve", "http_identity", "version"]);
  assert.equal(http.env.API_ID, "${{ needs.http_identity.outputs.id }}");
  assert.ok(web.needs.includes("http_identity") && !web.needs.includes("http"));
  const applies = (job) =>
    job.steps.filter((step) => step.uses === "./.github/actions/apply-cloudformation-stack");
  const [identityApply] = applies(identity);
  assert.equal(identityApply.with["template-file"], "infra/ph/apigateway-http.template.yaml");
  assert.equal(identityApply.with.operation, undefined);
  assert.equal(identityApply.if, "steps.state.outputs.apply == 'true'");
  assert.ok(
    identity.steps.findIndex((step) => step.id === "state") <
      identity.steps.indexOf(identityApply) &&
      identity.steps.indexOf(identityApply) <
        identity.steps.findIndex((step) => step.id === "verify"),
  );
  for (const output of ["state", "approved", "id", "domain"]) {
    assert.equal(identity.outputs[output], "${{ steps.verify.outputs." + output + " }}");
  }
  const applications = applies(http);
  assert.deepEqual(
    applications.map((step) => step.with["template-file"]),
    ["infra/ph/lambda-alias-api.template.yaml", "infra/ph/apigateway-http-routes.template.yaml"],
  );
  const verified = http.steps.findIndex((step) => step.name === "Verify sole live target");
  assert.ok(
    http.steps.indexOf(applications[0]) < verified &&
      verified < http.steps.indexOf(applications[1]),
  );
});

test("HTTP uses the API gate, not the static gate or a proof stored on the distribution", async () => {
  const template = await readFile(
    new URL("../../infra/ph/cloudfront-distribution.template.yaml", import.meta.url),
    "utf8",
  );
  const behavior = template.slice(
    template.indexOf("        CacheBehaviors:"),
    template.indexOf("        DefaultCacheBehavior:"),
  );
  assert.match(behavior, /PathPattern: \/api\/\*/);
  assert.match(behavior, /function\/eve-yomawari-\$\{Phase\}-api-viewer-gate/);
  assert.match(behavior, /CachePolicyId: 4135ea2d-6df8-44a3-9df3-4b5a84be39ad/);
  assert.match(template, /DevResponseHeadersPolicyId:\s+Condition: IsDev/);
  assert.match(template, /OriginPath: !Sub "\/yomawari\/\$\{Phase\}"/);
  assert.doesNotMatch(template, /OriginCustomHeaders|HttpApiOriginProof:/);
});
