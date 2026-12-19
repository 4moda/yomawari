import assert from "node:assert/strict";
import { test } from "node:test";
import {
  stagePlan,
  stagedVersion,
  verifyStagedLambda,
  verifyStagingChangeSet,
} from "./validate-lambda-staging.mjs";

const account = "123456789012";
const commit = "a".repeat(40);
const tag = "v0.1.0-snapshot.43";
const functionName = "eve-yomawari-dev-api";
const functionStack = "eve-yomawari-dev-lambda-function-api";
const roleStack = "eve-yomawari-dev-iam-role-api";
const versionStack = "eve-yomawari-dev-lambda-version-api-v0-1-0-snapshot-43";
const arn = `arn:aws:lambda:ap-northeast-1:${account}:function:${functionName}`;
const role = `arn:aws:iam::${account}:role/${functionName}-role`;
const bucket = "fixture-versioned-artifacts";
const digest = "A".repeat(43) + "=";
const versionId = "ApiVersionOpaque";
const id = "synthetic-change-set-id";

const stack = (name, outputs, parameters = {}, status = "CREATE_COMPLETE") => ({
  Stacks: [
    {
      StackName: name,
      StackId: `arn:aws:cloudformation:ap-northeast-1:${account}:stack/${name}/fixture`,
      StackStatus: status,
      Parameters: Object.entries(parameters).map(([ParameterKey, ParameterValue]) => ({
        ParameterKey,
        ParameterValue,
      })),
      Outputs: Object.entries(outputs).map(([OutputKey, OutputValue]) => ({
        OutputKey,
        OutputValue,
      })),
    },
  ],
});

function fixture() {
  return {
    account,
    phase: "dev",
    tag,
    commit,
    receipt: {
      releaseTag: tag,
      commitSha: commit,
      bucket,
      api: { key: `yomawari/releases/${tag}/api.zip`, checksumSha256: digest, versionId },
      web: {
        key: `yomawari/releases/${tag}/web.zip`,
        checksumSha256: digest,
        versionId: "WebVersionOpaque",
      },
    },
    functionDocument: stack(
      functionStack,
      {
        Phase: "dev",
        ApiFunctionName: functionName,
        ApiFunctionArn: arn,
        ExpectedExecutionRoleArn: role,
      },
      {
        Phase: "dev",
        WebOrigin: "https://example.test",
        EveSsoClientId: "fixture",
        DynamoDbTableName: "eve-yomawari-dev-table",
        SessionRefreshTokenKeyArn: "fixture",
        ArtifactsBucketName: bucket,
        ReservedConcurrentExecutions: "5",
        ApiPackageS3Key: "yomawari/releases/v0.0.0/api.zip",
        ApiPackageS3ObjectVersion: "older-version",
      },
    ),
    roleDocument: stack(roleStack, { Phase: "dev", ApiExecutionRoleArn: role }),
    config: {
      FunctionArn: arn,
      Role: role,
      Version: "$LATEST",
      State: "Active",
      LastUpdateStatus: "Successful",
    },
  };
}
const changeSet = (stackName, resourceChange) => ({
  ChangeSetId: id,
  StackName: stackName,
  Status: "CREATE_COMPLETE",
  ExecutionStatus: "AVAILABLE",
  Changes: [{ ResourceChange: resourceChange }],
});
const codeChange = () => ({
  LogicalResourceId: "ApiFunction",
  PhysicalResourceId: functionName,
  ResourceType: "AWS::Lambda::Function",
  Action: "Modify",
  Replacement: "False",
  Scope: ["Properties"],
  Details: [{ Target: { Name: "Code", Attribute: "Properties", RequiresRecreation: "Never" } }],
});
const versionChange = () => ({
  LogicalResourceId: "ApiVersion",
  ResourceType: "AWS::Lambda::Version",
  Action: "Add",
});

test("changes only the two ZIP inputs and pins the immutable version digest", () => {
  const plan = stagePlan(fixture());
  assert.deepEqual(
    plan.functionParameters.filter(({ UsePreviousValue }) => !UsePreviousValue),
    [
      { ParameterKey: "ApiPackageS3Key", ParameterValue: `yomawari/releases/${tag}/api.zip` },
      { ParameterKey: "ApiPackageS3ObjectVersion", ParameterValue: versionId },
    ],
  );
  assert.equal(plan.functionParameters.length, 9);
  assert.deepEqual(plan.versionParameters, [
    { ParameterKey: "Phase", ParameterValue: "dev" },
    { ParameterKey: "ReleaseTag", ParameterValue: `app-${tag}` },
    { ParameterKey: "ApiPackageCodeSha256", ParameterValue: digest },
  ]);
});

