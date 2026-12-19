// Validation and data shaping only. AWS operations belong to the Actions workflow.
const digestPattern = /^[A-Za-z0-9+/]{43}=$/;
const steadyStates = new Set(["CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"]);
const unchangedParameters = [
  "Phase",
  "WebOrigin",
  "EveSsoClientId",
  "DynamoDbTableName",
  "SessionRefreshTokenKeyArn",
  "ArtifactsBucketName",
  "ReservedConcurrentExecutions",
];

function requireMatch(ok, message) {
  if (!ok) throw new Error(message);
}

function uniqueValue(entries, keyName, valueName, expectedKey) {
  const matches = entries.filter((entry) => entry[keyName] === expectedKey);
  return matches.length === 1 ? matches[0][valueName] : undefined;
}

function checkedStack(document, name, account) {
  const stack = document?.Stacks?.[0];
  requireMatch(
    document?.Stacks?.length === 1 &&
      stack?.StackName === name &&
      stack.StackId?.startsWith(
        `arn:aws:cloudformation:ap-northeast-1:${account}:stack/${name}/`,
      ) &&
      steadyStates.has(stack.StackStatus),
    "Unexpected or unstable development stack.",
  );
  return stack;
}

function releaseTarget(phase, tag) {
  requireMatch(phase === "dev" || phase === "prd", "Invalid release Phase.");
  return {
    functionName: `eve-yomawari-${phase}-api`,
    functionStack: `eve-yomawari-${phase}-lambda-function-api`,
    roleStack: `eve-yomawari-${phase}-iam-role-api`,
    versionStack: `eve-yomawari-${phase}-lambda-version-api-${tag.replaceAll(".", "-")}`,
  };
}

const output = (stack, key) => uniqueValue(stack.Outputs ?? [], "OutputKey", "OutputValue", key);
const parameter = (stack, key) =>
  uniqueValue(stack.Parameters ?? [], "ParameterKey", "ParameterValue", key);

export function stagePlan({
  account,
  phase,
  tag,
  commit,
  receipt,
  functionDocument,
  roleDocument,
  config,
}) {
  requireMatch(
    /^[0-9]{12}$/.test(account) &&
      account.length === 12 &&
      /^v[0-9]+\.[0-9]+\.[0-9]+(?:-snapshot\.[0-9]+)?$/.test(tag) &&
      tag.length <= 80 &&
      /^[a-f0-9]{40}$/.test(commit) &&
      commit.length === 40,
    "Invalid staging binding.",
  );
  const { functionName, functionStack, roleStack } = releaseTarget(phase, tag);
  const stack = checkedStack(functionDocument, functionStack, account);
  const managedRole = checkedStack(roleDocument, roleStack, account);
  const role = `arn:aws:iam::${account}:role/${functionName}-role`;
  const arn = `arn:aws:lambda:ap-northeast-1:${account}:function:${functionName}`;
  requireMatch(
    output(stack, "Phase") === phase &&
      output(stack, "ApiFunctionName") === functionName &&
      output(stack, "ApiFunctionArn") === arn &&
      output(stack, "ExpectedExecutionRoleArn") === role &&
      output(managedRole, "Phase") === phase &&
      output(managedRole, "ApiExecutionRoleArn") === role &&
      config?.FunctionArn === arn &&
      config.Role === role &&
      config.State === "Active" &&
      config.LastUpdateStatus === "Successful" &&
      config.Version === "$LATEST",
    "Existing dev function or managed execution role does not match.",
  );
  const expectedKeys = [...unchangedParameters, "ApiPackageS3Key", "ApiPackageS3ObjectVersion"];
  requireMatch(
    stack.Parameters?.length === expectedKeys.length &&
      expectedKeys.every((key) => typeof parameter(stack, key) === "string") &&
      parameter(stack, "Phase") === phase,
    "Unexpected development function inputs.",
  );
  requireMatch(
    receipt?.releaseTag === tag &&
      receipt.commitSha === commit &&
      receipt.bucket === parameter(stack, "ArtifactsBucketName") &&
      typeof receipt.bucket === "string" &&
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(receipt.bucket),
    "Artifact receipt does not match this development stack and release.",
  );
  for (const part of ["api", "web"]) {
    const item = receipt[part];
    requireMatch(
      item?.key === `yomawari/releases/${tag}/${part}.zip` &&
        typeof item.versionId === "string" &&
        item.versionId.length <= 1024 &&
        /^\S+$/.test(item.versionId) &&
        item.versionId.trim() === item.versionId &&
        item.versionId.toLowerCase() !== "null" &&
        typeof item.checksumSha256 === "string" &&
        digestPattern.test(item.checksumSha256),
      "Invalid immutable artifact proof.",
    );
  }
  const usePrevious = unchangedParameters.map((ParameterKey) => ({
    ParameterKey,
    UsePreviousValue: true,
  }));
  return {
    functionParameters: [
      ...usePrevious,
      { ParameterKey: "ApiPackageS3Key", ParameterValue: receipt.api.key },
      { ParameterKey: "ApiPackageS3ObjectVersion", ParameterValue: receipt.api.versionId },
    ],
    versionParameters: [
      { ParameterKey: "Phase", ParameterValue: phase },
      { ParameterKey: "ReleaseTag", ParameterValue: `app-${tag}` },
      { ParameterKey: "ApiPackageCodeSha256", ParameterValue: receipt.api.checksumSha256 },
    ],
    arn,
    role,
    digest: receipt.api.checksumSha256,
  };
}

