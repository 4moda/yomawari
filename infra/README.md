# Infrastructure (`infra/`)

Plain AWS CloudFormation templates for yomawari (see [docs/cloud/architecture.md](../docs/cloud/architecture.md), [ADR 0020](../docs/adr/0020-aws-serverless-and-stacks.md), and [ADR 0021](../docs/adr/0021-blue-green-deploy.md)).

## `ci.yaml` — CI Stack (B2 #179, Slices 1–2)

### Scope

- **Included (Slice 1 — OIDC & Inert Roles):**
  - Conditional `AWS::IAM::OIDCProvider` for `https://token.actions.githubusercontent.com` (`ClientIdList: ["sts.amazonaws.com"]`).
  - Two distinct IAM roles (`<StackPrefix>-ci-dev` and `<StackPrefix>-ci-prod`) whose trust policies use `StringEquals` only (no `StringLike`, no wildcards):
    - `token.actions.githubusercontent.com:aud` = `sts.amazonaws.com`
    - `token.actions.githubusercontent.com:sub` = `repo:<GitHubRepository>:environment:<DevEnvironmentName|ProdEnvironmentName>`
  - Canonical lowercase environment name parameters (`DevEnvironmentName`, `ProdEnvironmentName`: `^[a-z0-9_-]{1,64}$`, 1–64 chars) combined with a CloudFormation `Rules` assertion rejecting identical values, preventing case-only collisions for GitHub's case-insensitive Environments.
- **Included (Slice 2 — CI Artifact Storage & Conditional Monthly Budget Guardrail):**
  - Private, versioned CI artifact S3 bucket (`ArtifactsBucket`) with:
    - `PublicAccessBlockConfiguration` (all four public-access blocks enabled)
    - Default server-side encryption (`SSEAlgorithm: AES256`)
    - `OwnershipControls` (`ObjectOwnership: BucketOwnerEnforced`, ACLs disabled)
    - `VersioningConfiguration` (`Status: Enabled`)
    - Explicit `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`
    - `LifecycleConfiguration` that aborts incomplete multipart uploads after 7 days only — **no object or noncurrent-version expiration rules**, preserving immutable Lambda bundles and `releases/<tag>/` web assets needed for `dev` → `prod` promotion and rollback (ADR 0021).
  - TLS-only S3 bucket policy (`ArtifactsBucketPolicy`, also `Retain` on delete/replace) denying all `s3:*` requests where `aws:SecureTransport` is `false`.
  - Conditional account-level monthly AWS Budgets cost alert (`MonthlyCostBudget`, gated by `EnableMonthlyBudget="true"`; when `EnableMonthlyBudget="false"` — the default — CloudFormation **never creates** a budget resource):
    - Monthly USD alert limit (`MonthlyBudgetLimitUsd`) is schema-bounded to `1`–`1000` USD (`MinValue: 1`, `MaxValue: 1000`), with a small documented inert default of `10` that is unused while `EnableMonthlyBudget="false"`.
    - Recipient email (`BudgetAlertEmail`, `NoEcho: true`, empty by default when disabled) is required to be an explicit valid email address when `EnableMonthlyBudget="true"`, enforced by `AllowedPattern` plus CloudFormation `Rules` (`MonthlyBudgetRequiresAlertEmail`).
    - Triggers an `ACTUAL` monthly cost alert when actual monthly spend is `GREATER_THAN` `MonthlyBudgetAlertThresholdPercent`% of `MonthlyBudgetLimitUsd` (schema-bounded `1`–`100`, default `80`; inert while `EnableMonthlyBudget="false"`).
    - **Not a spending cap:** AWS Budgets sends alert notifications only and does not block API calls or stop AWS billing.
- **Intentionally Inert / Deferred to Later Slices:**
  - **No IAM deploy permissions are attached** to `DevDeployRole` or `ProdDeployRole` (`ManagedPolicyArns` and `Policies` remain omitted, so IAM implicit-denies all actions; `sts:GetCallerIdentity` still works natively in STS to verify OIDC assumption). Least-privilege deploy policies scoped to exact downstream stack/bucket ARNs will be added in a later B2 slice.
  - Deploy workflows (snapshot → `dev`, semver + approval → `prod`) remain deferred until downstream stacks exist and S1/S2 verification is complete.

### Initial Prerequisites

