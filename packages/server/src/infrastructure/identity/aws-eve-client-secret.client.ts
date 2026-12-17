import {
  GetSecretValueCommand,
  type GetSecretValueCommandOutput,
} from "@aws-sdk/client-secrets-manager";

export type AwsSecretPhase = "dev" | "prd";

/** Minimal AWS SDK v3 SecretsManagerClient surface required for read-only secret retrieval. */
export interface AwsSecretsManagerClient {
  send(command: GetSecretValueCommand): Promise<GetSecretValueCommandOutput>;
}

/**
 * Configuration binding one API Lambda process to its single phase and explicitly configured
 * complete Secrets Manager secret ARN.
 *
 * Proposed B1 manual secret payload contract: store the bare EVE SSO client secret string directly
 * in `SecretString` (not a JSON object and not `SecretBinary`).
 */
export interface AwsEveClientSecretReaderConfig {
  readonly phase: string;
  readonly secretArn: string;
  readonly client: AwsSecretsManagerClient;
}

export type ReadAwsEveClientSecret = (phase: AwsSecretPhase, secretArn: string) => Promise<string>;

/**
 * Exact complete AWS Secrets Manager secret ARN, including the 6-character random suffix
 * (`-XXXXXX`). Rejects bare secret names, partial ARNs, version/stage suffixes, wildcards,
 * and whitespace.
 */
const COMPLETE_SECRET_ARN =
  /^arn:[a-z0-9-]+:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]{1,512}-[A-Za-z0-9]{6}$/;

/**
 * Creates a read-only AWS Secrets Manager reader compatible with `bootstrapApiLambda`'s
 * `readEveClientSecret` dependency.
 *
 * - Bound to one `phase` (`dev` | `prd`) and one explicitly configured complete secret ARN.
 * - Rejects phase or ARN mismatches before invoking `client.send`.
 * - Requests the exact ARN and default `AWSCURRENT` version stage (`GetSecretValue` only).
 * - Expects `SecretString` to contain the bare EVE client secret (proposed B1 manual format),
 *   rejects `SecretBinary` or blank/malformed responses, and preserves nonempty values unchanged.
 * - Never logs, never rethrows provider exceptions or causes, and never includes raw ARNs or
 *   secret values in errors.
 */
export function createAwsEveClientSecretReader(
  config: AwsEveClientSecretReaderConfig,
): ReadAwsEveClientSecret {
  if (config.phase !== "dev" && config.phase !== "prd") {
    throw new Error("AWS Secrets Manager reader requires phase dev or prd.");
  }
  if (
    typeof config.secretArn !== "string" ||
    config.secretArn.trim() !== config.secretArn ||
    !COMPLETE_SECRET_ARN.test(config.secretArn)
  ) {
    throw new Error("AWS Secrets Manager reader requires a complete Secrets Manager secret ARN.");
  }

  const boundPhase = config.phase;
  const boundSecretArn = config.secretArn;
  const client = config.client;

  return async (phase, secretArn) => {
    if (phase !== boundPhase) {
      throw new Error("Requested phase does not match the configured Secrets Manager binding.");
    }
    if (secretArn !== boundSecretArn) {
      throw new Error(
        "Requested secret ARN does not match the configured Secrets Manager binding.",
      );
    }

    let response: GetSecretValueCommandOutput;
    try {
      response = await client.send(
        new GetSecretValueCommand({
          SecretId: boundSecretArn,
          VersionStage: "AWSCURRENT",
        }),
      );
    } catch {
      // SDK errors may carry ARN, request metadata, or account details; do not attach cause.
      throw new Error("Unable to read the EVE client secret from AWS Secrets Manager.");
    }

    return extractBareSecretString(response, boundSecretArn);
  };
}

function extractBareSecretString(response: unknown, expectedArn: string): string {
  if (response === null || typeof response !== "object") {
    throw new Error("AWS Secrets Manager returned an invalid secret response.");
  }
  const output = response as Partial<GetSecretValueCommandOutput>;
  // A partial ARN can look complete if the secret name already ends in "-XXXXXX".
  // Confirm the service resolved the exact configured identity before using the payload.
  if (output.ARN !== expectedArn) {
    throw new Error("AWS Secrets Manager returned a secret for an unexpected ARN.");
  }
  if (output.SecretBinary !== undefined) {
    throw new Error("AWS Secrets Manager returned a binary secret; expected SecretString.");
  }
  if (typeof output.SecretString !== "string") {
    throw new Error("AWS Secrets Manager response is missing SecretString.");
  }
  if (output.SecretString.trim() === "") {
    throw new Error("AWS Secrets Manager returned a blank SecretString.");
  }
  return output.SecretString;
}
