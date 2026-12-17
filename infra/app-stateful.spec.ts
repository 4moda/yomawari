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

describe("CloudFormation app-<env>-stateful foundation template (B2 #179 slices 1-2)", () => {
  const { raw, doc } = loadTemplate();
  const parameters = asRecord(doc["Parameters"], "Parameters");
  const resources = asRecord(doc["Resources"], "Resources");
  const outputs = asRecord(doc["Outputs"], "Outputs");

  it("uses CloudFormation 2010-09-09 and stays strictly scoped to slice 1-2 stateful resources with no policies or runtime integrations", () => {
    expect(doc["AWSTemplateFormatVersion"]).toBe("2010-09-09");
    expect(Object.keys(resources).sort()).toEqual([
      "AppStateTable",
      "FanoutDeadLetterQueue",
      "FanoutQueue",
      "SessionRefreshTokenKey",
      "SessionRefreshTokenKeyAlias",
      "WebOriginBucket",
      "WebOriginBucketPolicy",
      "WebSocketConnectionsTable",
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
    expect(
      asRecord(resources["WebSocketConnectionsTable"], "WebSocketConnectionsTable")["Type"],
    ).toBe("AWS::DynamoDB::Table");
    expect(asRecord(resources["FanoutQueue"], "FanoutQueue")["Type"]).toBe("AWS::SQS::Queue");
    expect(asRecord(resources["FanoutDeadLetterQueue"], "FanoutDeadLetterQueue")["Type"]).toBe(
      "AWS::SQS::Queue",
    );
    expect(asRecord(resources["SessionRefreshTokenKey"], "SessionRefreshTokenKey")["Type"]).toBe(
      "AWS::KMS::Key",
    );
    expect(
      asRecord(resources["SessionRefreshTokenKeyAlias"], "SessionRefreshTokenKeyAlias")["Type"],
    ).toBe("AWS::KMS::Alias");

    // Ensure no out-of-scope AWS service types or SQS queue policies appear anywhere in the template.
    for (const forbiddenType of [
      "AWS::CloudFront::",
      "AWS::IAM::",
      "AWS::Lambda::",
      "AWS::ApiGateway",
      "AWS::SQS::QueuePolicy",
      "AWS::SNS::",
      "AWS::Scheduler::",
      "AWS::Logs::",
      "AWS::Route53::",
      "AWS::CertificateManager::",
    ]) {
      expect(raw).not.toContain(forbiddenType);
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

    const wsTableProps = asRecord(
      asRecord(resources["WebSocketConnectionsTable"], "WebSocketConnectionsTable")["Properties"],
      "WebSocketConnectionsTable.Properties",
    );
    const wsTableNameExpr = String(asRecord(wsTableProps["TableName"], "TableName")["Fn::Sub"]);
    const devWsTableName = resolveSub(wsTableNameExpr, {
      StackPrefix: "yomawari",
      Environment: "dev",
    });
    const prodWsTableName = resolveSub(wsTableNameExpr, {
      StackPrefix: "yomawari",
      Environment: "prod",
    });
    expect(devWsTableName).toBe("yomawari-app-dev-ws-connections");
    expect(prodWsTableName).toBe("yomawari-app-prod-ws-connections");
    expect(devWsTableName).not.toBe(prodWsTableName);
    expect(devWsTableName).not.toBe(devTableName);
    expect(prodWsTableName).not.toBe(prodTableName);

    const fanoutQueueProps = asRecord(
      asRecord(resources["FanoutQueue"], "FanoutQueue")["Properties"],
      "FanoutQueue.Properties",
    );
    const fanoutQueueNameExpr = String(
      asRecord(fanoutQueueProps["QueueName"], "FanoutQueue.QueueName")["Fn::Sub"],
    );
    const devFanoutQueueName = resolveSub(fanoutQueueNameExpr, {
      StackPrefix: "yomawari",
      Environment: "dev",
    });
    const prodFanoutQueueName = resolveSub(fanoutQueueNameExpr, {
      StackPrefix: "yomawari",
      Environment: "prod",
    });
    expect(devFanoutQueueName).toBe("yomawari-app-dev-fanout");
    expect(prodFanoutQueueName).toBe("yomawari-app-prod-fanout");
    expect(devFanoutQueueName).not.toBe(prodFanoutQueueName);

    const dlqProps = asRecord(
      asRecord(resources["FanoutDeadLetterQueue"], "FanoutDeadLetterQueue")["Properties"],
      "FanoutDeadLetterQueue.Properties",
    );
    const dlqNameExpr = String(
      asRecord(dlqProps["QueueName"], "FanoutDeadLetterQueue.QueueName")["Fn::Sub"],
    );
    const devDlqName = resolveSub(dlqNameExpr, { StackPrefix: "yomawari", Environment: "dev" });
    const prodDlqName = resolveSub(dlqNameExpr, { StackPrefix: "yomawari", Environment: "prod" });
    expect(devDlqName).toBe("yomawari-app-dev-fanout-dlq");
    expect(prodDlqName).toBe("yomawari-app-prod-fanout-dlq");
    expect(devDlqName).not.toBe(prodDlqName);

    // Tagged stateful resources must carry the Environment tag referencing Environment.
    for (const logicalId of [
      "WebOriginBucket",
      "AppStateTable",
      "WebSocketConnectionsTable",
      "FanoutQueue",
      "FanoutDeadLetterQueue",
      "SessionRefreshTokenKey",
    ]) {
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

  it("configures separate DynamoDB WebSocket connection metadata table with sharded pk, connection ID sk, KEYS_ONLY sessionHash GSI, expiresAt TTL, and AppStateTable-consistent protections", () => {
    const table = asRecord(resources["WebSocketConnectionsTable"], "WebSocketConnectionsTable");
    expect(table["DeletionPolicy"]).toBe("Retain");
    expect(table["UpdateReplacePolicy"]).toBe("Retain");

    const props = asRecord(table["Properties"], "WebSocketConnectionsTable.Properties");
    expect(props["TableName"]).toEqual({
      "Fn::Sub": "${StackPrefix}-app-${Environment}-ws-connections",
    });
    expect(props["BillingMode"]).toBe("PAY_PER_REQUEST");
    expect(props["TableClass"]).toBe("STANDARD");

    // Base key: pk (connection#0..7) + sk (connectionId); GSI key: sessionHash only (no auth secrets).
    expect(props["AttributeDefinitions"]).toEqual([
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
      { AttributeName: "sessionHash", AttributeType: "S" },
    ]);
    expect(props["KeySchema"]).toEqual([
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ]);
    expect(props["LocalSecondaryIndexes"]).toBeUndefined();

    const gsis = props["GlobalSecondaryIndexes"];
    expect(Array.isArray(gsis)).toBe(true);
    expect(gsis).toHaveLength(1);
    const sessionHashGsi = asRecord(
      (gsis as unknown[])[0],
      "WebSocketConnectionsTable.GlobalSecondaryIndexes[0]",
    );
    expect(sessionHashGsi["IndexName"]).toBe("sessionHash-index");
    expect(sessionHashGsi["KeySchema"]).toEqual([
      { AttributeName: "sessionHash", KeyType: "HASH" },
    ]);
    // Minimum projection (KEYS_ONLY) projects only base keys (pk, sk) + sessionHash for removal.
    expect(sessionHashGsi["Projection"]).toEqual({
      ProjectionType: "KEYS_ONLY",
    });

    // Epoch-seconds TTL attribute for background cleanup (not runtime auth authority).
    expect(props["TimeToLiveSpecification"]).toEqual({
      AttributeName: "expiresAt",
      Enabled: true,
    });

    // Encrypted at rest using AWS-managed DynamoDB KMS key (decoupled from SessionRefreshTokenKey).
    expect(props["SSESpecification"]).toEqual({
      SSEEnabled: true,
      SSEType: "KMS",
    });

    // Restore and deletion protections consistent with AppStateTable.
    expect(props["PointInTimeRecoverySpecification"]).toEqual({
      PointInTimeRecoveryEnabled: true,
    });
    expect(props["DeletionProtectionEnabled"]).toBe(true);
  });

  it("configures per-environment standard SQS fanout queue and DLQ with 600s/14d retention, SSE-SQS, explicit finite redrive, own-env RedriveAllowPolicy without cycles, and no queue policies", () => {
    const queue = asRecord(resources["FanoutQueue"], "FanoutQueue");
    expect(queue["DeletionPolicy"]).toBe("Retain");
    expect(queue["UpdateReplacePolicy"]).toBe("Retain");

    const queueProps = asRecord(queue["Properties"], "FanoutQueue.Properties");
    expect(queueProps["QueueName"]).toEqual({
      "Fn::Sub": "${StackPrefix}-app-${Environment}-fanout",
    });
    // Standard queue (not FIFO).
    expect(queueProps["FifoQueue"]).toBeUndefined();
    expect(String(asRecord(queueProps["QueueName"], "QueueName")["Fn::Sub"])).not.toMatch(
      /\.fifo$/,
    );
    // 10-minute retention per ADR 0023 & docs/cloud/architecture.md.
    expect(queueProps["MessageRetentionPeriod"]).toBe(600);
    // Explicit shorter starting VisibilityTimeout (60s) leaving headroom within 600s retention
    // (must be sized with actual worker timeout, MaximumBatchingWindowInSeconds, and AWS 6x rule before Lambda wiring).
    expect(typeof queueProps["VisibilityTimeout"]).toBe("number");
    expect(queueProps["VisibilityTimeout"]).toBe(60);
    expect(queueProps["VisibilityTimeout"]).toBeGreaterThan(0);
    expect(queueProps["VisibilityTimeout"]).toBeLessThanOrEqual(600);
    // Encrypted at rest with SQS-managed SSE (no extra KMS grants).
    expect(queueProps["SqsManagedSseEnabled"]).toBe(true);
    expect(queueProps["KmsMasterKeyId"]).toBeUndefined();
    expect(queueProps["RedriveAllowPolicy"]).toBeUndefined();

    // Explicit finite redrive targeting this environment's DLQ.
    const redrivePolicy = asRecord(queueProps["RedrivePolicy"], "FanoutQueue.RedrivePolicy");
    expect(redrivePolicy["deadLetterTargetArn"]).toEqual({
      "Fn::GetAtt": ["FanoutDeadLetterQueue", "Arn"],
    });
    expect(typeof redrivePolicy["maxReceiveCount"]).toBe("number");
    expect(Number.isInteger(redrivePolicy["maxReceiveCount"])).toBe(true);
    expect(redrivePolicy["maxReceiveCount"]).toBe(5);
    expect(redrivePolicy["maxReceiveCount"]).toBeGreaterThanOrEqual(1);
    expect(redrivePolicy["maxReceiveCount"]).toBeLessThanOrEqual(1000);

    // Configured simple visibility budget must stay strictly below source retention to leave
    // headroom for a further receive/redrive decision and queue delay (not a delivery guarantee
    // under queue dwell/backoff).
    const sourceRetention = queueProps["MessageRetentionPeriod"] as number;
    const visibilityTimeout = queueProps["VisibilityTimeout"] as number;
    const maxReceiveCount = redrivePolicy["maxReceiveCount"] as number;
    expect((maxReceiveCount + 1) * visibilityTimeout).toBeLessThan(sourceRetention);

    const dlq = asRecord(resources["FanoutDeadLetterQueue"], "FanoutDeadLetterQueue");
    expect(dlq["DeletionPolicy"]).toBe("Retain");
    expect(dlq["UpdateReplacePolicy"]).toBe("Retain");

    const dlqProps = asRecord(dlq["Properties"], "FanoutDeadLetterQueue.Properties");
    expect(dlqProps["QueueName"]).toEqual({
      "Fn::Sub": "${StackPrefix}-app-${Environment}-fanout-dlq",
    });
    // Standard queue (not FIFO).
    expect(dlqProps["FifoQueue"]).toBeUndefined();
    expect(String(asRecord(dlqProps["QueueName"], "DLQ.QueueName")["Fn::Sub"])).not.toMatch(
      /\.fifo$/,
    );
    // 14-day retention per ADR 0023 & docs/cloud/architecture.md.
    expect(dlqProps["MessageRetentionPeriod"]).toBe(1209600);
    // Encrypted at rest with SQS-managed SSE (no extra KMS grants).
    expect(dlqProps["SqsManagedSseEnabled"]).toBe(true);
    expect(dlqProps["KmsMasterKeyId"]).toBeUndefined();
    expect(dlqProps["RedrivePolicy"]).toBeUndefined();

    // Restrict allowed redrive source strictly to own-env FanoutQueue via deterministic ARN
    // substitution (no Ref/Fn::GetAtt back to FanoutQueue, avoiding any circular dependency).
    const redriveAllowPolicy = asRecord(
      dlqProps["RedriveAllowPolicy"],
      "FanoutDeadLetterQueue.RedriveAllowPolicy",
    );
    expect(redriveAllowPolicy["redrivePermission"]).toBe("byQueue");
    const sourceQueueArns = redriveAllowPolicy["sourceQueueArns"];
    expect(Array.isArray(sourceQueueArns)).toBe(true);
    expect(sourceQueueArns).toHaveLength(1);
    const sourceArnExpr = String(
      asRecord((sourceQueueArns as unknown[])[0], "RedriveAllowPolicy.sourceQueueArns[0]")[
        "Fn::Sub"
      ],
    );
    expect(sourceArnExpr).toBe(
      "arn:${AWS::Partition}:sqs:${AWS::Region}:${AWS::AccountId}:${StackPrefix}-app-${Environment}-fanout",
    );
    expect(sourceArnExpr).not.toContain("FanoutQueue");

    const devSourceArn = resolveSub(sourceArnExpr, {
      "AWS::Partition": "aws",
      "AWS::Region": "ap-northeast-1",
      "AWS::AccountId": "000000000000",
      StackPrefix: "yomawari",
      Environment: "dev",
    });
    const prodSourceArn = resolveSub(sourceArnExpr, {
      "AWS::Partition": "aws",
      "AWS::Region": "ap-northeast-1",
      "AWS::AccountId": "000000000000",
      StackPrefix: "yomawari",
      Environment: "prod",
    });
    expect(devSourceArn).toBe("arn:aws:sqs:ap-northeast-1:000000000000:yomawari-app-dev-fanout");
    expect(prodSourceArn).toBe("arn:aws:sqs:ap-northeast-1:000000000000:yomawari-app-prod-fanout");
    expect(devSourceArn).not.toBe(prodSourceArn);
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
      "FanoutDeadLetterQueueArn",
      "FanoutDeadLetterQueueName",
      "FanoutDeadLetterQueueUrl",
      "FanoutQueueArn",
      "FanoutQueueName",
      "FanoutQueueUrl",
      "SessionRefreshTokenKeyAliasName",
      "SessionRefreshTokenKeyArn",
      "SessionRefreshTokenKeyId",
      "WebOriginBucketArn",
      "WebOriginBucketName",
      "WebOriginBucketRegionalDomainName",
      "WebSocketConnectionsSessionHashIndexName",
      "WebSocketConnectionsTableArn",
      "WebSocketConnectionsTableName",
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
      asRecord(outputs["WebSocketConnectionsTableName"], "Outputs.WebSocketConnectionsTableName")[
        "Value"
      ],
    ).toEqual({ Ref: "WebSocketConnectionsTable" });
    expect(
      asRecord(outputs["WebSocketConnectionsTableArn"], "Outputs.WebSocketConnectionsTableArn")[
        "Value"
      ],
    ).toEqual({
      "Fn::GetAtt": ["WebSocketConnectionsTable", "Arn"],
    });
    expect(
      asRecord(
        outputs["WebSocketConnectionsSessionHashIndexName"],
        "Outputs.WebSocketConnectionsSessionHashIndexName",
      )["Value"],
    ).toBe("sessionHash-index");
    expect(asRecord(outputs["FanoutQueueUrl"], "Outputs.FanoutQueueUrl")["Value"]).toEqual({
      Ref: "FanoutQueue",
    });
    expect(asRecord(outputs["FanoutQueueArn"], "Outputs.FanoutQueueArn")["Value"]).toEqual({
      "Fn::GetAtt": ["FanoutQueue", "Arn"],
    });
    expect(asRecord(outputs["FanoutQueueName"], "Outputs.FanoutQueueName")["Value"]).toEqual({
      "Fn::GetAtt": ["FanoutQueue", "QueueName"],
    });
    expect(
      asRecord(outputs["FanoutDeadLetterQueueUrl"], "Outputs.FanoutDeadLetterQueueUrl")["Value"],
    ).toEqual({ Ref: "FanoutDeadLetterQueue" });
    expect(
      asRecord(outputs["FanoutDeadLetterQueueArn"], "Outputs.FanoutDeadLetterQueueArn")["Value"],
    ).toEqual({
      "Fn::GetAtt": ["FanoutDeadLetterQueue", "Arn"],
    });
    expect(
      asRecord(outputs["FanoutDeadLetterQueueName"], "Outputs.FanoutDeadLetterQueueName")["Value"],
    ).toEqual({
      "Fn::GetAtt": ["FanoutDeadLetterQueue", "QueueName"],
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