1. **GitHub Environments & Approvals**
   Before any workflow assumes these roles, configure two GitHub Environments in **Settings → Environments** using **canonical lowercase names** matching `DevEnvironmentName` and `ProdEnvironmentName` (GitHub Environment names are case-insensitive, while IAM `StringEquals` on the OIDC `sub` claim and CloudFormation's `Fn::Equals` check are exact/case-sensitive):
   - **`dev`:** Restrict deployment branches/tags to `main` and snapshot tags (`app-v*-snapshot.*`, `feed-v*-snapshot.*`) per ADR 0021. No manual reviewer required.
   - **`prod`:** Enable **Required reviewers** so every production Canary / 100% cutover requires explicit human approval. Restrict deployment tags to semver release tags (`app-v*`, `feed-v*`, excluding `-snapshot.*`).
   - **OIDC `sub` claim format:** This template expects GitHub's standard environment subject claim (`repo:<owner>/<repo>:environment:<env>`). If custom OIDC subject templates or immutable subject claims are enabled on the repository, verify the emitted `sub` claim format before deploying.
2. **AWS Account Billing & IAM Permissions (Operator)**
   - The operator deploying the `ci` stack needs CloudFormation, IAM, S3, and (if opting into `MonthlyCostBudget`) AWS Budgets permissions in the target account.
   - Never commit real AWS account IDs, email addresses, credentials, or domain names to the repository.

### Migration & Reuse Guidance (No Automatic Execution)

#### Reusing an Existing GitHub OIDC Provider

AWS IAM allows **only one** OIDC provider for `https://token.actions.githubusercontent.com` per AWS account.

- **If the account already has one:** pass its full ARN to `ExistingGitHubOidcProviderArn` (format: `arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com`). The template skips creating `GitHubOidcProvider` and points both roles' `Principal.Federated` to the existing provider. Confirm that the existing provider includes `sts.amazonaws.com` in its client ID (audience) list.
- **If the account does not have one:** leave `ExistingGitHubOidcProviderArn` empty (`""`). CloudFormation creates `GitHubOidcProvider` without `ThumbprintList` (AWS IAM validates GitHub's OIDC endpoint using trusted root CAs and treats `ThumbprintList` as optional).

#### Artifact Bucket Retention & Reuse

- `ArtifactsBucket` omits a hardcoded `BucketName` so CloudFormation generates a globally unique name and exports it via `ArtifactsBucketName` and `ArtifactsBucketArn`.
- Both `ArtifactsBucket` and `ArtifactsBucketPolicy` specify `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`. Deleting or replacing the stack preserves immutable release artifacts and keeps the TLS-only guardrail intact.
- If a previously retained artifact bucket needs to be brought back under stack management later, use CloudFormation resource import rather than creating a second orphaned artifact bucket.

#### Avoiding Double Ownership with B1's Manually Created AWS Budget

B1 sets up a manual account-level AWS Budget before IaC is deployed. To prevent duplicate alerts or double ownership:

- **Option A — Keep B1's manual budget (default):** Leave `EnableMonthlyBudget=false` and `BudgetAlertEmail=` (empty); `MonthlyBudgetLimitUsd` (inert default `10`) and `MonthlyBudgetAlertThresholdPercent` (inert default `80`) remain unused. CloudFormation never creates `MonthlyCostBudget` when `EnableMonthlyBudget=false`, so B1's manual budget remains the sole owner.
- **Option B — Migrate to the CloudFormation-managed budget:** Retire or delete B1's manual budget (or intentionally keep distinct names/thresholds if you want separate alerts) before updating the `ci` stack with `EnableMonthlyBudget=true`, your chosen `MonthlyBudgetLimitUsd` (`1`–`1000` USD), optional `MonthlyBudgetAlertThresholdPercent` (`1`–`100`, default `80`), and an explicit operator-supplied `BudgetAlertEmail`.
- **Important:** AWS Budgets is **alert-only** and is **not a spending cap**. Hard rate/concurrency guardrails (API Gateway throttling and Lambda reserved concurrency) are configured in downstream stacks (B6).

### Manual Operator Deployment (When Ready)

The `ci` stack is deployed manually in `ap-northeast-1` using a CloudFormation change set first:

```bash
# Default (keeps B1's manual budget; no real account ID or email committed):
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name yomawari-ci \
  --template-file infra/ci.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-execute-changeset \
  --parameter-overrides \
    GitHubRepository=4moda/yomawari \
    DevEnvironmentName=dev \
    ProdEnvironmentName=prod \
    ExistingGitHubOidcProviderArn= \
    EnableMonthlyBudget=false \
    BudgetAlertEmail=
```

When `EnableMonthlyBudget=false` (default), `MonthlyBudgetLimitUsd` (`10`) and `MonthlyBudgetAlertThresholdPercent` (`80`) stay inert and no `AWS::Budgets::Budget` resource is created. To opt in to the CloudFormation-managed monthly budget after deciding how to handle B1's manual budget, override `EnableMonthlyBudget=true`, `MonthlyBudgetLimitUsd=<USD_1_TO_1000>`, optional `MonthlyBudgetAlertThresholdPercent=<PERCENT_1_TO_100>`, and `BudgetAlertEmail=<OPERATOR_EMAIL>` at deploy time (never commit real values). Review the generated change set in AWS before executing it.

### Offline Validation

- Repository regression checks (trust isolation, no wildcards, inert IAM roles, S3 security invariants, opt-in budget validation, lint, typecheck, format):
  ```bash
  mise exec -- yarn check
  ```
- Offline CloudFormation schema linting in a temporary Python virtualenv (no AWS API calls):
  ```bash
  cfn-lint infra/ci.yaml infra/app-stateful.yaml
  ```

## `app-stateful.yaml` — Map/Intel Per-Environment Stateful Foundation (B2 #179, `app-<env>-stateful` Slices 1–2)

### Scope

- **Included (Foundation Slice 1):**
  - **Explicit `dev` / `prod` isolation:** `Environment` is a required parameter (`AllowedValues: ["dev", "prod"]`, **no default**) combined with `StackPrefix` (default `yomawari`). Deploy separate stacks (`yomawari-app-dev-stateful` and `yomawari-app-prod-stateful`) so `dev` and `prod` never share buckets, tables, queues, or KMS keys.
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
- **Included (Slice 2 — Fanout SQS/DLQ & WebSocket Connection Metadata Table):**
  - **Per-environment standard SQS fanout queue & DLQ (`FanoutQueue`, `FanoutDeadLetterQueue`):**
    - Standard queues (`${StackPrefix}-app-${Environment}-fanout` and `${StackPrefix}-app-${Environment}-fanout-dlq`; non-FIFO) per [ADR 0023](../docs/adr/0023-websocket-realtime.md) and [docs/cloud/architecture.md](../docs/cloud/architecture.md).
    - Message retention: `600` seconds (10 minutes) on `FanoutQueue` and `1209600` seconds (14 days) on `FanoutDeadLetterQueue`.
    - Server-side encryption enabled with SQS-managed keys (`SqsManagedSseEnabled: true`, SSE-SQS), decoupled from `SessionRefreshTokenKey` with no extra KMS grants.
    - Explicit finite redrive (`RedrivePolicy` with `maxReceiveCount: 5`) from `FanoutQueue` to `FanoutDeadLetterQueue`, and `RedriveAllowPolicy` (`redrivePermission: byQueue`) on `FanoutDeadLetterQueue` restricting allowed redrive sources strictly to that environment's `FanoutQueue` ARN via deterministic `QueueName` substitution (avoiding any CloudFormation circular dependency with `FanoutQueue.RedrivePolicy`).
    - **No `AWS::SQS::QueuePolicy`**, no public/producer policies, no SNS subscriptions, and no Lambda `EventSourceMapping` in this slice.
    - **Starting visibility budget & eventual Lambda alignment:** `VisibilityTimeout` (`60`s) with `maxReceiveCount` (`5`) is a shorter explicit starting visibility budget so `(maxReceiveCount + 1) × VisibilityTimeout` (`360`s) stays strictly below the `600`s source `MessageRetentionPeriod`, leaving room for a further receive/redrive decision and queue delay before messages expire from the source queue. This budget is **not a DLQ delivery guarantee**, because actual message age in the source queue also includes queue dwell time and polling/retry backoff (messages exceeding `600`s total age expire from the source queue before redrive). Before wiring a Lambda `EventSourceMapping` (or SNS producer), operators **must** size all parameters together per official [AWS Lambda + SQS guidance](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html) so the actual `fanout` worker Lambda timeout, `MaximumBatchingWindowInSeconds`, AWS's 6× recommendation (`VisibilityTimeout` ≥ `6 × function timeout + MaximumBatchingWindowInSeconds`, with `maxReceiveCount` ≥ `5`, always increasing SQS `VisibilityTimeout` before increasing Lambda timeout), and the source queue's retention/retry budget all fit.
  - **Separate DynamoDB WebSocket connection metadata table (`WebSocketConnectionsTable`):**
    - Per-environment table `${StackPrefix}-app-${Environment}-ws-connections` (`BillingMode: PAY_PER_REQUEST`, `TableClass: STANDARD`), isolated from `AppStateTable`.
    - Composite primary key `pk` (`S`, format `connection#<shard 0..7>`) + `sk` (`S`, API Gateway WebSocket connection ID string).
    - Global secondary index `sessionHash-index` (`sessionHash` `HASH`, `ProjectionType: KEYS_ONLY`) — minimum projection projecting only base table keys (`pk`, `sk`) and `sessionHash`, sufficient to delete connection rows and call API Gateway `@connections` disconnect on logout. **No authentication data** (raw session IDs, cookies, tokens, or secrets) is persisted in this table.
    - DynamoDB TTL enabled on `expiresAt` (epoch seconds, e.g., 3 hours).
    - AWS-managed DynamoDB KMS encryption (`SSEEnabled: true`, `SSEType: KMS`), continuous backups (`PointInTimeRecoveryEnabled: true`), `DeletionProtectionEnabled: true`, and `DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain`, consistent with `AppStateTable`.
    - **Consistency & TTL semantics (not runtime auth authority):** Per AWS DynamoDB documentation, GSI reads are **always eventually consistent** (asynchronously propagated from the base table), and DynamoDB TTL is a **best-effort background cleanup** mechanism (expired items can remain readable until background deletion completes and propagates). Runtime code **must not** make authentication or authorization decisions based solely on DynamoDB TTL or GSI lookups.
- **Intentionally Deferred to Later Slices:**
  - CloudFront distributions, OAC, CloudFront Functions, custom domains, ACM certificates, and CloudFront OAC `Allow` bucket policy statements (`app-<env>-edge`).
  - Global data/cache tables (none planned initially per ADR 0024).
  - API Gateway HTTP API and WebSocket API, SigV4/S1 verification results, runtime IAM roles (including the WebSocket signing role), Lambda functions (`api`, `connect`, `fanout`), LogGroups, SQS queue policies, Feed SNS subscriptions, Lambda `EventSourceMapping`, and Feed stacks.
  - Least-privilege `kms:Encrypt` / `kms:Decrypt` IAM grants for the future `api` Lambda execution role (will be scoped to the resolved `SessionRefreshTokenKeyArn` output — not the mutable alias — in the runtime IAM slice).

### Restore, Retention, Deletion Protections & Service Ingress

- **S3 (`WebOriginBucket`):** Versioning enables point-in-time recovery of overwritten or deleted static files (`index.html`, `assets/`). Both the bucket and its TLS-only policy are retained on stack delete/replace. When `app-<env>-edge` is introduced, CloudFront OAC read access will be added with an explicit `aws:SourceArn` condition scoped to that environment's CloudFront distribution ARN.
- **DynamoDB (`AppStateTable`, `WebSocketConnectionsTable`):** Continuous backups (PITR) allow restoring either table to any second within the retention window. `DeletionProtectionEnabled: true` and `Retain` policies block accidental deletion or replacement. If a `dev` table must ever be retired intentionally, an operator must first disable deletion protection and then remove the retained table explicitly.
- **SQS (`FanoutQueue`, `FanoutDeadLetterQueue`):** Both queues use `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` so stack deletion/replacement does not silently drop in-flight or 14-day DLQ messages. Because both queues use explicit environment-scoped `QueueName`s (needed for deterministic cycle-free `RedriveAllowPolicy`), any future replacement requires careful naming or out-of-band cleanup/import. Neither queue has a queue policy yet; least-privilege SNS producer ingress (scoped to the production Feed SNS topic ARN) will be added when Feed/SNS integration is wired.
- **KMS (`SessionRefreshTokenKey`):** `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` protect the key and alias against CloudFormation stack deletes and replacements, **not** against intentional out-of-band `kms:ScheduleKeyDeletion` calls by an authorized same-account principal; `PendingWindowInDays: 30` provides the maximum 30-day recovery window if deletion is scheduled. Deleting a key makes previously encrypted refresh tokens permanently undecryptable (users would need to log in again). `SessionRefreshTokenKeyAlias` is a mutable convenience label and does **not** pin a ciphertext to a key (KMS ciphertexts reference the underlying key ID/ARN, and an alias can be retargeted); downstream app IAM policies must scope permissions to the resolved `SessionRefreshTokenKeyArn` output rather than the alias. Because `AppStateTable` and `WebSocketConnectionsTable` use the AWS-managed DynamoDB key, `FanoutQueue` / `FanoutDeadLetterQueue` use SSE-SQS, and `WebOriginBucket` uses SSE-S3, no AWS service principal needs ingress to `SessionRefreshTokenKey`.
- **Re-adopting retained resources:** If a stack is deleted and recreated for the same environment, use CloudFormation resource import for the retained `AppStateTable`, `WebSocketConnectionsTable`, `FanoutQueue`, `FanoutDeadLetterQueue`, `WebOriginBucket`, `SessionRefreshTokenKey`, and `SessionRefreshTokenKeyAlias` rather than creating orphaned duplicates.

### Operator Prerequisites & Manual Deployment (When Ready)

1. **Operator IAM permissions:** The operator deploying `app-<env>-stateful` needs CloudFormation, S3, DynamoDB, SQS, and KMS permissions in `ap-northeast-1` in the target AWS account.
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
