import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { timingSafeEqual } from "node:crypto";
import type { AwsSsmClient } from "./infrastructure/identity/aws-eve-client-secret.client";

export const originProofHeaderName = "x-yomawari-origin-proof";
const validProof = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(value);

/** Origin admission only, never a substitute for Hono's end-user authorization. */
export function createOriginProofGuard(
  env: Readonly<Record<string, string | undefined>>,
  createClient: (region: string) => AwsSsmClient = (region) => new SSMClient({ region }),
  now: () => number = Date.now,
) {
  let client: AwsSsmClient | undefined;
  let cached: { value: string; expires: number } | undefined;
  return async (event: unknown): Promise<boolean> => {
    try {
      const phase = env["YOMAWARI_PHASE"];
      if (phase !== "dev" && phase !== "prd") return false;
      const parameterName = `/eve/yomawari/${phase}/http-origin-proof`;
      const region = env["AWS_REGION"];
      if (!region || !/^[a-z][a-z0-9-]+-[0-9]+$/.test(region)) return false;
      if (!event || typeof event !== "object") return false;
      const request = event as { version?: unknown; headers?: unknown };
      if (request.version !== "2.0" || !request.headers || typeof request.headers !== "object")
        return false;
      const matches = Object.entries(request.headers).filter(
        ([name]) => name.toLowerCase() === originProofHeaderName,
      );
      const supplied: unknown = matches.length === 1 ? matches[0]?.[1] : undefined;
      if (!validProof(supplied)) return false;
      if (!cached || now() >= cached.expires) {
        // Expired values must never be used when SSM is unavailable. Do not log provider details.
        cached = undefined;
        client ??= createClient(region);
        const response = await client.send(
          new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
        );
        const parameter = response.Parameter;
        if (
          parameter?.Name !== parameterName ||
          parameter.Type !== "SecureString" ||
          !validProof(parameter.Value)
        ) {
          console.warn(
            "HTTP origin proof unavailable (event=http_origin_proof_failed, reason=invalid_parameter)",
          );
          return false;
        }
        cached = { value: parameter.Value, expires: now() + 60_000 };
      }
      const actual = Buffer.from(supplied);
      const expected = Buffer.from(cached.value);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    } catch {
      console.warn(
        "HTTP origin proof unavailable (event=http_origin_proof_failed, reason=lookup_failed)",
      );
      return false;
    }
  };
}
