import { GetParameterCommand, type GetParameterCommandOutput } from "@aws-sdk/client-ssm";

export type AwsSecretPhase = "dev" | "prd";

/** Minimal read-only SSM SDK surface. The deployment uses Standard SecureString with aws/ssm. */
export interface AwsSsmClient {
  send(command: GetParameterCommand): Promise<GetParameterCommandOutput>;
}

export interface AwsEveClientSecretReaderConfig {
  readonly phase: string;
  readonly parameterName: string;
  readonly client: AwsSsmClient;
}

export type ReadAwsEveClientSecret = (
  phase: AwsSecretPhase,
  parameterName: string,
) => Promise<string>;

/** Exact phase-bound name, not a value, ARN, hierarchy, version selector, or label. */
export function isEveClientSecretParameterName(
  phase: AwsSecretPhase,
  name: unknown,
): name is string {
  return name === `/eve/yomawari/${phase}/eve-sso-client-secret`;
}

/** The Lambda entry owns initialization caching and retries; this adapter performs one exact read. */
export function createAwsEveClientSecretReader(
  config: AwsEveClientSecretReaderConfig,
): ReadAwsEveClientSecret {
  if (config.phase !== "dev" && config.phase !== "prd") {
    throw new Error("AWS SSM reader requires phase dev or prd.");
  }
  if (!isEveClientSecretParameterName(config.phase, config.parameterName)) {
    throw new Error("AWS SSM reader requires the EVE client secret parameter name for its phase.");
  }
  const { phase: boundPhase, parameterName: boundName, client } = config;
  return async (phase, parameterName) => {
    if (phase !== boundPhase || parameterName !== boundName) {
      throw new Error("Requested secret does not match the configured SSM binding.");
    }
    let response: unknown;
    try {
      response = await client.send(
        new GetParameterCommand({ Name: boundName, WithDecryption: true }),
      );
    } catch {
      // Provider errors may contain secret values or account metadata. Never attach their cause.
      throw new Error("Unable to read the EVE client secret from AWS SSM.");
    }
    if (response === null || typeof response !== "object") {
      throw new Error("AWS SSM returned an invalid secret response.");
    }
    const parameter = (response as Partial<GetParameterCommandOutput>).Parameter;
    if (parameter?.Name !== boundName || parameter.Type !== "SecureString") {
      throw new Error("AWS SSM returned an unexpected secret parameter.");
    }
    if (typeof parameter.Value !== "string" || parameter.Value.trim() === "") {
      throw new Error("AWS SSM returned an invalid secret value.");
    }
    return parameter.Value;
  };
}
