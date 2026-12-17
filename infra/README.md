# Infrastructure (`infra/`)

Plain AWS CloudFormation templates for yomawari (see [docs/cloud/architecture.md](../docs/cloud/architecture.md), [ADR 0020](../docs/adr/0020-aws-serverless-and-stacks.md), and [ADR 0021](../docs/adr/0021-blue-green-deploy.md)).

## `ci.yaml` — CI Bootstrap (B2 #179, Slice 1)

### Scope of This Slice

- **Included:**
  - Conditional `AWS::IAM::OIDCProvider` for `https://token.actions.githubusercontent.com` (`ClientIdList: ["sts.amazonaws.com"]`).
  - Two distinct IAM roles (`<StackPrefix>-ci-dev` and `<StackPrefix>-ci-prod`) whose trust policies use `StringEquals` only (no `StringLike`, no wildcards):
    - `token.actions.githubusercontent.com:aud` = `sts.amazonaws.com`
    - `token.actions.githubusercontent.com:sub` = `repo:<GitHubRepository>:environment:<DevEnvironmentName|ProdEnvironmentName>`
  - Canonical lowercase environment name parameters (`DevEnvironmentName`, `ProdEnvironmentName`: `^[a-z0-9_-]{1,64}$`, 1–64 chars) combined with a CloudFormation `Rules` assertion rejecting identical values, preventing case-only collisions for GitHub's case-insensitive Environments.
- **Intentionally Inert / Deferred to Next Slices:**
  - **No IAM permissions are attached** to `DevDeployRole` or `ProdDeployRole` (`ManagedPolicyArns` and `Policies` are omitted, so IAM implicit-denies all actions; `sts:GetCallerIdentity` still works natively in STS to verify OIDC assumption).
  - Artifact S3 bucket, AWS Budgets monthly alert, and least-privilege deploy policies scoped to exact downstream stack ARNs will be added in the next B2 slice once downstream resources are defined.
  - Deploy workflows (snapshot → `dev`, semver + approval → `prod`) are deferred until downstream stacks exist and S1/S2 verification is complete.

### Prerequisites (GitHub Environments & Approvals)

Before any workflow assumes these roles, the repository owner must configure two GitHub Environments in **Settings → Environments** using **canonical lowercase names** matching `DevEnvironmentName` and `ProdEnvironmentName` (GitHub Environment names are case-insensitive, while IAM `StringEquals` on the OIDC `sub` claim and CloudFormation's `Fn::Equals` check are exact/case-sensitive):

1. **`dev`**
   - Restrict deployment branches/tags to `main` and snapshot tags (`app-v*-snapshot.*`, `feed-v*-snapshot.*`) per ADR 0021.
   - No manual reviewer required (automated dev Canary in a later slice).
2. **`prod`**
   - Enable **Required reviewers** so every production Canary / 100% cutover requires explicit human approval.
   - Restrict deployment tags to semver release tags (`app-v*`, `feed-v*`, excluding `-snapshot.*`).
3. **OIDC `sub` claim format**
   - This template expects GitHub's standard environment subject claim (`repo:<owner>/<repo>:environment:<env>`). If custom OIDC subject templates or immutable subject claims are enabled on the repository, verify the emitted `sub` claim format before deploying.

### Reusing an Existing GitHub OIDC Provider

AWS IAM allows **only one** OIDC provider for `https://token.actions.githubusercontent.com` per AWS account.

- **If the account already has one:** pass its full ARN to `ExistingGitHubOidcProviderArn` (format: `arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com`). The template skips creating `GitHubOidcProvider` and points both roles' `Principal.Federated` to the existing provider.
  - Confirm that the existing provider includes `sts.amazonaws.com` in its client ID (audience) list.
- **If the account does not have one:** leave `ExistingGitHubOidcProviderArn` empty (`""`). CloudFormation creates `GitHubOidcProvider` without `ThumbprintList` (AWS IAM validates GitHub's OIDC endpoint using trusted root CAs and treats `ThumbprintList` as optional).

### Manual Operator Deployment (When Ready)

The `ci` stack is deployed manually in `ap-northeast-1` using a CloudFormation change set first:

```bash
# Example only — replace <ACCOUNT_ID> if reusing an existing OIDC provider,
# or omit ExistingGitHubOidcProviderArn to create a new one.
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
    ExistingGitHubOidcProviderArn=
```

Review the generated change set in AWS before executing it. Never commit real AWS account IDs, credentials, or domain names to the repository.

### Offline Validation

- Repository regression checks (trust isolation, no wildcards, inert permissions, lint, typecheck, format):
  ```bash
  mise exec -- yarn check
  ```
- Optional CloudFormation schema linting (when `cfn-lint` is installed locally):
  ```bash
  cfn-lint infra/ci.yaml
  ```
