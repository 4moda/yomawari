# Infrastructure (`infra/`)

Plain AWS CloudFormation templates for yomawari.

> [!IMPORTANT]
> **Canonical Infrastructure Design (2026-12-17, Issue #179):** See **[docs/cloud/infrastructure-design.md](../docs/cloud/infrastructure-design.md)** (along with [docs/cloud/architecture.md](../docs/cloud/architecture.md), [ADR 0020](../docs/adr/0020-aws-serverless-and-stacks.md), and [ADR 0021](../docs/adr/0021-blue-green-deploy.md)).
>
> **Current Source Status (Split Common & Phase Stateful Templates, Source-Only, AWS Un-applied):**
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

Each Phase template accepts only an explicit required `Phase` parameter (`AllowedValues: ["dev", "prd"]`, **no default** — no `StackPrefix` or fixed constant parameters). Deploy separate stacks per Phase (`eve-yomawari-dev-*` and `eve-yomawari-prd-*`) so `dev` and `prd` never share buckets, tables, KMS keys, or queues.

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

## Offline Validation

- Repository checks (lint, stylelint, API specs, format, typecheck, file naming, unit tests, build):
  ```bash
  mise exec -- yarn check
  ```
- Offline CloudFormation schema linting in a temporary Python virtualenv (no AWS API calls; CI runs pinned `cfn-lint==1.63.0` with `--regions ap-northeast-1` on `infra/cmn/**/*.template.yaml` and `infra/ph/**/*.template.yaml`):
  ```bash
  cfn-lint --regions ap-northeast-1 -- infra/cmn/*.template.yaml infra/ph/*.template.yaml
  ```