test("rejects bootstrap, role, same bucket and immutable receipt mismatch", () => {
  for (const edit of [
    ({ config }) => {
      config.Role += "-wrong";
    },
    ({ functionDocument }) => {
      functionDocument.Stacks[0].StackStatus = "UPDATE_IN_PROGRESS";
    },
    ({ roleDocument }) => {
      roleDocument.Stacks[0].StackId = "wrong";
    },
    ({ functionDocument }) => {
      functionDocument.Stacks[0].Parameters.pop();
    },
    ({ receipt }) => {
      receipt.bucket = "wrong";
    },
    ({ receipt }) => {
      receipt.commitSha = "b".repeat(40);
    },
    ({ receipt }) => {
      receipt.api.versionId = "null";
    },
    ({ receipt }) => {
      receipt.web.key = "elsewhere";
    },
  ]) {
    const inputs = fixture();
    edit(inputs);
    assert.throws(() => stagePlan(inputs));
  }
});

test("allows only one in-place ApiFunction Code modification", () => {
  const options = { id, stackName: functionStack, kind: "code", phase: "dev", tag };
  verifyStagingChangeSet(changeSet(functionStack, codeChange()), options);
  for (const edit of [
    ({ Changes }) => {
      Changes[0].ResourceChange.Scope.push("Tags");
    },
    ({ Changes }) => {
      Changes[0].ResourceChange.Replacement = "Conditional";
    },
    ({ Changes }) => {
      Changes[0].ResourceChange.Details[0].Target.Path = "/Properties/Environment";
    },
    ({ Changes }) => {
      Changes[0].ResourceChange.Details[0].Target.Name = "Role";
    },
    ({ Changes }) => {
      Changes.push({ ResourceChange: versionChange() });
    },
    (value) => {
      value.Changes = [];
    },
    (value) => {
      value.NextToken = "unexpected";
    },
    (value) => {
      value.ChangeSetId = "other";
    },
  ]) {
    const value = changeSet(functionStack, codeChange());
    edit(value);
    assert.throws(() => verifyStagingChangeSet(value, options));
  }
});

test("requires a CREATE change that adds only the immutable version", () => {
  const options = { id, stackName: versionStack, kind: "version", phase: "dev", tag };
  verifyStagingChangeSet(changeSet(versionStack, versionChange()), options);
  assert.throws(() =>
    verifyStagingChangeSet(
      changeSet(versionStack, { ...versionChange(), Action: "Modify" }),
      options,
    ),
  );
  assert.throws(() =>
    verifyStagingChangeSet(
      changeSet(versionStack, { ...versionChange(), ResourceType: "AWS::Lambda::Alias" }),
      options,
    ),
  );
});

test("checks exact digest for $LATEST and the published version, not an alias", () => {
  const inputs = fixture();
  const plan = stagePlan(inputs);
  const config = { ...inputs.config, CodeSha256: digest };
  verifyStagedLambda(config, plan);
  assert.throws(() => verifyStagedLambda({ ...config, CodeSha256: "wrong" }, plan));
  const version = stack(versionStack, {
    ApiVersionNumber: "12",
    ApiVersionArn: `${arn}:12`,
    ReleaseTag: `app-${tag}`,
  });
  assert.equal(stagedVersion(version, "dev", versionStack, account, tag, plan), "12");
  assert.throws(() =>
    stagedVersion(
      stack(versionStack, { ApiVersionNumber: "live" }),
      versionStack,
      account,
      tag,
      plan,
    ),
  );
  verifyStagedLambda(
    { FunctionArn: `${arn}:12`, Version: "12", Role: role, CodeSha256: digest },
    plan,
    "12",
  );
});

test("synthetic dev and prd use the same immutable candidate and change-set validation", () => {
  const dev = fixture();
  const prd = JSON.parse(
    JSON.stringify(dev)
      .replaceAll("eve-yomawari-dev-", "eve-yomawari-prd-")
      .replaceAll('"dev"', '"prd"'),
  );
  const devPlan = stagePlan(dev);
  const prdPlan = stagePlan(prd);
  assert.deepEqual(prdPlan.functionParameters, devPlan.functionParameters);
  assert.equal(prdPlan.digest, devPlan.digest);
  assert.deepEqual(
    prdPlan.versionParameters,
    devPlan.versionParameters.map((item) =>
      item.ParameterKey === "Phase" ? { ...item, ParameterValue: "prd" } : item,
    ),
  );
  for (const phase of ["dev", "prd"]) {
    const targetFunction = functionStack.replace("-dev-", `-${phase}-`);
    const targetVersion = versionStack.replace("-dev-", `-${phase}-`);
    verifyStagingChangeSet(
      changeSet(targetFunction, {
        ...codeChange(),
        PhysicalResourceId: functionName.replace("-dev-", `-${phase}-`),
      }),
      { id, stackName: targetFunction, kind: "code", phase, tag },
    );
    verifyStagingChangeSet(changeSet(targetVersion, versionChange()), {
      id,
      stackName: targetVersion,
      kind: "version",
      phase,
      tag,
    });
  }
  assert.throws(() => stagePlan({ ...dev, phase: "prd" }), /development stack/);
});
