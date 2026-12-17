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
  cfn-lint infra/ci.yaml
  ```
