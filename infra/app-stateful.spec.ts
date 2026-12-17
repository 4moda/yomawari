import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const APP_STATEFUL_TEMPLATE_PATH = resolve(REPO_ROOT, "infra/app-stateful.yaml");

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
  const raw = readFileSync(APP_STATEFUL_TEMPLATE_PATH, "utf8");
  const parsed: unknown = parse(raw);
  return { raw, doc: asRecord(parsed, "infra/app-stateful.yaml") };
}

function resolveSub(template: string, values: Record<string, string>): string {
  return template.replace(/\$\{([^}]+)\}/g, (_, key: string) => {
    const replacement = values[key];
    if (replacement === undefined) {
      throw new Error(`Missing substitution value for ${key}`);
    }
    return replacement;
  });
}

describe("CloudFormation app-<env>-stateful foundation template (B2 #179 slice 1)", () => {
  const { raw, doc } = loadTemplate();
  const parameters = asRecord(doc["Parameters"], "Parameters");
  const resources = asRecord(doc["Resources"], "Resources");
  const outputs = asRecord(doc["Outputs"], "Outputs");

  it("uses CloudFormation 2010-09-09 and stays strictly scoped to web origin S3, domain state DynamoDB, and KMS refresh-token key seam", () => {
    expect(doc["AWSTemplateFormatVersion"]).toBe("2010-09-09");
    expect(Object.keys(resources).sort()).toEqual([
      "AppStateTable",
      "SessionRefreshTokenKey",
      "SessionRefreshTokenKeyAlias",
      "WebOriginBucket",
      "WebOriginBucketPolicy",
    ]);

    expect(asRecord(resources["WebOriginBucket"], "WebOriginBucket")["Type"]).toBe(
      "AWS::S3::Bucket",
    );
    expect(asRecord(resources["WebOriginBucketPolicy"], "WebOriginBucketPolicy")["Type"]).toBe(
      "AWS::S3::BucketPolicy",
    );
    expect(asRecord(resources["AppStateTable"], "AppStateTable")["Type"]).toBe(
      "AWS::DynamoDB::Table",
    );
    expect(asRecord(resources["SessionRefreshTokenKey"], "SessionRefreshTokenKey")["Type"]).toBe(
      "AWS::KMS::Key",
    );
    expect(
      asRecord(resources["SessionRefreshTokenKeyAlias"], "SessionRefreshTokenKeyAlias")["Type"],
    ).toBe("AWS::KMS::Alias");

    // Ensure no out-of-scope AWS service types appear anywhere in the template.
    for (const forbiddenTypePrefix of [
      "AWS::CloudFront::",
      "AWS::IAM::",
      "AWS::Lambda::",
      "AWS::ApiGateway",
      "AWS::SQS::",
      "AWS::SNS::",
      "AWS::Scheduler::",
      "AWS::Logs::",
      "AWS::Route53::",
      "AWS::CertificateManager::",
    ]) {
      expect(raw).not.toContain(forbiddenTypePrefix);
    }
  });

  it("contains no hardcoded AWS account IDs, endpoints, domains, or email addresses", () => {
    expect(raw).not.toMatch(/:\d{12}:/);
    expect(raw).not.toMatch(/https?:\/\//i);
    expect(raw).not.toMatch(/\.amazonaws\.com/i);
    expect(raw).not.toMatch(/\.cloudfront\.net/i);
    expect(raw).not.toMatch(/\.evetech\.net/i);
    expect(raw).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });

  it("enforces explicit dev/prod isolation parameters with no implicit environment default", () => {
    expect(Object.keys(parameters).sort()).toEqual(["Environment", "StackPrefix"]);

    const stackPrefix = asRecord(parameters["StackPrefix"], "Parameters.StackPrefix");
    expect(stackPrefix["Type"]).toBe("String");
    expect(stackPrefix["Default"]).toBe("yomawari");
    const prefixPattern = new RegExp(String(stackPrefix["AllowedPattern"]));
    expect(prefixPattern.test("yomawari")).toBe(true);
    expect(prefixPattern.test("yomawari-2")).toBe(true);
    expect(prefixPattern.test("Yomawari")).toBe(false);
    expect(prefixPattern.test("a")).toBe(false);
    expect(prefixPattern.test("yomawari*")).toBe(false);

    const envParam = asRecord(parameters["Environment"], "Parameters.Environment");
    expect(envParam["Type"]).toBe("String");
    expect(envParam["Default"]).toBeUndefined();
    expect(envParam["AllowedValues"]).toEqual(["dev", "prod"]);

    // Verify environment-scoped physical names stay distinct between dev and prod.
    const tableProps = asRecord(
      asRecord(resources["AppStateTable"], "AppStateTable")["Properties"],
      "AppStateTable.Properties",
    );
    const tableNameExpr = String(asRecord(tableProps["TableName"], "TableName")["Fn::Sub"]);
    const devTableName = resolveSub(tableNameExpr, { StackPrefix: "yomawari", Environment: "dev" });
    const prodTableName = resolveSub(tableNameExpr, {
      StackPrefix: "yomawari",
      Environment: "prod",
    });
    expect(devTableName).toBe("yomawari-app-dev-state");
    expect(prodTableName).toBe("yomawari-app-prod-state");
    expect(devTableName).not.toBe(prodTableName);

    const aliasProps = asRecord(
      asRecord(resources["SessionRefreshTokenKeyAlias"], "SessionRefreshTokenKeyAlias")[
        "Properties"
      ],
      "SessionRefreshTokenKeyAlias.Properties",
    );
    const aliasNameExpr = String(asRecord(aliasProps["AliasName"], "AliasName")["Fn::Sub"]);
    const devAliasName = resolveSub(aliasNameExpr, { StackPrefix: "yomawari", Environment: "dev" });
    const prodAliasName = resolveSub(aliasNameExpr, {
      StackPrefix: "yomawari",
      Environment: "prod",
    });
    expect(devAliasName).toBe("alias/yomawari-app-dev-session-refresh-token");
    expect(prodAliasName).toBe("alias/yomawari-app-prod-session-refresh-token");
    expect(devAliasName).not.toBe(prodAliasName);

    // Tagged stateful resources must carry the Environment tag referencing Environment.
    for (const logicalId of ["WebOriginBucket", "AppStateTable", "SessionRefreshTokenKey"]) {
      const props = asRecord(
        asRecord(resources[logicalId], logicalId)["Properties"],
        `${logicalId}.Properties`,
      );
      const tags = props["Tags"];
      expect(Array.isArray(tags)).toBe(true);
      expect(tags).toContainEqual({ Key: "Environment", Value: { Ref: "Environment" } });
      expect(tags).toContainEqual({ Key: "Project", Value: { Ref: "StackPrefix" } });
      expect(tags).toContainEqual({ Key: "Service", Value: "app" });
      expect(tags).toContainEqual({ Key: "ManagedBy", Value: "cloudformation" });
    }
  });

  it("enforces private web origin S3 security, versioning, retention, and no website hosting or asset expiration", () => {
    const bucket = asRecord(resources["WebOriginBucket"], "WebOriginBucket");
    expect(bucket["DeletionPolicy"]).toBe("Retain");
    expect(bucket["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(bucket["Properties"], "WebOriginBucket.Properties");

    // No hardcoded bucket name, ACLs, public website hosting, or CORS.
    expect(props["BucketName"]).toBeUndefined();
    expect(props["AccessControl"]).toBeUndefined();
    expect(props["WebsiteConfiguration"]).toBeUndefined();
    expect(props["CorsConfiguration"]).toBeUndefined();

    expect(props["PublicAccessBlockConfiguration"]).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });

    expect(props["BucketEncryption"]).toEqual({
      ServerSideEncryptionConfiguration: [
        {
          ServerSideEncryptionByDefault: {
            SSEAlgorithm: "AES256",
          },
        },
      ],
    });

    expect(props["OwnershipControls"]).toEqual({
      Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
    });

    expect(props["VersioningConfiguration"]).toEqual({
      Status: "Enabled",
    });

    const lifecycle = asRecord(
      props["LifecycleConfiguration"],
      "WebOriginBucket.LifecycleConfiguration",
    );
    const lifecycleRules = lifecycle["Rules"];
    expect(Array.isArray(lifecycleRules)).toBe(true);
    expect(lifecycleRules).toHaveLength(1);

    for (const rawRule of lifecycleRules as unknown[]) {
      const rule = asRecord(rawRule, "WebOriginBucket.LifecycleConfiguration.Rule");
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

  it("enforces TLS-only access on the web origin bucket with no Allow statements yet", () => {
    const policy = asRecord(resources["WebOriginBucketPolicy"], "WebOriginBucketPolicy");
    expect(policy["DeletionPolicy"]).toBe("Retain");
    expect(policy["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(policy["Properties"], "WebOriginBucketPolicy.Properties");
    expect(props["Bucket"]).toEqual({ Ref: "WebOriginBucket" });

    const policyDoc = asRecord(props["PolicyDocument"], "WebOriginBucketPolicy.PolicyDocument");
    expect(policyDoc["Version"]).toBe("2012-10-17");

    const statements = policyDoc["Statement"];
    expect(Array.isArray(statements)).toBe(true);
    expect(statements).toHaveLength(1);

    const stmt = asRecord((statements as unknown[])[0], "WebOriginBucketPolicy.Statement[0]");
    expect(stmt["Effect"]).toBe("Deny");
    expect(stmt["Principal"]).toBe("*");
    expect(stmt["Action"]).toBe("s3:*");
    expect(stmt["Resource"]).toEqual([
      { "Fn::GetAtt": ["WebOriginBucket", "Arn"] },
      { "Fn::Sub": "${WebOriginBucket.Arn}/*" },
    ]);
    expect(stmt["Condition"]).toEqual({
      Bool: {
        "aws:SecureTransport": false,
      },
    });
  });

  it("configures DynamoDB domain aggregate state table with string pk, expiresAt TTL, encryption, PITR, and deletion/retention protections", () => {
    const table = asRecord(resources["AppStateTable"], "AppStateTable");
    expect(table["DeletionPolicy"]).toBe("Retain");
    expect(table["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(table["Properties"], "AppStateTable.Properties");
    expect(props["TableName"]).toEqual({ "Fn::Sub": "${StackPrefix}-app-${Environment}-state" });
    expect(props["BillingMode"]).toBe("PAY_PER_REQUEST");
    expect(props["TableClass"]).toBe("STANDARD");

    // String pk only; no sort key, GSI, or LSI in this domain aggregate state table.
    expect(props["AttributeDefinitions"]).toEqual([{ AttributeName: "pk", AttributeType: "S" }]);
    expect(props["KeySchema"]).toEqual([{ AttributeName: "pk", KeyType: "HASH" }]);
    expect(props["GlobalSecondaryIndexes"]).toBeUndefined();
    expect(props["LocalSecondaryIndexes"]).toBeUndefined();

    // Epoch-seconds TTL attribute for records with expiry (e.g., sessions).
    expect(props["TimeToLiveSpecification"]).toEqual({
      AttributeName: "expiresAt",
      Enabled: true,
    });

    // Encrypted at rest using AWS-managed DynamoDB KMS key (decoupled from SessionRefreshTokenKey).
    expect(props["SSESpecification"]).toEqual({
      SSEEnabled: true,
      SSEType: "KMS",
    });

    // Restore and deletion protections.
    expect(props["PointInTimeRecoverySpecification"]).toEqual({
      PointInTimeRecoveryEnabled: true,
    });
    expect(props["DeletionProtectionEnabled"]).toBe(true);
  });

  it("configures a retained annually rotating symmetric KMS session-refresh token key seam with default same-account IAM delegation policy and no direct app role grants", () => {
    // Retain protects against stack delete/replace (not intentional out-of-band ScheduleKeyDeletion).
    const key = asRecord(resources["SessionRefreshTokenKey"], "SessionRefreshTokenKey");
    expect(key["DeletionPolicy"]).toBe("Retain");
    expect(key["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(key["Properties"], "SessionRefreshTokenKey.Properties");
    expect(props["Enabled"]).toBe(true);
    expect(props["EnableKeyRotation"]).toBe(true);
    expect(props["RotationPeriodInDays"]).toBe(365);
    expect(props["KeySpec"]).toBe("SYMMETRIC_DEFAULT");
    expect(props["KeyUsage"]).toBe("ENCRYPT_DECRYPT");
    expect(props["MultiRegion"]).toBe(false);
    expect(props["PendingWindowInDays"]).toBe(30);

    const keyPolicy = asRecord(props["KeyPolicy"], "SessionRefreshTokenKey.KeyPolicy");
    expect(keyPolicy["Version"]).toBe("2012-10-17");

    const statements = keyPolicy["Statement"];
    expect(Array.isArray(statements)).toBe(true);
    expect(statements).toHaveLength(1);

    // AWS default KMS key policy pattern: account :root ARN + kms:* + Resource "*"
    // (scoped to this key in a key policy) enables same-account IAM delegation;
    // no app role, AWS service principal, or cross-account principal is granted directly here.
    const stmt = asRecord((statements as unknown[])[0], "SessionRefreshTokenKey.Statement[0]");
    expect(stmt["Sid"]).toBe("EnableAccountIamPermissions");
    expect(stmt["Effect"]).toBe("Allow");
    expect(stmt["Action"]).toBe("kms:*");
    expect(stmt["Resource"]).toBe("*");
    expect(stmt["Condition"]).toBeUndefined();

    const principal = asRecord(stmt["Principal"], "SessionRefreshTokenKey.Statement[0].Principal");
    expect(Object.keys(principal)).toEqual(["AWS"]);
    expect(principal["AWS"]).toEqual({
      "Fn::Sub": "arn:${AWS::Partition}:iam::${AWS::AccountId}:root",
    });

    // Mutable convenience alias; downstream IAM policies scope to SessionRefreshTokenKeyArn.
    const alias = asRecord(resources["SessionRefreshTokenKeyAlias"], "SessionRefreshTokenKeyAlias");
    expect(alias["DeletionPolicy"]).toBe("Retain");
    expect(alias["UpdateReplacePolicy"]).toBe("Retain");

    const aliasProps = asRecord(alias["Properties"], "SessionRefreshTokenKeyAlias.Properties");
    expect(aliasProps["AliasName"]).toEqual({
      "Fn::Sub": "alias/${StackPrefix}-app-${Environment}-session-refresh-token",
    });
    expect(aliasProps["TargetKeyId"]).toEqual({ Ref: "SessionRefreshTokenKey" });
  });

  it("exports environment-scoped outputs without cross-stack Export lock-in", () => {
    expect(Object.keys(outputs).sort()).toEqual([
      "AppStateTableArn",
      "AppStateTableName",
      "Environment",
      "SessionRefreshTokenKeyAliasName",
      "SessionRefreshTokenKeyArn",
      "SessionRefreshTokenKeyId",
      "WebOriginBucketArn",
      "WebOriginBucketName",
      "WebOriginBucketRegionalDomainName",
    ]);

    for (const [name, rawOutput] of Object.entries(outputs)) {
      const output = asRecord(rawOutput, `Outputs.${name}`);
      expect(output["Export"]).toBeUndefined();
    }

    expect(asRecord(outputs["Environment"], "Outputs.Environment")["Value"]).toEqual({
      Ref: "Environment",
    });
    expect(
      asRecord(outputs["WebOriginBucketName"], "Outputs.WebOriginBucketName")["Value"],
    ).toEqual({ Ref: "WebOriginBucket" });
    expect(asRecord(outputs["WebOriginBucketArn"], "Outputs.WebOriginBucketArn")["Value"]).toEqual({
      "Fn::GetAtt": ["WebOriginBucket", "Arn"],
    });
    expect(
      asRecord(
        outputs["WebOriginBucketRegionalDomainName"],
        "Outputs.WebOriginBucketRegionalDomainName",
      )["Value"],
    ).toEqual({
      "Fn::GetAtt": ["WebOriginBucket", "RegionalDomainName"],
    });
    expect(asRecord(outputs["AppStateTableName"], "Outputs.AppStateTableName")["Value"]).toEqual({
      Ref: "AppStateTable",
    });
    expect(asRecord(outputs["AppStateTableArn"], "Outputs.AppStateTableArn")["Value"]).toEqual({
      "Fn::GetAtt": ["AppStateTable", "Arn"],
    });
    expect(
      asRecord(outputs["SessionRefreshTokenKeyId"], "Outputs.SessionRefreshTokenKeyId")["Value"],
    ).toEqual({ Ref: "SessionRefreshTokenKey" });
    expect(
      asRecord(outputs["SessionRefreshTokenKeyArn"], "Outputs.SessionRefreshTokenKeyArn")["Value"],
    ).toEqual({
      "Fn::GetAtt": ["SessionRefreshTokenKey", "Arn"],
    });
    expect(
      asRecord(
        outputs["SessionRefreshTokenKeyAliasName"],
        "Outputs.SessionRefreshTokenKeyAliasName",
      )["Value"],
    ).toEqual({ Ref: "SessionRefreshTokenKeyAlias" });
  });
});
