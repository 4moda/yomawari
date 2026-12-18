# Infrastructure

Plain CloudFormation templates for yomawari. This page is an operator guide for the repository's source, not evidence that a stack is deployed or serving traffic.

- [AWS infrastructure design](../docs/cloud/infrastructure-design.md): Phase, names, data placement, secrets, and release policy.
- [Cloud architecture](../docs/cloud/architecture.md): service topology, request flows, and design decisions.
- [GitHub milestones and issues](https://github.com/4moda/yomawari/milestones): work and validation progress.

## Source inventory

Template parameters, defaults, resources, policies, and outputs are defined in the linked YAML. Common stacks do not take a Phase; Phase stacks require `Phase=dev` or `Phase=prd` matching the stack name.

| Template                                                         | Stack name                                             | Before using it                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [CI IAM/OIDC](cmn/iam-role-ci.template.yaml)                     | `eve-yomawari-cmn-iam-role-ci`                         | Check for the account's existing GitHub OIDC provider; reuse it via `ExistingGitHubOidcProviderArn` if present. Verify the repository's OIDC subject and audience. The deploy roles have trust policies but no deployment grants.                |
| [Artifacts S3](cmn/s3-bucket.template.yaml)                      | `eve-yomawari-cmn-s3-bucket`                           | Read `ArtifactsBucketName` from its Outputs for versioned deployment bundles. Do not expire files still needed for promotion or rollback.                                                                                                        |
| [AWS Budgets alert](cmn/budgets-budget-cost-alert.template.yaml) | `eve-yomawari-cmn-budgets-budget-cost-alert`           | If retaining the B1 manual budget, skip this stack. Otherwise opt in only after coordinating the handover and activating the cost allocation tags. Supply the notification address outside the repository. This is an alert, not a spending cap. |
| [Web origin S3](ph/s3-web.template.yaml)                         | `eve-yomawari-<Phase>-s3-web`                          | The bucket is private. CloudFront OAC read permissions must be wired to the exact distribution before it can serve assets.                                                                                                                       |
| [DynamoDB](ph/dynamodb-table.template.yaml)                      | `eve-yomawari-<Phase>-dynamodb-table`                  | Pass the same-Phase `TableName` output to the runtime. The template does not provision the future connection index.                                                                                                                              |
| [Session KMS key](ph/kms-session-token.template.yaml)            | `eve-yomawari-<Phase>-kms-session-token`               | Use the exact `SessionRefreshTokenKeyArn` output, not the mutable alias. Application permissions are separate.                                                                                                                                   |
| [Fanout SQS/DLQ](ph/sqs-queue-fanout.template.yaml)              | `eve-yomawari-<Phase>-sqs-queue-fanout`                | No SNS subscription, send policy, or Lambda event source mapping is installed by the template.                                                                                                                                                   |
| [API Lambda execution role](ph/iam-role-api.template.yaml)       | `eve-yomawari-<Phase>-iam-role`                        | Use the same-Phase KMS key and secret ARNs supplied to the Lambda stack. Only scoped log delivery and API data operations are granted; deploy-time `iam:PassRole` is separate.                                                                   |
| [API Lambda and log group](ph/lambda-function-api.template.yaml) | `eve-yomawari-<Phase>-lambda-function`                 | Requires the execution role and real versioned ZIP exposing `index.handler` (Node.js 26, arm64). This stack does not publish a Lambda Version or Alias.                                                                                          |
| [API Version](ph/lambda-version-api.template.yaml)               | `eve-yomawari-<Phase>-lambda-version-api-<release-id>` | One immutable release per stack; create after Function updates complete.                                                                                                                                                                         |
| [API Alias](ph/lambda-alias-api.template.yaml)                   | `eve-yomawari-<Phase>-lambda-alias-api`                | Stable live routing; separate approved Canary change sets.                                                                                                                                                                                       |
| [HTTP API](ph/apigateway-http.template.yaml)                     | `eve-yomawari-<Phase>-apigateway-http`                 | Requires a published Version and matching same-Phase Alias. The default `execute-api` endpoint is disabled; an approved origin path, mapping, and edge configuration are still required.                                                         |

## First AWS account: before private dev

This is the operator checklist for [B1 / #178](https://github.com/4moda/yomawari/issues/178) and the first private check in [B2 / #179](https://github.com/4moda/yomawari/issues/179). A newly created account is not evidence that any item is complete.

**Taiga, in the AWS and EVE developer consoles:**

1. Identify the target account, confirm it is active, and verify billing contact and recovery details. In the new AWS experience, [sign in to the owning Project with AWS Builder ID](https://docs.aws.amazon.com/signin/latest/userguide/sign-in-project.html) and verify its account ID in AWS Settings. Secure the Builder ID with MFA; do not assume a standalone root user or self-managed AWS Organization. For a conventional account, follow [root user best practices](https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html) and use a separate MFA-protected operator identity with temporary credentials.
2. Set up a [monthly AWS Budget with notifications](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-create.html) to a monitored address. Start with an account-wide alert so untagged setup spend is visible. The optional tag-filtered template is a later choice; do not deploy it as a duplicate. Alerts are not a spending cap.
3. Confirm the account and operator are allowed to use `ap-northeast-1` for the planned `dev` work. In the new AWS experience, a Japan contact address provisions Projects in Sydney (`ap-southeast-2`); verify the actual Region in AWS Settings → Projects → Overview → Additional Info ([AWS Project Regions](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html)). If Tokyo access is blocked or unclear, stop; do not substitute Sydney, bypass [Project guardrails](https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html), edit policies, or [activate advanced features](https://docs.aws.amazon.com/accounts/latest/reference/activate-advanced-features.html) as part of this runbook. Activation cannot be reversed. Register the `dev` EVE application and store its secret as a Secrets Manager `SecretString` in that account and Region. Keep the value out of chat, GitHub, ZIPs, and terminal transcripts. For the smoke, record the public client ID and full secret ARN in private operator notes; use those references only when authorized. No actual login or callback is exercised.

**Dot, before any live access:** review the templates and dependencies and run the [offline package checks](#api-lambda-package). This alone does not create AWS resources or prove live readiness. Record what is ready and what still needs owner action without recording account details in the repository.

**After separate live authorization:** for a Project, the operator uses [`aws login --profile yomawari-dev`](https://docs.aws.amazon.com/signin/latest/userguide/command-line-sign-in.html), chooses the matching Project console session, then uses that named profile explicitly. Check the account and Region from the authorized non-root session and verify the scope covers reviewed change sets, artifact upload, qualified invoke, and dev log inspection. If the identity, account, permission, or an existing/retained resource is uncertain, stop rather than switching credentials or recreating resources. Use the common artifact bucket, then the dev DynamoDB table and session KMS key, API execution role, API function/log group, and finally a numbered Version. Use [change-set review](#review-change-sets) and then the [private smoke and its pass criteria](#proposed-private-dev-smoke).

For this direct Invoke check, a non-live HTTPS origin such as `https://private-smoke.example.test` satisfies the function configuration; it is not a browser rollout. Public domain/DNS, CloudFront and API Gateway, Alias traffic, `prd`, and GitHub deployment OIDC/Environments are separate gates, not first-smoke prerequisites. For the later GitHub setup the Environment names are `dev` and `prd`; do not assume required reviewers are available or that OIDC trust alone grants deployment rights.

## Activation gates

Do not apply or expose a stack until its applicable gates are satisfied. Follow the [approved Phase settings](../docs/cloud/infrastructure-design.md#5-スタック間連携と設定管理) and [access boundaries](../docs/cloud/infrastructure-design.md#7-apiwebsocketcloudfront-とアクセス境界).

- **API:** The source can build and smoke-test the API ZIP offline, and the templates specify [runtime configuration and role grants](#api-lambda-package). Publishing and live validation in `dev` still require separate authorization. See the [proposed private dev smoke](#proposed-private-dev-smoke).
- **Logs:** Check for the function's existing log group before creating the Lambda stack. If present, import it or stop; do not delete and recreate it. Before enabling `prd`, confirm in `dev` that the role can create streams and deliver events to the pre-created group without `logs:CreateLogGroup`.
- **HTTP origin:** Keep the API's default endpoint disabled. An API Gateway regional custom domain is still public; for `dev`, do not create its mapping or DNS record until direct requests are blocked by a verified origin guard. CloudFront Basic Auth alone does not guard the origin.
- **Fanout:** Before connecting SNS or enabling the Lambda event source, check that `VisibilityTimeout` is at least six times the function timeout plus the maximum batching window, per [AWS Lambda/SQS guidance](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html). Raise visibility before raising the function timeout. Check the queue retention budget against dwell, retry, and redrive delays; a configured DLQ does not guarantee a message reaches it before source expiry.
- **State safety:** Check for old stacks and retained resources, including artifact/web buckets and log groups. Re-adopt retained resources with CloudFormation import instead of creating duplicates. Use bucket versioning and DynamoDB PITR for recovery. `Retain` does not prevent out-of-band KMS key deletion; old session tokens then become unreadable. A key replacement requires a deliberate migration/read strategy rather than falling back to a different key or plaintext.

## Review change sets

These are examples for an authorized operator after the prerequisites are met. They create a change set without executing it. Confirm the account, region, Phase, and template parameters first. Review replacements, permissions, and retained resources before execution. Use the approved common → `dev` → `prd` order, not a bulk deploy.

Run from the repository root. For example, a common stack and a Phase stack:

```bash
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name eve-yomawari-cmn-s3-bucket \
  --template-file infra/cmn/s3-bucket.template.yaml \
  --no-execute-changeset

PHASE=dev
aws cloudformation deploy \
  --region ap-northeast-1 \
  --stack-name "eve-yomawari-${PHASE}-dynamodb-table" \
  --template-file infra/ph/dynamodb-table.template.yaml \
  --parameter-overrides "Phase=${PHASE}" \
  --no-execute-changeset
```

Use each template's parameters for other stacks. IAM stack change sets require `CAPABILITY_NAMED_IAM`. Do not include actual account IDs, email addresses, domains, or credentials in committed command examples.

## Offline validation

### API Lambda package

After the lockfile-pinned Yarn install, build and test locally with Node.js 26 and Python 3 (`python`, standard library only). No AWS credentials, local `.env`, or network calls are needed for either command:

```bash
mise exec -- yarn workspace @yomawari/server package:api app-v0.0.0-snapshot.1
mise exec -- yarn workspace @yomawari/server package:api:smoke
```

The output is `packages/server/dist/aws-api/api.zip`: ZIP-root `index.mjs` (`index.handler`), bundled AWS SDK, committed `universe.json`, and a `release.txt` tag reported by `/api/health`. For a real release, supply its authorized app tag. The bundle uses JavaScript and Node built-ins; the smoke extracts it into a separate directory and exercises it against fake SDK clients. Fixed ZIP metadata and artifact ordering make repeated builds reproducible with identical inputs and tools.

The existing CI `build` check runs the workspace build, then packages and extracts a validation-only ZIP tagged `app-v0.0.0-snapshot.0`. A failure in any step fails the check. CI does not upload that ZIP, publish a release, or invoke AWS; a pass is not a live readiness check.

For the Lambda stack, pass these inputs explicitly. Use the selected Phase's existing stack Outputs, without CloudFormation Exports or a duplicate SSM entry:

| Lambda stack input          | Lambda environment key                   | Value                                                                   |
| --------------------------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| `Phase`                     | `YOMAWARI_PHASE`                         | `dev` or `prd`                                                          |
| `WebOrigin`                 | `YOMAWARI_WEB_ORIGIN`                    | HTTPS browser origin for that Phase, without a path                     |
| `EveSsoClientId`            | `EVE_SSO_CLIENT_ID`                      | Public ID of that Phase's registered EVE application                    |
| `DynamoDbTableName`         | `YOMAWARI_DYNAMODB_TABLE_NAME`           | DynamoDB stack's `TableName` output                                     |
| `SessionRefreshTokenKeyArn` | `YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN` | KMS stack's `SessionRefreshTokenKeyArn` output, not an alias            |
| `EveSsoClientSecretArn`     | `EVE_SSO_CLIENT_SECRET_ARN`              | Complete same-Phase Secrets Manager ARN, including its generated suffix |

The stack rejects a table name that does not match `Phase`. The ARN formats alone cannot prove which Phase owns a key or secret; use the exact references from the selected Phase's configuration, with no fallback. Lambda supplies `AWS_REGION`. The client secret value comes from Secrets Manager at runtime and must never be placed in a template parameter, Lambda environment variable, output, artifact, or log.

The execution role template grants only the data operations used by the packaged handlers, in addition to the existing scoped log-stream writes. Give the role stack the **same** `SessionRefreshTokenKeyArn` and `EveSsoClientSecretArn` as the function stack. The role constructs the exact Phase table ARN in its own account and Region:

- `GetItem`, `PutItem`, `UpdateItem`, and `DeleteItem` on the selected DynamoDB table.
- `Encrypt` and `Decrypt` on the selected session KMS key, constrained to `Service=yomawari`, `Purpose=session-refresh-token`, and the selected `Phase`.
- `GetSecretValue` for the exact selected Secrets Manager secret ARN.

The publisher still needs to upload the versioned ZIP and publish the Lambda Version and Alias before API Gateway can invoke it. The invoke permission belongs to the HTTP API stack, not the function template. Neither the template source change nor the offline commands apply any of these changes.

### Proposed private dev smoke

This is a first-run check for a separately authorized operator, not a rollout decision. Keep the HTTP API mapping, DNS, public endpoint, and `prd` out of this check.

1. Confirm the target AWS account and Region, `Phase=dev`, and the Phase data stack Outputs. Taiga supplies the public ID and complete ARN of the manually registered dev EVE secret. Never print the secret or use a `prd` reference. Review the proposed role and function change sets, including the pre-created log group and the exact same-Phase role/key/secret bindings.
   Confirm that the secret uses the default Secrets Manager key. A [customer-managed secret key](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html) needs separately reviewed permissions; the session KMS grant does not cover it.
2. After explicit approval to apply and publish, use the versioned artifact bucket and a non-null ZIP object version. Create a numbered **dev Lambda Version** through the release CloudFormation stack described below. Do not create a public mapping or shift any alias traffic for this smoke. The operator needs separate permission to invoke that exact Version; the Lambda execution role does not grant that permission.
3. Invoke `eve-yomawari-dev-api` privately with the numbered Version qualifier, not `$LATEST`. Use a synthetic HTTP API payload v2 event with no cookies or credentials (for example, save this as `health-event.json`):

```json
{
  "version": "2.0",
  "routeKey": "ANY /api/{proxy+}",
  "rawPath": "/api/health",
  "rawQueryString": "",
  "headers": {},
  "isBase64Encoded": false,
  "requestContext": {
    "domainName": "private-smoke.example.test",
    "http": { "method": "GET", "path": "/api/health" }
  }
}
```

The invoke must have no `FunctionError`, and its Lambda response must have `statusCode: 200` and a body with `status: "ok"` and the exact packaged release tag. Confirm log delivery to the pre-created dev group without `logs:CreateLogGroup`. This cold-start check exercises runtime configuration and the Secrets Manager read. It does **not** exercise DynamoDB writes, KMS Encrypt/Decrypt, actual login/refresh, or exposure through API Gateway. Those need separately agreed follow-up checks, including the direct-origin guard before any browser access. Record the release tag, ZIP object version and digest, Lambda Version number, and pass/fail results in private operator notes without copying log payloads or credentials. If a change set fails, the invoke fails, or the expected logs do not arrive, do not proceed to Alias or public routing.

### CloudFormation-owned Lambda releases

Use [the Version template](ph/lambda-version-api.template.yaml) for each immutable API release, in a
stack named `eve-yomawari-<Phase>-lambda-version-api-<release-id>`. Use a
stack-name-safe release ID (replace dots in the release tag with hyphens).
Keep the actual, unmodified tag in `ReleaseTag`; `ApiPackageCodeSha256` is the
Base64 SHA256 of the exact built ZIP (not hexadecimal, ETag, or an S3 version ID).
Pass stack tags `Owner=eve` and `Service=yomawari`; Lambda Version has no Tags property.

Serialize release operations per Phase. First wait for the Function stack update
to complete with the selected immutable S3 object and reviewed configuration.
Then review and execute the Version stack change set only with explicit approval.
The code hash refuses publication of different code, but cannot detect concurrent
configuration changes: keep Function updates blocked until publication completes.
Use Outputs.ApiVersionArn or ApiVersionNumber for the qualified private smoke.
Do not call PublishVersion directly. Reuse an existing release stack on retry;
do not mutate its inputs or replace it with another release.

The separate [Alias template](ph/lambda-alias-api.template.yaml) stack owns Canary routing,
promotion and rollback. Do not mutate CFN-owned aliases with direct Lambda APIs.
No alias, invocation permission, public mapping or deployment workflow is added by
this Version template. Only after successful promotion, protect the latest three
versions and every version referenced by any alias (including weighted targets),
then delete eligible old **Version stacks**, not individual Lambda resources.
The template deliberately does not Retain orphaned versions. Release cleanup and
release orchestration automation remain B3 work; do not delete the Function stack as
part of release cleanup. Neither a template nor offline lint proves live deployment.

### Alias transitions (separately approved rollout)

Use stable stack `eve-yomawari-<Phase>-lambda-alias-api`. Verify both Version
outputs belong to the same account, Region, function and Phase. Never use
`$LATEST`. Feed `ApiLambdaAliasName` into the existing HTTP API template.
Review and execute each transition as an Alias stack change set:

| Transition | PrimaryVersion | CanaryVersion | CanaryWeight                |
| ---------- | -------------- | ------------- | --------------------------- |
| Baseline   | old            | empty         | 0                           |
| Canary     | old            | new           | reviewed fraction, e.g. 0.1 |
| Promotion  | new            | empty         | 0                           |
| Rollback   | old            | empty         | 0                           |

Wait for each stack update to finish. Never run competing releases or prune
versions while a rollout is in flight. The template only declares routing: it
does not implement health checks, timers or approval. Preserve dev's one-minute
observation and prd's Taiga-only manual promotion; orchestration is future B3
work. CodeDeploy/SAM are not used in this implementation; never give two controllers
ownership of the same Alias. Private Version smoke does not require this stack.

### Template and repository checks

The [CI workflow](../.github/workflows/ci.yml) pins `cfn-lint` and checks the templates without AWS credentials. To run the repository checks and validate the current flat template directories with that same linter version:

```bash
mise exec -- yarn check
cfn-lint --regions ap-northeast-1 -- infra/cmn/*.template.yaml infra/ph/*.template.yaml
```

Offline linting and synthetic runtime tests are not evidence that a change set was applied, that an origin is protected, or that AWS service integrations work.
