# Infrastructure (`infra/`)

Plain AWS CloudFormation templates for yomawari.

> [!IMPORTANT]
> **Canonical Infrastructure Design (2026-12-17, Issue #179):** See **[docs/cloud/infrastructure-design.md](../docs/cloud/infrastructure-design.md)** (along with [docs/cloud/architecture.md](../docs/cloud/architecture.md), [ADR 0020](../docs/adr/0020-aws-serverless-and-stacks.md), and [ADR 0021](../docs/adr/0021-blue-green-deploy.md)).
>
> **Current Source Status (Split Common & Phase Templates, Source-Only, AWS Un-applied):**
>
> - **Common templates (`infra/cmn/`):**
>   - `infra/cmn/iam-role-ci.template.yaml` (stack: `eve-yomawari-cmn-iam-role-ci`)
>   - `infra/cmn/s3-bucket.template.yaml` (stack: `eve-yomawari-cmn-s3-bucket`)
>   - `infra/cmn/budgets-budget-cost-alert.template.yaml` (stack: `eve-yomawari-cmn-budgets-budget-cost-alert`)
> - **Phase stateful templates (`infra/ph/`, parameterized by explicit `Phase` = `dev` | `prd`):**
>   - `infra/ph/s3-web.template.yaml` (stack: `eve-yomawari-<Phase>-s3-web`)
>   - `infra/ph/dynamodb-table.template.yaml` (stack: `eve-yomawari-<Phase>-dynamodb-table`)
>   - `infra/ph/kms-session-token.template.yaml` (stack: `eve-yomawari-<Phase>-kms-session-token`)
>   - `infra/ph/sqs-queue-fanout.template.yaml` (stack: `eve-yomawari-<Phase>-sqs-queue-fanout`)
> - **Phase stateless templates (`infra/ph/`, parameterized by explicit `Phase` = `dev` | `prd`):**
>   - `infra/ph/apigateway-http.template.yaml` (stack: `eve-yomawari-<Phase>-apigateway-http`)
>   - `infra/ph/lambda-function-api.template.yaml` (stack: `eve-yomawari-<Phase>-lambda-function`; also owns `Retain`-protected `ApiLogGroup` as a Lambda-specific exception)
>   - `infra/ph/iam-role-api.template.yaml` (stack: `eve-yomawari-<Phase>-iam-role`)
> - Legacy `infra/ci.yaml`, `infra/app-stateful.yaml`, and their CloudFormation unit tests (`infra/*.spec.ts`) have been retired. Validation relies on `cfn-lint` (`cfn-lint==1.63.0`) rather than CFn unit tests.
> - Draft PR #251 remains held and untouched; only its encrypted standard SQS fanout queue + scoped DLQ design was reused in `infra/ph/sqs-queue-fanout.template.yaml`, while its separate WebSocket DynamoDB table proposal was discarded in favor of the Phase single-table design.

All taggable resources in `infra/cmn/` and `infra/ph/` carry `Owner: eve` and `Service: yomawari`. Templates omit CloudFormation `Export`s and expose only minimal non-secret `Outputs`.

## Common Templates (`infra/cmn/`, B2 #179)

### 1. `infra/cmn/iam-role-ci.template.yaml` (`eve-yomawari-cmn-iam-role-ci`)

- **Scope:**
  - Conditional `AWS::IAM::OIDCProvider` for `https://token.actions.githubusercontent.com` (`ClientIdList: ["sts.amazonaws.com"]`, `ThumbprintList` omitted because AWS IAM validates GitHub's OIDC endpoint using trusted root CAs).
  - Reuses an existing account OIDC provider when `ExistingGitHubOidcProviderArn` is supplied (`arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com`). Confirm the existing provider includes `sts.amazonaws.com` in its audience list.
  - Two separate, intentionally inert IAM roles (`eve-yomawari-dev-ci-role` and `eve-yomawari-prd-ci-role`) with `MaxSessionDuration: 3600` and `StringEquals`-only trust policies (no `StringLike`, no wildcards, fixed repository and environments):
    - `token.actions.githubusercontent.com:aud` = `sts.amazonaws.com`
    - `token.actions.githubusercontent.com:sub` = `repo:4moda/yomawari:environment:dev` (`DevDeployRole`) or `repo:4moda/yomawari:environment:prd` (`PrdDeployRole`)
  - **Intentionally inert:** No `ManagedPolicyArns` or inline `Policies` are attached (IAM implicit-denies all actions; `sts:GetCallerIdentity` still works natively for OIDC assumption checks). Least-privilege deploy grants scoped to downstream ARNs will be added in a later B2 slice.
- **Outputs (no `Export`):** `GitHubOidcProviderArn`, `DevDeployRoleArn`, `PrdDeployRoleArn`.
- **Prerequisites:**
  - Configure GitHub Environments named `dev` and `prd` (matching the exact lowercase `sub` claims above). If custom OIDC subject templates are enabled on the repository, verify the emitted `sub` claim format before deploying.
  - Production approval implementation (including private-repo alternatives if GitHub Environments Required reviewers is unavailable) remains a separate decision per [docs/cloud/infrastructure-design.md](../docs/cloud/infrastructure-design.md).

### 2. `infra/cmn/s3-bucket.template.yaml` (`eve-yomawari-cmn-s3-bucket`)

- **Scope:**
  - Single consolidated stack for all common S3 buckets of this application (one stack rather than one stack per purpose; Phase-specific web origin and Feed buckets remain separate in `infra/ph/`). Currently only `ArtifactsBucket` exists; any future common buckets would be added here as distinct physical buckets.
  - Private, versioned CI artifact S3 bucket (`ArtifactsBucket`) with collision-safe CloudFormation-generated naming (`BucketName` omitted):
    - `PublicAccessBlockConfiguration` (all four public-access blocks enabled)
    - Default server-side encryption (`SSEAlgorithm: AES256`)
    - `OwnershipControls` (`ObjectOwnership: BucketOwnerEnforced`, ACLs disabled)
    - `VersioningConfiguration` (`Status: Enabled`)
    - `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`
    - `LifecycleConfiguration` aborting incomplete multipart uploads after 7 days only — **no object or noncurrent-version expiration rules**, preserving immutable Lambda bundles and `releases/<tag>/` web assets needed for `dev` → `prd` promotion and rollback (ADR 0021).
  - TLS-only S3 bucket policy (`ArtifactsBucketPolicy`, also `Retain` on delete/replace) denying all `s3:*` requests where `aws:SecureTransport` is `false`.
- **Outputs (no `Export`):** `ArtifactsBucketName`, `ArtifactsBucketArn`.
- **Retention & Reuse:** If a previously retained artifact bucket needs to be brought back under stack management later, use CloudFormation resource import rather than creating a second orphaned bucket.

### 3. `infra/cmn/budgets-budget-cost-alert.template.yaml` (`eve-yomawari-cmn-budgets-budget-cost-alert`)

- **Scope:**
  - Opt-in monthly AWS Budgets cost alert (`MonthlyCostBudget`, named `eve-yomawari-cmn-monthly-cost-alert`), gated by `EnableMonthlyBudget="true"` (`Default: "false"`).
  - Uses official `Budget.FilterExpression` (`And` of tag `Owner=eve` and tag `Service=yomawari`, with `MatchOptions: ["EQUALS"]`) and omits legacy `CostFilters`.
  - Schema-bounded parameters:
    - `MonthlyBudgetLimitUsd`: `1`–`1000` USD (`Default: 10`, inert while disabled)
    - `MonthlyBudgetAlertThresholdPercent`: `1`–`100`% (`Default: 80`, inert while disabled)
    - `BudgetAlertEmail`: `NoEcho: true`, empty by default; required to be a valid email address when `EnableMonthlyBudget="true"` via `AllowedPattern` and CloudFormation `Rules` (`MonthlyBudgetRequiresAlertEmail`).
  - Triggers an `ACTUAL` monthly cost notification (`GREATER_THAN` threshold percentage).
  - **Not a spending cap:** AWS Budgets sends alert notifications only and does not block API calls or stop AWS billing. Hard rate/concurrency guardrails (API Gateway throttling and Lambda reserved concurrency) are configured in downstream stacks (B6 #183).
- **Outputs (no `Export`, no secret values):** `MonthlyCostBudgetName` (conditional on `CreateMonthlyBudget`).
- **Operational Prerequisites (Manual / Out-of-Band, No Automatic Execution):**
  - **Cost Allocation Tags:** Activate the user-defined cost allocation tags **`Owner`** and **`Service`** in the AWS Billing and Cost Management console before relying on tag-filtered budget attribution.
  - **Avoiding Double Ownership with B1 (#178):**
    - **Keep B1's manual budget (default):** Leave `EnableMonthlyBudget=false` and **skip deploying** `eve-yomawari-cmn-budgets-budget-cost-alert` (a CloudFormation stack with zero active resources cannot be created, preventing accidental duplicate budgets).
    - **Migrate to the CloudFormation-managed budget:** Retire or coordinate B1's manual budget first, then deploy with `EnableMonthlyBudget=true`, your chosen `MonthlyBudgetLimitUsd`, optional `MonthlyBudgetAlertThresholdPercent`, and an operator-supplied `BudgetAlertEmail` (never commit real email addresses).

### Manual Operator Deployment — Common Stacks (When Ready)

Deploy each common stack independently in `ap-northeast-1` via a reviewable change set first (`--no-execute-changeset`). Never commit real AWS account IDs, email addresses, or credentials.

```bash
# 1. Common CI IAM/OIDC stack:
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name eve-yomawari-cmn-iam-role-ci \
  --template-file infra/cmn/iam-role-ci.template.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-execute-changeset \
  --parameter-overrides \
    ExistingGitHubOidcProviderArn=

# 2. Common S3 buckets stack (currently ArtifactsBucket):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name eve-yomawari-cmn-s3-bucket \
  --template-file infra/cmn/s3-bucket.template.yaml \
  --no-execute-changeset

# 3. Common monthly AWS Budgets cost alert stack (deploy ONLY when opting in after coordinating B1's manual budget and activating Owner/Service cost allocation tags):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name eve-yomawari-cmn-budgets-budget-cost-alert \
  --template-file infra/cmn/budgets-budget-cost-alert.template.yaml \
  --no-execute-changeset \
  --parameter-overrides \
    EnableMonthlyBudget=true \
    MonthlyBudgetLimitUsd=10 \
    MonthlyBudgetAlertThresholdPercent=80 \
    BudgetAlertEmail=<OPERATOR_EMAIL>
```

Review each generated change set in AWS before executing it.

## Phase Stateful Templates (`infra/ph/`, B2 #179)

Each Phase template requires an explicit `Phase` parameter (`AllowedValues: ["dev", "prd"]`, **no default** — no `StackPrefix` or fixed constant parameters). Deploy separate stacks per Phase (`eve-yomawari-dev-*` and `eve-yomawari-prd-*`) so `dev` and `prd` never share buckets, tables, KMS keys, or queues.

### 1. `infra/ph/s3-web.template.yaml` (`eve-yomawari-<Phase>-s3-web`)

- **Scope:**
  - Phase-specific private, versioned web origin S3 bucket (`WebOriginBucket` + `WebOriginBucketPolicy`), separate from the consolidated common S3 stack (`eve-yomawari-cmn-s3-bucket`). No Feed buckets are created here.
  - Omits `BucketName` so CloudFormation generates a collision-safe globally unique name.
  - `PublicAccessBlockConfiguration` (all four blocks enabled), `SSEAlgorithm: AES256`, `ObjectOwnership: BucketOwnerEnforced` (ACLs disabled), `VersioningConfiguration: Enabled`.
  - `LifecycleConfiguration` aborts incomplete multipart uploads after 7 days only — no object or noncurrent-version expiration rules, preserving rollback safety and assets referenced by open browser tabs (ADR 0021).
  - TLS-only bucket policy (`DenyInsecureTransport` on `aws:SecureTransport: false`) with **no `Allow` statements** and **no public website hosting**. CloudFront OAC read access scoped by exact distribution `aws:SourceArn` will be added with the Phase edge/CloudFront slice.
  - Both bucket and policy set `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`.
- **Outputs (no `Export`):** `Phase`, `WebOriginBucketName`, `WebOriginBucketArn`, `WebOriginBucketRegionalDomainName`.

### 2. `infra/ph/dynamodb-table.template.yaml` (`eve-yomawari-<Phase>-dynamodb-table`)

- **Scope:**
  - Exactly one physical DynamoDB table per Phase (`Table`): `eve-yomawari-prd-table` (`prd`) / `eve-yomawari-dev-table` (`dev`). Strict Phase isolation with no cross-Phase access and no separate WebSocket connections table.
  - `BillingMode: PAY_PER_REQUEST`, `TableClass: STANDARD`.
  - Composite primary key: string `pk` (`HASH`) and string `sk` (`RANGE`), plus DynamoDB TTL enabled on `ttl` (epoch seconds when present; items without expiry omit `ttl`).
  - **No GSIs yet:** `gsi1`, `gsi2`, ... will be added only when justified by a concrete runtime access pattern in a later PR.
  - Server-side encryption enabled with the AWS-managed DynamoDB KMS key (`SSEEnabled: true`, `SSEType: KMS`), decoupled from `SessionRefreshTokenKey`.
  - Point-in-time recovery (`PointInTimeRecoveryEnabled: true`), `DeletionProtectionEnabled: true`, and `DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain`.
- **Outputs (no `Export`):** `Phase`, `TableName`, `TableArn`.

### 3. `infra/ph/kms-session-token.template.yaml` (`eve-yomawari-<Phase>-kms-session-token`)

- **Scope:**
  - Single-region symmetric encryption key (`SessionRefreshTokenKey`: `KeySpec: SYMMETRIC_DEFAULT`, `KeyUsage: ENCRYPT_DECRYPT`, `MultiRegion: false`) dedicated exclusively to application-level encryption of EVE SSO session refresh tokens (ADR 0024).
  - Automatic annual rotation (`EnableKeyRotation: true`, `RotationPeriodInDays: 365`); KMS retains prior backing key material so existing ciphertexts remain decryptable across rotations.
  - Maximum 30-day scheduled-deletion waiting period (`PendingWindowInDays: 30`), `DeletionPolicy: Retain`, and `UpdateReplacePolicy: Retain` on both key and alias (`SessionRefreshTokenKeyAlias`: `alias/eve-yomawari-<Phase>-session-refresh-token`).
  - Uses the AWS KMS [default key policy pattern](https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html) (`Principal.AWS` = `arn:${AWS::Partition}:iam::${AWS::AccountId}:root`, `Action: "kms:*"`, `Resource: "*"` — in a key policy, `Resource: "*"` is scoped exclusively to this key). This enables **same-account IAM delegation** so within-account IAM policies can grant key administration or cryptographic use (`kms:Encrypt` / `kms:Decrypt`). No app/Lambda role is granted directly here, and there are no wildcard principals, AWS service principals, or cross-account grants.
- **Outputs (no `Export`):** `Phase`, `SessionRefreshTokenKeyId`, `SessionRefreshTokenKeyArn`, `SessionRefreshTokenKeyAliasName`.

### 4. `infra/ph/sqs-queue-fanout.template.yaml` (`eve-yomawari-<Phase>-sqs-queue-fanout`)

- **Scope:**
  - Phase-scoped standard SQS queue (`FanoutQueue`: `eve-yomawari-<Phase>-fanout`) and dead-letter queue (`FanoutDeadLetterQueue`: `eve-yomawari-<Phase>-fanout-dlq`) for WebSocket killmail fanout delivery (ADR 0023), both with `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`.
  - Source queue retention: `600`s (10 minutes); DLQ retention: `1209600`s (14 days).
  - Encrypted at rest with SQS-managed SSE (`SqsManagedSseEnabled: true`, SSE-SQS), decoupled from `SessionRefreshTokenKey` with no extra KMS grants.
  - Explicit finite redrive (`RedrivePolicy` with `maxReceiveCount: 5`) from `FanoutQueue` to `FanoutDeadLetterQueue`, and restrictive `RedriveAllowPolicy` (`redrivePermission: byQueue`) on `FanoutDeadLetterQueue` scoping allowed redrive sources strictly to that Phase's `FanoutQueue` ARN via deterministic `QueueName` substitution (avoiding CloudFormation circular dependencies).
  - **Starting visibility budget & eventual Lambda alignment:** `VisibilityTimeout` (`60`s) with `maxReceiveCount` (`5`) gives a nominal six-lease visibility budget (`(5 + 1) × 60 = 360`s < `600`s source retention), leaving room for a further receive/redrive decision and queue delay. This is **not a DLQ delivery guarantee**, because actual message age in the source queue also includes queue dwell time and polling/retry backoff (messages exceeding `600`s total age expire before redrive). Before wiring a Lambda `EventSourceMapping` or SNS subscription, operators **must** align the actual `fanout` worker Lambda timeout, `MaximumBatchingWindowInSeconds`, AWS's 6× recommendation (`VisibilityTimeout` ≥ `6 × function timeout + MaximumBatchingWindowInSeconds`, `maxReceiveCount` ≥ `5`, always increasing SQS `VisibilityTimeout` before increasing Lambda timeout), and the source queue's retention/retry budget per [AWS Lambda + SQS guidance](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html).
  - **No `AWS::SQS::QueuePolicy`**, no IAM grants, no SNS subscription, and no Lambda `EventSourceMapping` in this slice.
- **Outputs (no `Export`):** `Phase`, `FanoutQueueUrl`, `FanoutQueueArn`, `FanoutQueueName`, `FanoutDeadLetterQueueUrl`, `FanoutDeadLetterQueueArn`, `FanoutDeadLetterQueueName`.

### Restore, Retention, Deletion Protections & Re-adoption

- **S3 (`WebOriginBucket`):** Versioning enables point-in-time recovery of overwritten or deleted static files (`index.html`, `assets/`). Both bucket and TLS-only policy are retained on stack delete/replace.
- **DynamoDB (`Table`):** Continuous backups (PITR) allow restoring to any second within the retention window. `DeletionProtectionEnabled: true` and `Retain` block accidental deletion or replacement.
- **KMS (`SessionRefreshTokenKey`):** `Retain` protects against CloudFormation stack deletes/replacements, not intentional out-of-band `kms:ScheduleKeyDeletion` calls (`PendingWindowInDays: 30` provides the maximum recovery window). Deleting a key makes previously encrypted refresh tokens permanently undecryptable. Downstream app IAM policies must scope permissions to the resolved `SessionRefreshTokenKeyArn` output rather than the mutable alias.
- **SQS (`FanoutQueue` / `FanoutDeadLetterQueue`):** Retained on stack delete/replace so in-flight or dead-lettered messages are not discarded unintentionally.
- **CloudWatch Logs (`ApiLogGroup` in `infra/ph/lambda-function-api.template.yaml`):** Co-located with the API Lambda function as a Lambda-specific exception, retained on stack delete/replace (`DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain`) while fixed 14-day per-event `RetentionInDays` expiry continues to apply. Always check for an existing `/aws/lambda/eve-yomawari-<Phase>-api` group before deploying and import or stop rather than deleting and recreating.
- **Re-adopting retained resources:** If a stack is deleted and recreated for the same Phase, use CloudFormation resource import for retained resources rather than creating orphaned duplicates.

### Manual Operator Deployment — Phase Stateful Stacks (When Ready)

Deploy each Phase stack independently in `ap-northeast-1` via a reviewable change set first (`--no-execute-changeset`), passing `Phase=dev` or `Phase=prd` explicitly to match the stack name. Never commit real AWS account IDs, domain names, or credentials.

```bash
# Example for Phase=dev (replace "dev" with "prd" for production):
PHASE=dev

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-s3-web" \
  --template-file infra/ph/s3-web.template.yaml \
  --no-execute-changeset \
  --parameter-overrides "Phase=${PHASE}"

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-dynamodb-table" \
  --template-file infra/ph/dynamodb-table.template.yaml \
  --no-execute-changeset \
  --parameter-overrides "Phase=${PHASE}"

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-kms-session-token" \
  --template-file infra/ph/kms-session-token.template.yaml \
  --no-execute-changeset \
  --parameter-overrides "Phase=${PHASE}"

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-sqs-queue-fanout" \
  --template-file infra/ph/sqs-queue-fanout.template.yaml \
  --no-execute-changeset \
  --parameter-overrides "Phase=${PHASE}"
```

Review each generated change set in AWS before executing it.

## Phase Stateless HTTP API Template (`infra/ph/`, B2 #179)

### 1. `infra/ph/apigateway-http.template.yaml` (`eve-yomawari-<Phase>-apigateway-http`)

- **Scope:**
  - Phase-scoped stateless API Gateway HTTP API (`HttpApi`, `ProtocolType: HTTP`) with `DisableExecuteApiEndpoint: true` and tags `Owner: eve`, `Service: yomawari`.
  - Single explicit route (`ApiProxyRoute`): **`ANY /api/{proxy+}`** (`AuthorizationType: NONE`) wired to an `AWS_PROXY` integration (`ApiLambdaIntegration`, `PayloadFormatVersion: "2.0"`, `TimeoutInMillis: 29000`). No `$default` catch-all route, no CORS, no API Gateway authorizer, and no API keys — Hono owns session authentication and request validation ([ADR 0028](../docs/adr/0028-rest-api-defined-by-the-spec.md)).
  - **Cross-stack Lambda Alias contract (constrained by construction):** Requires explicit non-secret `Phase` (`dev` | `prd`) and `ApiLambdaAliasName` (1–128 chars with at least one non-digit, rejecting numeric versions and `$LATEST`, e.g. `live`). The Lambda function name is fixed to `eve-yomawari-${Phase}-api` (not parameterized, as constants are not parameterized), and the template constructs `arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:eve-yomawari-${Phase}-api:${ApiLambdaAliasName}` in-template, enforcing same-account, same-region, and same-Phase targeting by construction. The Lambda function, versions, and Canary alias are owned and managed separately ([ADR 0021](../docs/adr/0021-blue-green-deploy.md)).
  - **Matching scoped Lambda invoke permission:** `ApiLambdaInvokePermission` targets the exact same qualified Lambda Alias ARN as `ApiLambdaIntegration`. Its `SourceArn` (`arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${HttpApi}/${DefaultStage}/*/api/*`) is scoped strictly to this owned HTTP API, the `$default` stage, and `/api/*` — wildcards are used only where required by `ANY /api/{proxy+}` (the HTTP method segment `*` and the `/api/*` subpath segment).
  - **Stage strategy (`$default` + `AutoDeploy: true`):** `dev` and `prd` are isolated as separate Phase stacks (`eve-yomawari-<Phase>-apigateway-http`) and Canary traffic shifting happens on the Lambda Alias rather than API Gateway stages ([ADR 0021](../docs/adr/0021-blue-green-deploy.md)). Using `$default` avoids injecting a stage prefix into `event.rawPath`, so CloudFront `/api/*` forwarding and `packages/server/src/handler/aws-http-api.handler.ts` match Hono's `/api/...` routes 1:1 with zero path rewriting.
  - **Throttling guardrails (not a budget cap):** `DefaultStage.DefaultRouteSettings` sets explicit positive `ThrottlingRateLimit` (default `20` RPS steady-state) and `ThrottlingBurstLimit` (default `40` token bucket burst capacity — **not** a concurrent Lambda execution count, which is bounded separately by Lambda Reserved Concurrency). This is an infrastructure traffic/abuse guardrail, **not a hard AWS billing or budget cap**; it works alongside Lambda Reserved Concurrency and AWS Budgets alerts (B6 #183).
  - **Access logs deferred to B6 (#183):** `AccessLogSettings` is intentionally omitted here (no CloudWatch Logs group created in this unit) to avoid accidental logging of query strings (e.g. EVE SSO `code`/`state` or character name lookup `?name=...`), request/response bodies, cookies, or sensitive headers before B6 defines a sanitized logging contract ([docs/cloud/architecture.md](../docs/cloud/architecture.md)).
  - **No custom domain, API mapping, CloudFront, or deploy workflow** is created in this template.
- **Outputs (no `Export`, no live endpoints):** `Phase`, `HttpApiId`, `HttpApiStageName`, `HttpApiRouteId`, `HttpApiIntegrationId`, `TargetLambdaAliasArn`. Intentionally omits `ApiEndpoint` because `DisableExecuteApiEndpoint: true` disables the default `execute-api` URL.
- **Activation Prerequisites, Origin Reachability & `execute-api` Reconciliation:**
  - Deploying this stack alone does **not** expose any live endpoint (`DisableExecuteApiEndpoint: true`). Serving traffic requires:
    1. The same-Phase `api` Lambda stack with Reserved Concurrency and a published Version + Alias matching `eve-yomawari-<Phase>-api:<alias>`.
    2. An active origin entry point: a **regional API Gateway custom domain name + API mapping** (the recommended path that keeps `DisableExecuteApiEndpoint: true`) or a documented equivalent.
    3. The Phase CloudFront distribution forwarding `/api/*` (`CachingDisabled`, forwarding cookies and required headers), `us-east-1` ACM certificate, and DNS.
    4. `dev` CloudFront Functions Basic Auth protection **plus an origin bypass guard** before exposing `dev`.
  - **Public reachability of regional custom domain & `dev` Basic Auth caveat:** Even with the default `execute-api` endpoint disabled (`DisableExecuteApiEndpoint: true`), **a regional API Gateway custom domain name is publicly reachable over HTTPS**, and **CloudFront `dev` Basic Auth alone does not block direct requests sent to the origin custom domain**. **Do not activate or create an API mapping or DNS record for `dev` until an origin bypass guard is also designed and verified** (separate scope; not solved in this template).
  - **Design reconciliation:** Although [docs/cloud/architecture.md](../docs/cloud/architecture.md) notes HTTP API throttling and Lambda reserved concurrency as resilience against direct access, this template intentionally keeps `DisableExecuteApiEndpoint: true` so no unfronted `execute-api` endpoint is exposed (particularly important for `dev`, where direct `execute-api` access would bypass CloudFront Functions Basic Auth). Re-enabling the default `execute-api` endpoint is **not** implied and requires an explicit design review.

### Manual Operator Deployment — Phase Stateless HTTP API Stack (Source-Only / Future Use)

The CLI example below is **for future manual operator use only** (not executed here; no AWS/cloud commands have been run). Prerequisites before running:
1. The same-Phase `eve-yomawari-${PHASE}-api` Lambda function and its Canary alias (e.g. `live`) already exist.
2. For `dev`, do **not** activate or create an API mapping or DNS record until an origin bypass guard is also designed and verified.

Pass `Phase` (`dev` or `prd`) and the non-secret Lambda alias name explicitly via a reviewable change set (`--no-execute-changeset`):

```bash
# Example for Phase=dev (replace "dev" with "prd" for production):
PHASE=dev

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-apigateway-http" \
  --template-file infra/ph/apigateway-http.template.yaml \
  --no-execute-changeset \
  --parameter-overrides \
    "Phase=${PHASE}" \
    "ApiLambdaAliasName=live" \
    "ThrottlingRateLimit=20" \
    "ThrottlingBurstLimit=40"
```

Review the generated change set in AWS before executing it.

## Phase Stateless API Lambda Template (`infra/ph/`, B2 #179)

### 1. `infra/ph/lambda-function-api.template.yaml` (`eve-yomawari-<Phase>-lambda-function`)

- **Status — NOT Ready to Apply Yet:** Source-only infrastructure definition. **Do not apply this stack** until:
  1. The real production API Lambda entry point and immutable `.zip` deployment package (exporting `index.handler` for `arm64` / Node.js 26) have been built and uploaded to the versioned common `ArtifactsBucket` with a real non-null `S3ObjectVersion`.
  2. The external Phase-scoped least-privilege runtime execution role (`eve-yomawari-<Phase>-api-role`, defined in `infra/ph/iam-role-api.template.yaml` / stack `eve-yomawari-<Phase>-iam-role`) exists in the same AWS account.
  3. The runtime receives its required non-secret settings and secret references (DynamoDB table, KMS key, EVE Client ID, origin, etc.). The API Lambda bootstrap accepts `EVE_SSO_CLIENT_SECRET_ARN` as a reference only. For B1, manually store the bare EVE Client Secret in Secrets Manager as `SecretString` (use the console Plaintext tab, not key/value JSON or binary), separately for each Phase. Wire the reader to the full ARN for that Phase, including the generated suffix. A later execution-role change must grant only `secretsmanager:GetSecretValue` on that exact ARN. The adapter alone does not wire the production entry point or grant access.
- **Scope:**
  - Phase-scoped stateless API Lambda function (`ApiFunction`) with fixed `FunctionName: eve-yomawari-${Phase}-api` matching the target constructed in `infra/ph/apigateway-http.template.yaml`, explicit required `Phase` (`dev` | `prd`, no default), and tags `Owner: eve`, `Service: yomawari`.
  - **Runtime & packaging contract:** `PackageType: Zip`, `Runtime: nodejs26.x` (pinned to match the repository's Node 26 target and verified against `cfn-lint==1.63.0` in `ap-northeast-1`), `Architectures: ["arm64"]`, `Handler: index.handler`, `MemorySize: 512`.
  - **Real versioned S3 ZIP inputs (no stubs/fallbacks):** Requires explicit `ArtifactsBucketName` (from `eve-yomawari-cmn-s3-bucket` `Outputs.ArtifactsBucketName`), non-empty `.zip` `ApiPackageS3Key`, and immutable non-null `ApiPackageS3ObjectVersion` (rejects `"null"` and whitespace). No inline `ZipFile` stub or default code location is allowed.
  - **External same-Phase execution role (guarded by construction):** Constructs `arn:${AWS::Partition}:iam::${AWS::AccountId}:role/eve-yomawari-${Phase}-api-role` in-template (matching the `eve-yomawari-<Phase>-<purpose>-role` naming convention from `infra/cmn/iam-role-ci.template.yaml`), preventing cross-account or cross-Phase role references by construction. No IAM role or policy is created in this stack.
  - **Guardrails & gateway alignment:** Explicit positive `ReservedConcurrentExecutions` (`Default: 5`, `MinValue: 1`, `MaxValue: 100`) paired with HTTP API throttling and AWS Budgets alerts (subject to account concurrency quotas), and `Timeout: 25` seconds (strictly `<= 29`s API Gateway HTTP API integration timeout so Lambda terminates cleanly before a gateway timeout).
  - **Pre-created CloudWatch Logs group (`ApiLogGroup`, Lambda-specific exception, B6 #183):**
    - Co-located in this template rather than a separate `logs-log-group-*` stack, with `ApiFunction` declaring `DependsOn: ApiLogGroup` (retaining Lambda's default `/aws/lambda/<function-name>` log group behavior).
    - `LogGroupName: /aws/lambda/eve-yomawari-${Phase}-api` (`LogGroupClass: STANDARD`), matching `ExpectedLogGroupName` in `infra/ph/iam-role-api.template.yaml` and `FunctionName` in `ApiFunction`.
    - **Fixed 14-day retention:** `RetentionInDays: 14` literal for both `dev` and `prd` (no retention parameter, no 7/30 options, Never Expire disallowed).
    - **Retention & encryption:** `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` (CloudWatch Logs still enforces per-event 14-day `RetentionInDays` expiry on the retained group). Uses standard AWS-managed at-rest encryption (`KmsKeyId` omitted; no session KMS key reuse and no KMS grants).
    - **Existing-group detection/import:** Before deploying, verify whether `/aws/lambda/eve-yomawari-${Phase}-api` already exists. If it does, use CloudFormation resource import or stop — **never delete and recreate** an existing log group to adopt it.
    - **Live `dev` log smoke gate:** Runtime activation remains blocked until an independent live `dev` least-privilege smoke check confirms `logs:CreateLogStream` and `logs:PutLogEvents` work against this pre-created log group without `logs:CreateLogGroup`.
  - **Intentional exclusions:**
    - **No `AWS::Lambda::Version` or `AWS::Lambda::Alias`:** The B3 release/publisher workflow owns version publishing, Canary alias (`live`) creation/weight shifting, and old-version pruning (protecting the latest 3 + referenced versions per [ADR 0021](../docs/adr/0021-blue-green-deploy.md)) to prevent CloudFormation drift.
    - **No `Environment` variables, secret values, or fake data config** (separate prerequisite).
    - **No Function URL, `EventSourceMapping`, `AWS::Lambda::Permission`** (invoke permission is owned by `infra/ph/apigateway-http.template.yaml`), **access logs or API event payload logging, subscriptions/exports, monitoring alarms, or IAM policies**.
- **Outputs (no `Export`, no secret values):** `Phase`, `ApiFunctionName`, `ApiFunctionArn`, `ExpectedExecutionRoleArn`, `LogGroupName`, `LogGroupArn`.

### Manual Operator Deployment — Phase Stateless API Lambda Stack (Not Ready to Apply / Future Use Only)

The CLI example below is **for future manual operator use only** once the real API Lambda ZIP bundle in `ArtifactsBucket`, the external `eve-yomawari-${PHASE}-api-role` IAM role, and the runtime environment/secret reference contract exist (not executed here; no AWS/cloud commands have been run):

```bash
# Example for Phase=dev (replace "dev" with "prd" for production):
PHASE=dev

# Verify no pre-existing /aws/lambda/eve-yomawari-${PHASE}-api group exists before creating (use resource import or stop if it does; never delete/recreate):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-lambda-function" \
  --template-file infra/ph/lambda-function-api.template.yaml \
  --no-execute-changeset \
  --parameter-overrides \
    "Phase=${PHASE}" \
    "ArtifactsBucketName=<ARTIFACTS_BUCKET_NAME_FROM_CMN_S3_OUTPUT>" \
    "ApiPackageS3Key=releases/<TAG>/api.zip" \
    "ApiPackageS3ObjectVersion=<NON_NULL_S3_OBJECT_VERSION_ID>" \
    "ReservedConcurrentExecutions=5"
```

Review the generated change set in AWS before executing it.

## Phase API Lambda Execution Role Template (`infra/ph/`, B2 #179)

### 1. `infra/ph/iam-role-api.template.yaml` (`eve-yomawari-<Phase>-iam-role`)

- **Status — Source-Only Baseline (Not Ready for Runtime Activation Alone):** Defines the Phase-scoped least-privilege IAM execution role baseline for `eve-yomawari-<Phase>-api` (`infra/ph/lambda-function-api.template.yaml`). Do not treat this role as sufficient for full production API operation until the pre-created log group, B3 `iam:PassRole` deployment grant, real API Lambda package, and future adapter-specific data grants are in place.
- **Scope:**
  - Explicit required `Phase` parameter (`AllowedValues: ["dev", "prd"]`, **no default**, **no role-name or function-name parameter**).
  - Single `AWS::IAM::Role` (`ApiExecutionRole`) with fixed physical `RoleName: eve-yomawari-${Phase}-api-role` matching `ExpectedExecutionRoleArn` (`arn:${AWS::Partition}:iam::${AWS::AccountId}:role/eve-yomawari-${Phase}-api-role`) in `infra/ph/lambda-function-api.template.yaml`, tagged `Owner: eve` and `Service: yomawari`.
  - **Trust policy (`lambda.amazonaws.com` alone):** Allows only `sts:AssumeRole` by `Principal.Service: lambda.amazonaws.com`, with **no speculative IAM `Condition`** that could prevent valid Lambda runtime assumption.
  - **Deployment-time `iam:PassRole` contract (owned by B3 — NOT granted here):** Restricting which deployers can attach this role to a Lambda function is enforced at deployment time via `iam:PassRole` on the B3 CI/operator deploy role, scoped strictly to `Resource: arn:${AWS::Partition}:iam::${AWS::AccountId}:role/eve-yomawari-<Phase>-api-role` with `Condition: { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }`. This template does not modify `infra/cmn/iam-role-ci.template.yaml` or grant `iam:PassRole`.
  - **Narrow CloudWatch Logs stream-write baseline:** Attaches a single inline policy (`eve-yomawari-${Phase}-api-logs-baseline`) granting **only** `logs:CreateLogStream` and `logs:PutLogEvents` on `arn:${AWS::Partition}:logs:${AWS::Region}:${AWS::AccountId}:log-group:/aws/lambda/eve-yomawari-${Phase}-api:log-stream:*`.
  - **Intentional exclusions:**
    - **No AWS managed policy** (e.g. `AWSLambdaBasicExecutionRole` is not attached) and **no resource wildcard across functions** (`/aws/lambda/*`).
    - **No `logs:CreateLogGroup` and no `AWS::Logs::LogGroup`:** Log group creation and fixed 14-day retention for `/aws/lambda/eve-yomawari-<Phase>-api` are owned by `infra/ph/lambda-function-api.template.yaml` (B6 #183 / B2 #179) rather than this IAM role stack.
    - **No data/service grants until runtime wiring is in place:** No DynamoDB, KMS, Secrets Manager, SSM, STS, SQS, S3, or API Gateway permissions are granted here.
- **Actual Run Gate & Least-Privilege Live Check (Unverified Activation Assumption):**
  - **Run gate:** The exact CloudWatch Logs group `/aws/lambda/eve-yomawari-<Phase>-api` (with explicit retention) **must be pre-created** before invoking `eve-yomawari-<Phase>-api`, because `logs:CreateLogGroup` is excluded.
  - **Unverified activation assumption:** Official AWS Lambda documentation focuses on `AWSLambdaBasicExecutionRole` (which includes `logs:CreateLogGroup`) and does not guarantee every runtime logging edge case when `logs:CreateLogGroup` is omitted and `logs:CreateLogStream` is restricted strictly to `:log-stream:*` against a pre-created log group. Rather than widening permissions speculatively, this narrow scope is retained as an **unverified activation assumption** that must be confirmed with a live least-privilege smoke check in `dev` (verifying stream creation and log event delivery to the pre-created `/aws/lambda/eve-yomawari-dev-api` group) once the log group and real API Lambda ZIP exist, before `prd` activation.
- **Outputs (no `Export`, no secret values):** `Phase`, `ApiExecutionRoleName`, `ApiExecutionRoleArn`, `ExpectedLogGroupName`.

### Manual Operator Deployment — Phase API Lambda Execution Role Stack (Source-Only / Future Use)

The CLI example below is **for future manual operator use only** (not executed here; no AWS/cloud commands have been run). Deploy before `eve-yomawari-${PHASE}-lambda-function`, via a reviewable change set (`--no-execute-changeset`):

```bash
# Example for Phase=dev (replace "dev" with "prd" for production):
PHASE=dev

aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-iam-role" \
  --template-file infra/ph/iam-role-api.template.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-execute-changeset \
  --parameter-overrides "Phase=${PHASE}"
```

Review the generated change set in AWS before executing it.

## Offline Validation

- Repository checks (lint, stylelint, API specs, format, typecheck, file naming, unit tests, build):
  ```bash
  mise exec -- yarn check
  ```
- Offline CloudFormation schema linting in a temporary Python virtualenv (no AWS API calls; CI runs pinned `cfn-lint==1.63.0` with `--regions ap-northeast-1` on `infra/cmn/**/*.template.yaml` and `infra/ph/**/*.template.yaml`):
  ```bash
  cfn-lint --regions ap-northeast-1 -- infra/cmn/*.template.yaml infra/ph/*.template.yaml
  ```

### API session refresh-token KMS adapter (B5 #182 / B2 #179)

`createKmsRefreshTokenProtector` implements the existing persistence-boundary port with AWS SDK v3 `Encrypt` / `Decrypt`. This is source-only: production session storage, composition, and IAM grants are not connected by this change; local SQLite keeps its explicit local protector. Tests use synthetic SDK responses, not AWS.

- Supply the target Phase and the exact `SessionRefreshTokenKeyArn` output from that Phase's `kms-session-token` stack. Both operations specify and verify this key ARN and `SYMMETRIC_DEFAULT`; aliases and bare key IDs are not accepted. Automatic KMS key-material rotation retains the key ARN. Replacing the key itself requires an explicit migration/read strategy before rollout, not a silent fallback to an older or alternate key.
- The immutable encryption context is `{ Service: "yomawari", Purpose: "session-refresh-token", Phase: "dev" | "prd" }` for both operations. It contains no token, session, or person identifiers. KMS can audit context in plaintext; do not add secrets to it. Changing these values requires a storage-format migration.
- Stored representation v1 is `kms:v1:<canonical padded standard Base64 of CiphertextBlob>`. Empty, noncanonical, oversized, or unknown-version values are rejected without a request. A key mismatch or KMS failure never falls back to plaintext and never exposes provider messages or causes.
- Direct symmetric KMS encryption accepts **1–4096 UTF-8 bytes** of token text. Invalid UTF-16 input and invalid UTF-8 output are rejected rather than replaced. Plaintext is not trimmed or normalized. A larger token fails closed; envelope encryption would need a separate format and design, not truncation. Ciphertext is bounded to the KMS API's 6144-byte maximum.
- Before cloud activation, the runtime role still needs separately reviewed `kms:Encrypt` / `kms:Decrypt` permissions on that exact Phase key (and matching key policy), followed by a live dev check. This change adds no grants or AWS resources.

API contracts: [Encrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html), [Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html).

### DynamoDB session repository (B5 #182)

The source-only adapter binds exactly one Phase table, with point keys `pk = SESSION#<hashed session id>` and `sk = SESSION`. No scan or GSI is needed. Shape 1 stores a JSON body, a positive optimistic `version`, and `ttl` in epoch seconds, rounded up to avoid early subsecond cleanup. Non-null refresh tokens pass through the mandatory protector before storage and after retrieval; production must supply the KMS protector. No runtime wiring or IAM grants are added here.

Reads are strongly consistent. Expiry is still checked by the domain: DynamoDB TTL deletion is asynchronous, not an authentication boundary. An unknown shape reads as absent; invalid known-shape records fail without exposing stored data. Both unconditional replacement and CAS atomically increment the version; replacement refuses unknown shapes so an old Lambda cannot overwrite a future format. CAS requires an existing shape-1 item and matching version, so it cannot resurrect a logged-out session. Delete is idempotent. SDK/protector errors are sanitized, without raw causes. Tests use fake transport, not AWS; a live dev integration check remains required before activation.

### API user settings in DynamoDB (B5 #182)

`DynamoSettingsRepository` implements the existing owner-scoped port against the exact Phase table. Items use `pk = SETTINGS#<OwnerId>` / `sk = SETTINGS`, numeric `shape = 1`, and a JSON `body` of validated preferences. Persistent settings have no `ttl`. Strong point reads return null for missing/unknown shapes and preserve legacy report/alert defaults. Atomic conditional replacement creates missing records or replaces only shape 1; older code cannot overwrite a future shape. Deletes are owner-scoped and idempotent. Domain, JSON and provider failures expose only a fixed diagnostic, never owner/preferences or raw causes.

Tests use an injected fake SDK; no production composition, IAM grant, AWS access or local SQLite migration is included.
