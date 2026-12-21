import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const customTags = [
  ...["!Ref", "!Sub", "!Condition", "!GetAtt"].map((tag) => ({
    tag,
    resolve: (value) => ({ [tag]: value }),
  })),
  ...["!And", "!Equals", "!If", "!Not", "!Or"].map((tag) => ({
    tag,
    collection: "seq",
    resolve: (node) => ({ [tag]: node.toJSON() }),
  })),
];
const role = parse(
  await readFile(
    new URL("../../infra/ph/iam-role-infrastructure.template.yaml", import.meta.url),
    "utf8",
  ),
  { customTags },
);
const ref = (name) => ({ "!Ref": name });
const noValue = ref("AWS::NoValue");
const eq = (parameter, value) => ({ "!Equals": [ref(parameter), value] });
const policies = role.Resources.InfrastructureExecutionRole.Properties.Policies;
const policy = (condition) => policies.find((p) => p["!If"]?.[0] === condition)["!If"];
const arn = "arn:${AWS::Partition}:cloudfront::${AWS::AccountId}:";

test("both Phases have the same expiring first-create permission for CloudFront and OAC", () => {
  const optIn = "IncludeDevCloudFrontBootstrapPermissions";
  const expires = "DevCloudFrontBootstrapExpiresAt";
  assert.equal(role.Parameters[optIn].Default, "false");
  assert.equal(role.Parameters[expires].Default, "");
  assert.deepEqual(role.Conditions.BootstrapCloudFront, eq(optIn, "true"));
  const rule = role.Rules.LimitCloudFrontBootstrap;
  assert.deepEqual(rule.RuleCondition, eq(optIn, "true"));
  assert.deepEqual(
    rule.Assertions.map(({ Assert }) => Assert),
    [{ "!Not": [eq(expires, "")] }, eq("DistributionId", "")],
  );
  const [, bootstrap, inactive] = policy("BootstrapCloudFront");
  assert.deepEqual(inactive, noValue);
  const [create, tag, read, dependencies, dependencyReads] = bootstrap.PolicyDocument.Statement;
  for (const statement of bootstrap.PolicyDocument.Statement) {
    assert.deepEqual(statement.Condition.DateLessThan, { "aws:CurrentTime": ref(expires) });
  }
  assert.deepEqual(create.Condition.StringEquals, {
    "aws:RequestTag/Owner": "eve",
    "aws:RequestTag/Service": "yomawari",
    "aws:RequestTag/Phase": ref("Phase"),
  });
  assert.deepEqual(tag.Condition.StringEquals, create.Condition.StringEquals);
  assert.deepEqual(read.Condition.StringEquals, {
    "aws:ResourceTag/Owner": "eve",
    "aws:ResourceTag/Service": "yomawari",
    "aws:ResourceTag/Phase": ref("Phase"),
  });
  assert.deepEqual(tag.Condition.StringEqualsIfExists, read.Condition.StringEquals);
  const devOnly = (value) => ({ "!If": ["IsDev", value, noValue] });
  assert.deepEqual(dependencies.Action, [
    "cloudfront:CreateOriginAccessControl",
    devOnly("cloudfront:CreateResponseHeadersPolicy"),
  ]);
  assert.deepEqual(dependencyReads.Action, [
    "cloudfront:GetOriginAccessControl",
    devOnly("cloudfront:GetResponseHeadersPolicy"),
  ]);
  assert.deepEqual(dependencyReads.Resource, [
    { "!Sub": arn + "origin-access-control/*" },
    devOnly({ "!Sub": arn + "response-headers-policy/*" }),
  ]);
  assert.doesNotMatch(JSON.stringify(bootstrap), /cloudfront:(Update|Delete|\*)/);
});

test("normal delivery pins OAC in either Phase and noindex only in dev", () => {
  assert.deepEqual(role.Conditions.IsDev, eq("Phase", "dev"));
  assert.deepEqual(role.Conditions.HasWebOriginAccessControl, {
    "!Not": [eq("WebOriginAccessControlId", "")],
  });
  const prdLimit = role.Rules.LimitDevResponseHeadersPolicy;
  assert.deepEqual(prdLimit.RuleCondition, eq("Phase", "prd"));
  assert.deepEqual(
    prdLimit.Assertions.map(({ Assert }) => Assert),
    [eq("DevResponseHeadersPolicyId", "")],
  );
  const [, oac] = policy("HasWebOriginAccessControl");
  assert.deepEqual(oac.PolicyDocument.Statement[0].Resource, {
    "!Sub": arn + "origin-access-control/${WebOriginAccessControlId}",
  });
  assert.deepEqual(role.Conditions.HasDevResponseHeadersPolicy, {
    "!And": [{ "!Condition": "IsDev" }, { "!Not": [eq("DevResponseHeadersPolicyId", "")] }],
  });
});
