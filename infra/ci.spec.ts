import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CI_TEMPLATE_PATH = resolve(REPO_ROOT, "infra/ci.yaml");

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`Expected object for ${label}`);
  }
  return value;
}

function loadTemplate(): { raw: string; doc: JsonRecord } {
  const raw = readFileSync(CI_TEMPLATE_PATH, "utf8");
  const parsed: unknown = parse(raw);
  return { raw, doc: asRecord(parsed, "infra/ci.yaml") };
}

function resolveDefaultSub(template: string, defaults: Record<string, string>): string {
  return template.replace(/\$\{([^}]+)\}/g, (_, key: string) => {
    const replacement = defaults[key];
    if (replacement === undefined) {
      throw new Error(`Missing default for parameter ${key}`);
    }
    return replacement;
  });
}

describe("CloudFormation CI stack template (B2 slices 1-2)", () => {
  const { raw, doc } = loadTemplate();
  const parameters = asRecord(doc["Parameters"], "Parameters");
  const conditions = asRecord(doc["Conditions"], "Conditions");
  const rules = asRecord(doc["Rules"], "Rules");
  const resources = asRecord(doc["Resources"], "Resources");
  const outputs = asRecord(doc["Outputs"], "Outputs");

  const defaultValues: Record<string, string> = {};
  for (const [name, definition] of Object.entries(parameters)) {
    const param = asRecord(definition, `Parameters.${name}`);
    if (typeof param["Default"] === "string") {
      defaultValues[name] = param["Default"];
    }
  }

  it("uses CloudFormation 2010-09-09 and stays scoped to OIDC, inert roles, artifact bucket, and conditional budget", () => {
    expect(doc["AWSTemplateFormatVersion"]).toBe("2010-09-09");
    expect(Object.keys(resources).sort()).toEqual([
      "ArtifactsBucket",
      "ArtifactsBucketPolicy",
      "DevDeployRole",
      "GitHubOidcProvider",
      "MonthlyCostBudget",
      "ProdDeployRole",
    ]);

    expect(asRecord(resources["GitHubOidcProvider"], "GitHubOidcProvider")["Type"]).toBe(
      "AWS::IAM::OIDCProvider",
    );
    expect(asRecord(resources["DevDeployRole"], "DevDeployRole")["Type"]).toBe("AWS::IAM::Role");
    expect(asRecord(resources["ProdDeployRole"], "ProdDeployRole")["Type"]).toBe("AWS::IAM::Role");
    expect(asRecord(resources["ArtifactsBucket"], "ArtifactsBucket")["Type"]).toBe(
      "AWS::S3::Bucket",
    );
    expect(asRecord(resources["ArtifactsBucketPolicy"], "ArtifactsBucketPolicy")["Type"]).toBe(
      "AWS::S3::BucketPolicy",
    );
    expect(asRecord(resources["MonthlyCostBudget"], "MonthlyCostBudget")["Type"]).toBe(
      "AWS::Budgets::Budget",
    );
  });

  it("contains no hardcoded AWS account IDs, wildcard trust strings, or literal email addresses", () => {
    // No 12-digit AWS account IDs anywhere in the template (e.g., arn:aws:iam::123456789012:...).
    expect(raw).not.toMatch(/:\d{12}:/);
    // Never allow StringLike or wildcard sub patterns in this template.
    expect(raw).not.toMatch(/\bStringLike\b/);
    expect(raw).not.toMatch(/repo:[^:\s"]+\*/);
    // No literal email addresses anywhere in the template (only regex pattern uses '@').
    expect(raw).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });

  it("constrains repository and environment parameters against wildcards and requires distinct environments", () => {
    expect(defaultValues["GitHubRepository"]).toBe("4moda/yomawari");
    expect(defaultValues["DevEnvironmentName"]).toBe("dev");
    expect(defaultValues["ProdEnvironmentName"]).toBe("prod");
    expect(defaultValues["ExistingGitHubOidcProviderArn"]).toBe("");

    const repoPattern = new RegExp(
      String(asRecord(parameters["GitHubRepository"], "GitHubRepository")["AllowedPattern"]),
    );
    expect(repoPattern.test("4moda/yomawari")).toBe(true);
    expect(repoPattern.test("4moda/*")).toBe(false);
    expect(repoPattern.test("*/yomawari")).toBe(false);
    expect(repoPattern.test("4moda/yomawari:environment:prod")).toBe(false);

    for (const envParamName of ["DevEnvironmentName", "ProdEnvironmentName"]) {
      const envParam = asRecord(parameters[envParamName], envParamName);
      expect(envParam["MinLength"]).toBe(1);
      expect(envParam["MaxLength"]).toBe(64);

      const envPattern = new RegExp(String(envParam["AllowedPattern"]));
      expect(envPattern.test("dev")).toBe(true);
      expect(envPattern.test("prod")).toBe(true);
      expect(envPattern.test("dev-1")).toBe(true);
      expect(envPattern.test("prod_2")).toBe(true);
      expect(envPattern.test("a")).toBe(true);
      expect(envPattern.test("a".repeat(64))).toBe(true);

      // GitHub environment names are case-insensitive; reject uppercase/mixed-case
      // inputs so case-only variants (e.g. "dev" vs "DEV") cannot bypass Fn::Equals.
      expect(envPattern.test("Dev")).toBe(false);
      expect(envPattern.test("DEV")).toBe(false);
      expect(envPattern.test("Prod")).toBe(false);
      expect(envPattern.test("PROD")).toBe(false);
      expect(envPattern.test("dev-A")).toBe(false);

      // Enforce length and character bounds (no empty, overlong, wildcard, or separator chars).
      expect(envPattern.test("")).toBe(false);
      expect(envPattern.test("a".repeat(65))).toBe(false);
      expect(envPattern.test("*")).toBe(false);
      expect(envPattern.test("dev*")).toBe(false);
      expect(envPattern.test("dev:prod")).toBe(false);
      expect(envPattern.test("dev prod")).toBe(false);
      expect(envPattern.test("dev/prod")).toBe(false);
    }

    const oidcArnPattern = new RegExp(
      String(
        asRecord(parameters["ExistingGitHubOidcProviderArn"], "ExistingGitHubOidcProviderArn")[
          "AllowedPattern"
        ],
      ),
    );
    expect(oidcArnPattern.test("")).toBe(true);
    expect(
      oidcArnPattern.test(
        "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com",
      ),
    ).toBe(true);
    expect(oidcArnPattern.test("arn:aws:iam::111122223333:oidc-provider/example.com")).toBe(false);
    expect(oidcArnPattern.test("*")).toBe(false);

    const distinctRule = asRecord(rules["DistinctEnvironments"], "Rules.DistinctEnvironments");
    const assertions = distinctRule["Assertions"];
    expect(Array.isArray(assertions)).toBe(true);
    expect(assertions).toHaveLength(1);
    const firstAssertion = asRecord(
      (assertions as unknown[])[0],
      "DistinctEnvironments.Assertions[0]",
    );
    expect(firstAssertion["Assert"]).toEqual({
      "Fn::Not": [
        {
          "Fn::Equals": [{ Ref: "DevEnvironmentName" }, { Ref: "ProdEnvironmentName" }],
        },
      ],
    });
    expect(typeof firstAssertion["AssertDescription"]).toBe("string");
    expect((firstAssertion["AssertDescription"] as string).length).toBeGreaterThan(0);
  });

  it("configures GitHub OIDC provider conditionally so an existing account provider can be reused", () => {
    expect(conditions["CreateGitHubOidcProvider"]).toEqual({
      "Fn::Equals": [{ Ref: "ExistingGitHubOidcProviderArn" }, ""],
    });

    const provider = asRecord(resources["GitHubOidcProvider"], "GitHubOidcProvider");
    expect(provider["Condition"]).toBe("CreateGitHubOidcProvider");

    const props = asRecord(provider["Properties"], "GitHubOidcProvider.Properties");
    expect(props["Url"]).toBe("https://token.actions.githubusercontent.com");
    expect(props["ClientIdList"]).toEqual(["sts.amazonaws.com"]);
    expect(props["ThumbprintList"]).toBeUndefined();
  });

  it("enforces exact StringEquals environment trust isolation with zero wildcards on dev and prod roles", () => {
    const roleSpecs = [
      {
        logicalId: "DevDeployRole",
        expectedRoleNameSub: "${StackPrefix}-ci-dev",
        expectedSubExpr: "repo:${GitHubRepository}:environment:${DevEnvironmentName}",
        expectedDefaultSub: "repo:4moda/yomawari:environment:dev",
      },
      {
        logicalId: "ProdDeployRole",
        expectedRoleNameSub: "${StackPrefix}-ci-prod",
        expectedSubExpr: "repo:${GitHubRepository}:environment:${ProdEnvironmentName}",
        expectedDefaultSub: "repo:4moda/yomawari:environment:prod",
      },
    ] as const;

    const seenSubs = new Set<string>();
    const seenRoleNames = new Set<string>();

    for (const spec of roleSpecs) {
      const role = asRecord(resources[spec.logicalId], spec.logicalId);
      const props = asRecord(role["Properties"], `${spec.logicalId}.Properties`);

      expect(props["RoleName"]).toEqual({ "Fn::Sub": spec.expectedRoleNameSub });
      seenRoleNames.add(spec.expectedRoleNameSub);

      expect(typeof props["MaxSessionDuration"]).toBe("number");
      expect(props["MaxSessionDuration"]).toBeLessThanOrEqual(3600);

      const trustDoc = asRecord(
        props["AssumeRolePolicyDocument"],
        `${spec.logicalId}.AssumeRolePolicyDocument`,
      );
      expect(trustDoc["Version"]).toBe("2012-10-17");

      const statements = trustDoc["Statement"];
      expect(Array.isArray(statements)).toBe(true);
      expect(statements).toHaveLength(1);

      const stmt = asRecord((statements as unknown[])[0], `${spec.logicalId}.Statement[0]`);
      expect(stmt["Effect"]).toBe("Allow");
      expect(stmt["Action"]).toBe("sts:AssumeRoleWithWebIdentity");

      // Principal must ONLY be the conditional GitHub OIDC provider ARN.
      const principal = asRecord(stmt["Principal"], `${spec.logicalId}.Principal`);
      expect(Object.keys(principal)).toEqual(["Federated"]);
      expect(principal["Federated"]).toEqual({
        "Fn::If": [
          "CreateGitHubOidcProvider",
          { "Fn::GetAtt": ["GitHubOidcProvider", "Arn"] },
          { Ref: "ExistingGitHubOidcProviderArn" },
        ],
      });

      // Condition must ONLY use StringEquals with exact aud and sub claims.
      const condition = asRecord(stmt["Condition"], `${spec.logicalId}.Condition`);
      expect(Object.keys(condition)).toEqual(["StringEquals"]);

      const stringEquals = asRecord(condition["StringEquals"], `${spec.logicalId}.StringEquals`);
      expect(Object.keys(stringEquals).sort()).toEqual([
        "token.actions.githubusercontent.com:aud",
        "token.actions.githubusercontent.com:sub",
      ]);
      expect(stringEquals["token.actions.githubusercontent.com:aud"]).toBe("sts.amazonaws.com");

      const subClaim = asRecord(
        stringEquals["token.actions.githubusercontent.com:sub"],
        `${spec.logicalId}.sub`,
      );
      expect(subClaim).toEqual({ "Fn::Sub": spec.expectedSubExpr });

      const resolvedSub = resolveDefaultSub(spec.expectedSubExpr, defaultValues);
      expect(resolvedSub).toBe(spec.expectedDefaultSub);
      expect(resolvedSub).not.toMatch(/[*?]/);
      seenSubs.add(resolvedSub);
    }

    expect(seenSubs.size).toBe(2);
    expect(seenRoleNames.size).toBe(2);
  });

  it("keeps both IAM deploy roles intentionally inert with no attached permissions in this slice", () => {
    for (const logicalId of ["DevDeployRole", "ProdDeployRole"]) {
      const role = asRecord(resources[logicalId], logicalId);
      const props = asRecord(role["Properties"], `${logicalId}.Properties`);

      expect(props["ManagedPolicyArns"]).toBeUndefined();
      expect(props["Policies"]).toBeUndefined();
      expect(props["PermissionsBoundary"]).toBeUndefined();
    }
  });

  it("enforces private S3 artifact bucket security, retention, and no release-asset expiration", () => {
    const bucket = asRecord(resources["ArtifactsBucket"], "ArtifactsBucket");
    expect(bucket["DeletionPolicy"]).toBe("Retain");
    expect(bucket["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(bucket["Properties"], "ArtifactsBucket.Properties");

    // No hardcoded bucket name, ACLs, website hosting, or CORS.
    expect(props["BucketName"]).toBeUndefined();
    expect(props["AccessControl"]).toBeUndefined();
    expect(props["WebsiteConfiguration"]).toBeUndefined();
    expect(props["CorsConfiguration"]).toBeUndefined();

    // Full private BlockPublicAccess.
    expect(props["PublicAccessBlockConfiguration"]).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });

    // Default server-side encryption.
    expect(props["BucketEncryption"]).toEqual({
      ServerSideEncryptionConfiguration: [
        {
          ServerSideEncryptionByDefault: {
            SSEAlgorithm: "AES256",
          },
        },
      ],
    });

    // Bucket owner enforced (ACLs disabled).
    expect(props["OwnershipControls"]).toEqual({
      Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
    });

    // Versioning enabled to protect immutable release artifacts.
    expect(props["VersioningConfiguration"]).toEqual({
      Status: "Enabled",
    });

    // Lifecycle rules may only abort incomplete multipart uploads; never expire
    // immutable objects or noncurrent versions needed for dev->prod / rollback.
    const lifecycle = asRecord(
      props["LifecycleConfiguration"],
      "ArtifactsBucket.LifecycleConfiguration",
    );
    const lifecycleRules = lifecycle["Rules"];
    expect(Array.isArray(lifecycleRules)).toBe(true);
    expect(lifecycleRules).toHaveLength(1);

    for (const rawRule of lifecycleRules as unknown[]) {
      const rule = asRecord(rawRule, "ArtifactsBucket.LifecycleConfiguration.Rule");
      expect(rule["Status"]).toBe("Enabled");
      expect(rule["ExpirationInDays"]).toBeUndefined();
      expect(rule["ExpirationDate"]).toBeUndefined();
      expect(rule["NoncurrentVersionExpiration"]).toBeUndefined();
      expect(rule["NoncurrentVersionExpirationInDays"]).toBeUndefined();
      expect(rule["ExpiredObjectDeleteMarker"]).toBeUndefined();

      const abort = asRecord(
        rule["AbortIncompleteMultipartUpload"],
        "Rule.AbortIncompleteMultipartUpload",
      );
      expect(typeof abort["DaysAfterInitiation"]).toBe("number");
      expect(abort["DaysAfterInitiation"]).toBeGreaterThan(0);
    }
  });

  it("enforces TLS-only access on the artifact bucket without granting any Allow statements", () => {
    const policy = asRecord(resources["ArtifactsBucketPolicy"], "ArtifactsBucketPolicy");
    expect(policy["DeletionPolicy"]).toBe("Retain");
    expect(policy["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(policy["Properties"], "ArtifactsBucketPolicy.Properties");
    expect(props["Bucket"]).toEqual({ Ref: "ArtifactsBucket" });

    const policyDoc = asRecord(props["PolicyDocument"], "ArtifactsBucketPolicy.PolicyDocument");
    expect(policyDoc["Version"]).toBe("2012-10-17");

    const statements = policyDoc["Statement"];
    expect(Array.isArray(statements)).toBe(true);
    expect(statements).toHaveLength(1);

    const stmt = asRecord((statements as unknown[])[0], "ArtifactsBucketPolicy.Statement[0]");
    expect(stmt["Effect"]).toBe("Deny");
    expect(stmt["Principal"]).toBe("*");
    expect(stmt["Action"]).toBe("s3:*");
    expect(stmt["Resource"]).toEqual([
      { "Fn::GetAtt": ["ArtifactsBucket", "Arn"] },
      { "Fn::Sub": "${ArtifactsBucket.Arn}/*" },
    ]);
    expect(stmt["Condition"]).toEqual({
      Bool: {
        "aws:SecureTransport": false,
      },
    });
  });

  it("defines an opt-in account monthly AWS Budgets guardrail with safe bounds and operator-supplied inputs", () => {
    const enableParam = asRecord(parameters["EnableMonthlyBudget"], "EnableMonthlyBudget");
    expect(enableParam["Type"]).toBe("String");
    expect(enableParam["Default"]).toBe("false");
    expect(enableParam["AllowedValues"]).toEqual(["false", "true"]);

    const limitParam = asRecord(parameters["MonthlyBudgetLimitUsd"], "MonthlyBudgetLimitUsd");
    expect(limitParam["Type"]).toBe("Number");
    expect(limitParam["Default"]).toBe(10);
    expect(limitParam["MinValue"]).toBe(1);
    expect(limitParam["MaxValue"]).toBe(1000);
    // Schema bounds must reject zero, negative values, and fractions below 1 (0 < a < 1)
    // directly without relying on Rules Fn::Equals coercion.
    expect(Number(limitParam["Default"])).toBeGreaterThanOrEqual(Number(limitParam["MinValue"]));
    expect(Number(limitParam["Default"])).toBeLessThanOrEqual(Number(limitParam["MaxValue"]));
    expect(0).toBeLessThan(Number(limitParam["MinValue"]));
    expect(0.5).toBeLessThan(Number(limitParam["MinValue"]));
    expect(1001).toBeGreaterThan(Number(limitParam["MaxValue"]));

    const emailParam = asRecord(parameters["BudgetAlertEmail"], "BudgetAlertEmail");
    expect(emailParam["Type"]).toBe("String");
    expect(emailParam["Default"]).toBe("");
    expect(emailParam["NoEcho"]).toBe(true);
    expect(emailParam["MaxLength"]).toBe(254);

    const emailPattern = new RegExp(String(emailParam["AllowedPattern"]));
    expect(emailPattern.test("")).toBe(true);
    expect(emailPattern.test("alerts@example.invalid")).toBe(true);
    expect(emailPattern.test("ops+budget@sub.example.invalid")).toBe(true);
    expect(emailPattern.test("not-an-email")).toBe(false);
    expect(emailPattern.test("alerts@localhost")).toBe(false);
    expect(emailPattern.test("alerts @example.invalid")).toBe(false);
    expect(emailPattern.test("*@example.invalid")).toBe(false);

    const thresholdParam = asRecord(
      parameters["MonthlyBudgetAlertThresholdPercent"],
      "MonthlyBudgetAlertThresholdPercent",
    );
    expect(thresholdParam["Type"]).toBe("Number");
    expect(thresholdParam["Default"]).toBe(80);
    expect(thresholdParam["MinValue"]).toBe(1);
    expect(thresholdParam["MaxValue"]).toBe(100);

    // Cross-parameter rule ensures opting in requires an explicit valid email;
    // MonthlyBudgetLimitUsd bounds (1-1000) are enforced by parameter schema itself.
    expect(Object.keys(rules).sort()).toEqual([
      "DistinctEnvironments",
      "MonthlyBudgetRequiresAlertEmail",
    ]);
    const budgetRule = asRecord(
      rules["MonthlyBudgetRequiresAlertEmail"],
      "Rules.MonthlyBudgetRequiresAlertEmail",
    );
    expect(budgetRule["RuleCondition"]).toEqual({
      "Fn::Equals": [{ Ref: "EnableMonthlyBudget" }, "true"],
    });
    const budgetAssertions = budgetRule["Assertions"];
    expect(Array.isArray(budgetAssertions)).toBe(true);
    expect(budgetAssertions).toHaveLength(1);

    const emailAssertion = asRecord(
      (budgetAssertions as unknown[])[0],
      "MonthlyBudgetRequiresAlertEmail.Assertions[0]",
    );
    expect(emailAssertion["Assert"]).toEqual({
      "Fn::Not": [{ "Fn::Equals": [{ Ref: "BudgetAlertEmail" }, ""] }],
    });
    expect(typeof emailAssertion["AssertDescription"]).toBe("string");
    expect((emailAssertion["AssertDescription"] as string).length).toBeGreaterThan(0);

    // Condition gates resource creation so B1's manual budget is not duplicated by default.
    expect(conditions["CreateMonthlyBudget"]).toEqual({
      "Fn::Equals": [{ Ref: "EnableMonthlyBudget" }, "true"],
    });

    const budget = asRecord(resources["MonthlyCostBudget"], "MonthlyCostBudget");
    expect(budget["Condition"]).toBe("CreateMonthlyBudget");

    const props = asRecord(budget["Properties"], "MonthlyCostBudget.Properties");
    expect(props["Budget"]).toEqual({
      BudgetName: { "Fn::Sub": "${StackPrefix}-monthly-cost-budget" },
      BudgetType: "COST",
      TimeUnit: "MONTHLY",
      BudgetLimit: {
        Amount: { Ref: "MonthlyBudgetLimitUsd" },
        Unit: "USD",
      },
    });
    expect(props["NotificationsWithSubscribers"]).toEqual([
      {
        Notification: {
          NotificationType: "ACTUAL",
          ComparisonOperator: "GREATER_THAN",
          Threshold: { Ref: "MonthlyBudgetAlertThresholdPercent" },
          ThresholdType: "PERCENTAGE",
        },
        Subscribers: [
          {
            SubscriptionType: "EMAIL",
            Address: { Ref: "BudgetAlertEmail" },
          },
        ],
      },
    ]);
  });

  it("exports OIDC provider, inert roles, artifact bucket, and conditional budget name as stack outputs", () => {
    expect(Object.keys(outputs).sort()).toEqual([
      "ArtifactsBucketArn",
      "ArtifactsBucketName",
      "DevDeployRoleArn",
      "GitHubOidcProviderArn",
      "MonthlyCostBudgetName",
      "ProdDeployRoleArn",
    ]);

    expect(
      asRecord(outputs["GitHubOidcProviderArn"], "Outputs.GitHubOidcProviderArn")["Value"],
    ).toEqual({
      "Fn::If": [
        "CreateGitHubOidcProvider",
        { "Fn::GetAtt": ["GitHubOidcProvider", "Arn"] },
        { Ref: "ExistingGitHubOidcProviderArn" },
      ],
    });
    expect(asRecord(outputs["DevDeployRoleArn"], "Outputs.DevDeployRoleArn")["Value"]).toEqual({
      "Fn::GetAtt": ["DevDeployRole", "Arn"],
    });
    expect(asRecord(outputs["ProdDeployRoleArn"], "Outputs.ProdDeployRoleArn")["Value"]).toEqual({
      "Fn::GetAtt": ["ProdDeployRole", "Arn"],
    });
    expect(
      asRecord(outputs["ArtifactsBucketName"], "Outputs.ArtifactsBucketName")["Value"],
    ).toEqual({
      Ref: "ArtifactsBucket",
    });
    expect(asRecord(outputs["ArtifactsBucketArn"], "Outputs.ArtifactsBucketArn")["Value"]).toEqual({
      "Fn::GetAtt": ["ArtifactsBucket", "Arn"],
    });

    const budgetOutput = asRecord(
      outputs["MonthlyCostBudgetName"],
      "Outputs.MonthlyCostBudgetName",
    );
    expect(budgetOutput["Condition"]).toBe("CreateMonthlyBudget");
    expect(budgetOutput["Value"]).toEqual({ Ref: "MonthlyCostBudget" });
  });
});
