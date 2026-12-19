import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { timingSafeEqual } from "node:crypto";
import type { AwsSsmClient } from "./infrastructure/identity/aws-eve-client-secret.client";

const parameterName = "/eve/yomawari/dev/http-origin-proof";
const headerName = "x-yomawari-origin-proof";
const validProof = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(value);

/** Origin admission only, never a substitute for Hono's end-user authorization. */
export function createOriginAuthorizer(
  env: Readonly<Record<string, string | undefined>>,
  createClient: (region: string) => AwsSsmClient = (region) => new SSMClient({ region }),
  now: () => number = Date.now,
) {
  let client: AwsSsmClient | undefined;
  let cached: { value: string; expires: number } | undefined;
  return async (event: unknown): Promise<{ isAuthorized: boolean }> => {
    try {
      if (env["YOMAWARI_PHASE"] !== "dev") return { isAuthorized: false };
      const region = env["AWS_REGION"];
      if (!region || !/^[a-z][a-z0-9-]+-[0-9]+$/.test(region)) return { isAuthorized: false };
      if (!event || typeof event !== "object") return { isAuthorized: false };
      const request = event as { version?: unknown; type?: unknown; headers?: unknown };
      if (
        request.version !== "2.0" ||
        request.type !== "REQUEST" ||
        !request.headers ||
        typeof request.headers !== "object"
      )
        return { isAuthorized: false };
      const matches = Object.entries(request.headers).filter(
        ([name]) => name.toLowerCase() === headerName,
      );
      const supplied: unknown = matches.length === 1 ? matches[0]?.[1] : undefined;
      if (!validProof(supplied)) return { isAuthorized: false };
      if (!cached || now() >= cached.expires) {
        // Expired values must never be used when SSM is unavailable. No error details/logging.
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
        )
          return { isAuthorized: false };
        cached = { value: parameter.Value, expires: now() + 60_000 };
      }
      const actual = Buffer.from(supplied);
      const expected = Buffer.from(cached.value);
      return {
        isAuthorized: actual.length === expected.length && timingSafeEqual(actual, expected),
      };
    } catch {
      return { isAuthorized: false };
    }
  };
}

/** API Gateway REQUEST payload 2.0 entry point; initializes no Hono/storage graph. */
export const originAuthorizer = createOriginAuthorizer(process.env);
