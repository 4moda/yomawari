import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const scalarTags = ["!Ref", "!Sub", "!GetAtt"].map((tag) => ({
  tag,
  resolve: (value) => ({ [tag]: value }),
}));
const sequenceTags = ["!And", "!Equals", "!If", "!Not", "!Or"].map((tag) => ({
  tag,
  collection: "seq",
  resolve: (node) => ({ [tag]: node.toJSON() }),
}));
const role = parse(
  await readFile(
    new URL("../../infra/ph/iam-role-infrastructure.template.yaml", import.meta.url),
    "utf8",
  ),
  { customTags: [...scalarTags, ...sequenceTags] },
);
const ref = (name) => ({ "!Ref": name });
const [condition, bootstrap, inactive] =
  role.Resources.InfrastructureExecutionRole.Properties.Policies.find(
    (branch) => branch["!If"]?.[0] === "CreateHttpIdentity",
  )["!If"];

test("HTTP identity bootstrap is off by default and requires dev, expiry and no pinned API", () => {
  assert.equal(role.Parameters.CreateHttpApiIdentity.Default, "false");
  assert.equal(role.Parameters.HttpApiIdentityExpiresAt.Default, "");
  assert.deepEqual(inactive, ref("AWS::NoValue"));
  const eq = (parameter, value) => ({ "!Equals": [ref(parameter), value] });
  const createDev = eq("CreateHttpApiIdentity", "true");
  assert.deepEqual(role.Conditions[condition], { "!And": [eq("Phase", "dev"), createDev] });
  const rule = role.Rules.LimitHttpApiBootstrap;
  assert.deepEqual(rule.RuleCondition, createDev);
  assert.deepEqual(
    rule.Assertions.map((item) => item.Assert),
    [eq("Phase", "dev"), { "!Not": [eq("HttpApiIdentityExpiresAt", "")] }, eq("HttpApiId", "")],
  );
  for (const statement of bootstrap.PolicyDocument.Statement) {
    assert.deepEqual(statement.Condition.DateLessThan, {
      "aws:CurrentTime": ref("HttpApiIdentityExpiresAt"),
    });
  }
});

test("CreateApi requires the exact name and tags, with only its literal pre-ID tag check", () => {
  const [create, tag, read] = bootstrap.PolicyDocument.Statement;
  const arn = "arn:${AWS::Partition}:apigateway:${AWS::Region}::";
  const requestTags = {
    "aws:RequestTag/Owner": "eve",
    "aws:RequestTag/Service": "yomawari",
    "aws:RequestTag/Phase": ref("Phase"),
  };
  assert.equal(bootstrap.PolicyDocument.Statement.length, 3);
  assert.equal(create.Action, "apigateway:POST");
  assert.deepEqual(create.Resource, { "!Sub": arn + "/apis" });
  assert.deepEqual(create.Condition.StringEquals, {
    "apigateway:Request/ApiName": { "!Sub": "eve-yomawari-${Phase}-apigateway-http" },
    ...requestTags,
  });
  assert.equal(tag.Action, "apigateway:POST");
  assert.deepEqual(tag.Resource, {
    "Fn::Join": [
      "",
      [
        {
          "!Sub":
            arn +
            "/tags/arn%3A${AWS::Partition}%3Aapigateway%3A${AWS::Region}%3A%3A%2Fv2%2Fapis%2F",
        },
        "${*}",
      ],
    ],
  });
  assert.deepEqual(tag.Condition.StringEqualsIfExists, create.Condition.StringEquals);
  assert.equal(read.Action, "apigateway:GET");
  assert.equal(read.Resource["!Sub"], arn + "/apis/??????????");
  assert.deepEqual(read.Condition.StringEquals, {
    "apigateway:Resource/ApiName": { "!Sub": "eve-yomawari-${Phase}-apigateway-http" },
    "aws:ResourceTag/Owner": "eve",
    "aws:ResourceTag/Service": "yomawari",
    "aws:ResourceTag/Phase": ref("Phase"),
  });
});