export function verifyStagingChangeSet(value, { id, stackName, kind, phase, tag }) {
  const { functionName, functionStack, versionStack } = releaseTarget(phase, tag);
  const change = value?.Changes?.[0]?.ResourceChange;
  requireMatch(
    value?.ChangeSetId === id &&
      value.StackName === stackName &&
      value.Status === "CREATE_COMPLETE" &&
      value.ExecutionStatus === "AVAILABLE" &&
      value.Changes?.length === 1 &&
      !value.NextToken &&
      !change?.ChangeSetId,
    "The exact change set is not a ready single-resource plan.",
  );
  if (kind === "code") {
    requireMatch(
      stackName === functionStack &&
        change?.ResourceType === "AWS::Lambda::Function" &&
        change.LogicalResourceId === "ApiFunction" &&
        change.PhysicalResourceId === functionName &&
        change.Action === "Modify" &&
        change.Replacement === "False" &&
        change.Scope?.length === 1 &&
        change.Scope[0] === "Properties" &&
        change.Details?.length > 0 &&
        change.Details.every(
          ({ Target }) =>
            Target?.Attribute === "Properties" &&
            Target.RequiresRecreation === "Never" &&
            (Target.Path === undefined
              ? Target.Name === "Code"
              : /^\/Properties\/Code(?:\/(?:S3Key|S3ObjectVersion))?$/.test(Target.Path)),
        ),
      "The development function change set is not code-only and in-place.",
    );
  } else {
    requireMatch(
      kind === "version" &&
        stackName === versionStack &&
        change?.Action === "Add" &&
        change.LogicalResourceId === "ApiVersion" &&
        change.ResourceType === "AWS::Lambda::Version",
      "The release stack would not add only a Lambda version.",
    );
  }
}

export function verifyStagedLambda(config, plan, qualifier = "$LATEST") {
  const arn = qualifier === "$LATEST" ? plan.arn : `${plan.arn}:${qualifier}`;
  requireMatch(
    config?.FunctionArn === arn &&
      config.Version === qualifier &&
      config.Role === plan.role &&
      config.CodeSha256 === plan.digest &&
      (qualifier !== "$LATEST" ||
        (config.State === "Active" && config.LastUpdateStatus === "Successful")),
    "The staged development Lambda does not report the exact candidate code.",
  );
}

export function stagedVersion(document, phase, stackName, account, tag, plan) {
  requireMatch(stackName === releaseTarget(phase, tag).versionStack, "Unexpected version stack.");
  const stack = checkedStack(document, stackName, account);
  const qualifier = output(stack, "ApiVersionNumber");
  requireMatch(
    typeof qualifier === "string" &&
      /^[1-9][0-9]*$/.test(qualifier) &&
      output(stack, "ApiVersionArn") === `${plan.arn}:${qualifier}` &&
      output(stack, "ReleaseTag") === `app-${tag}`,
    "Unexpected immutable version outputs.",
  );
  return qualifier;
}
