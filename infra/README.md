# Infrastructure (`infra/`)

Plain AWS CloudFormation templates for yomawari.

> [!IMPORTANT]
> **Canonical Infrastructure Design (2026-12-17, Issue #179):** See **[docs/cloud/infrastructure-design.md](../docs/cloud/infrastructure-design.md)** (along with [docs/cloud/architecture.md](../docs/cloud/architecture.md), [ADR 0020](../docs/adr/0020-aws-serverless-and-stacks.md), and [ADR 0021](../docs/adr/0021-blue-green-deploy.md)).
>
> **Current Source Status (Split Common Templates + Remaining Legacy):**
>
> - **Split service-specific common templates (`infra/cmn/`, source-only, AWS un-applied):**
>   - `infra/cmn/iam-role-ci.template.yaml` (stack: `eve-yomawari-cmn-iam-role-ci`)
>   - `infra/cmn/s3-bucket.template.yaml` (stack: `eve-yomawari-cmn-s3-bucket`)
>   - `infra/cmn/budgets-budget-cost-alert.template.yaml` (stack: `eve-yomawari-cmn-budgets-budget-cost-alert`)
>   - These replace legacy `infra/ci.yaml` and its retired unit test `infra/ci.spec.ts`. Validation relies on `cfn-lint` (`cfn-lint==1.63.0`) rather than CFn unit tests.
> - **Remaining legacy un-applied source (pending next Phase-side B2 split):**
>   - `infra/app-stateful.yaml` (#249) and `infra/app-stateful.spec.ts` remain untouched until the next Phase-side B2 unit splits them into `infra/ph/` (web origin S3, single-table DynamoDB `eve-yomawari-prd-table` / `eve-yomawari-dev-table`, and session-token KMS) and retires the remaining `infra/*.spec.ts`.
>   - Draft PR #251 remains held as a legacy draft (SQS/DLQ design is a reuse candidate only; its separate WebSocket DynamoDB table proposal is discarded).

All taggable resources in `infra/cmn/` carry `Owner: eve` and `Service: yomawari`. Templates omit CloudFormation `Export`s and expose only minimal non-secret `Outputs`.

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

### Manual Operator Deployment (When Ready)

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

### Offline Validation

- Repository checks (lint, stylelint, API specs, format, typecheck, file naming, remaining unit tests, build):
  ```bash
  mise exec -- yarn check
  ```
- Offline CloudFormation schema linting in a temporary Python virtualenv (no AWS API calls; CI runs pinned `cfn-lint==1.63.0` with `--regions ap-northeast-1` on `infra/cmn/**/*.template.yaml`, `infra/ph/**/*.template.yaml`, and remaining legacy `infra/app-stateful.yaml`):
  ```bash
  cfn-lint --regions ap-northeast-1 -- infra/cmn/*.template.yaml infra/app-stateful.yaml
  ```

## `app-stateful.yaml` — Remaining Legacy Un-applied Map/Intel Stateful Foundation (B2 #179, pending split into `infra/ph/*`)

> [!NOTE]
> `infra/app-stateful.yaml` and `infra/app-stateful.spec.ts` remain unchanged in this unit and will be replaced by Phase-scoped templates under `infra/ph/` in the next B2 unit.

### Scope

- **Included (Foundation Slice 1):**
  - **Explicit `dev` / `prod` isolation:** `Environment` is a required parameter (`AllowedValues: ["dev", "prod"]`, **no default**) combined with `StackPrefix` (default `yomawari`). Deploy separate stacks (`yomawari-app-dev-stateful` and `yomawari-app-prod-stateful`) so `dev` and `prod` never share buckets, tables, or KMS keys.
  - **Private, versioned web origin S3 bucket (`WebOriginBucket` + `WebOriginBucketPolicy`):**
    - Omits `BucketName` so CloudFormation generates a globally unique name and exports `WebOriginBucketName`, `WebOriginBucketArn`, and `WebOriginBucketRegionalDomainName`.
    - `PublicAccessBlockConfiguration` (all four blocks enabled), `SSEAlgorithm: AES256`, `ObjectOwnership: BucketOwnerEnforced` (ACLs disabled), `VersioningConfiguration: Enabled`.
    - `LifecycleConfiguration` aborts incomplete multipart uploads after 7 days only — no object or noncurrent-version expiration rules, preserving rollback safety and assets referenced by open browser tabs (ADR 0021).
    - TLS-only bucket policy (`DenyInsecureTransport` on `aws:SecureTransport: false`) with **no `Allow` statements** and **no public website hosting**.
    - Both bucket and policy set `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`.
  - **DynamoDB domain aggregate state table (`AppStateTable`):**
    - Per-environment table `${StackPrefix}-app-${Environment}-state` (`BillingMode: PAY_PER_REQUEST`, `TableClass: STANDARD`).
    - Single string partition key `pk` (`S`, format `<aggregateType>#<id>` per ADR 0009) and DynamoDB TTL on `expiresAt` (epoch seconds) for aggregates with expiry (such as sessions); aggregates without expiry simply omit `expiresAt`.
    - Server-side encryption enabled with the AWS-managed DynamoDB KMS key (`SSEEnabled: true`, `SSEType: KMS`), decoupled from `SessionRefreshTokenKey`.
    - Point-in-time recovery (`PointInTimeRecoveryEnabled: true`), `DeletionProtectionEnabled: true`, and `DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain`.
  - **Retained rotating KMS session-refresh token key seam (`SessionRefreshTokenKey` + `SessionRefreshTokenKeyAlias`):**
    - Single-region symmetric encryption key (`KeySpec: SYMMETRIC_DEFAULT`, `KeyUsage: ENCRYPT_DECRYPT`, `MultiRegion: false`) dedicated exclusively to application-level encryption of EVE SSO session refresh tokens (ADR 0024).
    - Automatic annual rotation (`EnableKeyRotation: true`, `RotationPeriodInDays: 365`); KMS automatically retains prior backing key material so existing ciphertexts remain decryptable across rotations.
    - Maximum 30-day scheduled-deletion waiting period (`PendingWindowInDays: 30`), `DeletionPolicy: Retain`, and `UpdateReplacePolicy: Retain` on both key and alias (`alias/${StackPrefix}-app-${Environment}-session-refresh-token`).
    - Uses the AWS KMS [default key policy pattern](https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html) (`Principal.AWS` = `arn:${AWS::Partition}:iam::${AWS::AccountId}:root`, `Action: "kms:*"`, `Resource: "*"` — in a key policy, `Resource: "*"` is scoped exclusively to this key). This is **not** a root-user-only restriction or an administration-only action list: it enables **same-account IAM delegation** so within-account IAM policies can grant key administration or cryptographic use (`kms:Encrypt` / `kms:Decrypt`). This foundation slice grants **no app/Lambda role directly**, and includes no wildcard principals, no AWS service principals, no cross-account access, and no signing/MAC usage.
- **Intentionally Deferred to Later Slices:**
  - CloudFront distributions, OAC, CloudFront Functions, custom domains, ACM certificates, and CloudFront OAC `Allow` bucket policy statements (`app-<env>-edge`).
  - Global data/cache tables (none planned initially per ADR 0024) and the WebSocket connections table (`pk` + `sk` + GSI + TTL, pending S1 and later B2 slices).
  - Runtime IAM roles (including the WebSocket signing role), Lambda functions, LogGroups, HTTP API, WebSocket API, SQS/DLQ, Feed SNS subscriptions, and Feed stacks.
  - Least-privilege `kms:Encrypt` / `kms:Decrypt` IAM grants for the future `api` Lambda execution role (will be scoped to the resolved `SessionRefreshTokenKeyArn` output — not the mutable alias — in the runtime IAM slice).

### Restore, Retention, Deletion Protections & Service Ingress

- **S3 (`WebOriginBucket`):** Versioning enables point-in-time recovery of overwritten or deleted static files (`index.html`, `assets/`). Both the bucket and its TLS-only policy are retained on stack delete/replace. When `app-<env>-edge` is introduced, CloudFront OAC read access will be added with an explicit `aws:SourceArn` condition scoped to that environment's CloudFront distribution ARN.
- **DynamoDB (`AppStateTable`):** Continuous backups (PITR) allow restoring the table to any second within the retention window. `DeletionProtectionEnabled: true` and `Retain` policies block accidental deletion or replacement. If a `dev` table must ever be retired intentionally, an operator must first disable deletion protection and then remove the retained table explicitly.
- **KMS (`SessionRefreshTokenKey`):** `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` protect the key and alias against CloudFormation stack deletes and replacements, **not** against intentional out-of-band `kms:ScheduleKeyDeletion` calls by an authorized same-account principal; `PendingWindowInDays: 30` provides the maximum 30-day recovery window if deletion is scheduled. Deleting a key makes previously encrypted refresh tokens permanently undecryptable (users would need to log in again). `SessionRefreshTokenKeyAlias` is a mutable convenience label and does **not** pin a ciphertext to a key (KMS ciphertexts reference the underlying key ID/ARN, and an alias can be retargeted); downstream app IAM policies must scope permissions to the resolved `SessionRefreshTokenKeyArn` output rather than the alias. Because `AppStateTable` uses the AWS-managed DynamoDB key and `WebOriginBucket` uses SSE-S3, no AWS service principal needs ingress to `SessionRefreshTokenKey`.
- **Re-adopting retained resources:** If a stack is deleted and recreated for the same environment, use CloudFormation resource import for the retained `AppStateTable`, `WebOriginBucket`, `SessionRefreshTokenKey`, and `SessionRefreshTokenKeyAlias` rather than creating orphaned duplicates.

### Operator Prerequisites & Manual Deployment (Legacy, When Ready)

1. **Operator IAM permissions:** The operator deploying `app-<env>-stateful` needs CloudFormation, S3, DynamoDB, and KMS permissions in `ap-northeast-1` in the target AWS account.
2. **Explicit environment selection:** Always pass `Environment=dev` or `Environment=prod` explicitly and match the stack name (`yomawari-app-dev-stateful` vs `yomawari-app-prod-stateful`). Never commit real AWS account IDs, domain names, or credentials.
3. **Deploy via reviewable change set first (`--no-execute-changeset`):**

```bash
# dev foundation stack (ap-northeast-1):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name yomawari-app-dev-stateful \
  --template-file infra/app-stateful.yaml \
  --no-execute-changeset \
  --parameter-overrides \
    StackPrefix=yomawari \
    Environment=dev

# prod foundation stack (ap-northeast-1):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name yomawari-app-prod-stateful \
  --template-file infra/app-stateful.yaml \
  --no-execute-changeset \
  --parameter-overrides \
    StackPrefix=yomawari \
    Environment=prod
```

Review the generated change set in AWS before executing it.
