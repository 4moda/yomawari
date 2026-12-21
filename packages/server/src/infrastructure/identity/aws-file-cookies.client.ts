import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { sign } from "node:crypto";
import { z } from "zod";
import type { AwsSsmClient } from "./aws-eve-client-secret.client";

const signingKey = z.object({ id: z.string().regex(/^[A-Z0-9]+$/), key: z.string() });

// CloudFront custom policies use a different alphabet from base64url.
function encode(data: Buffer): string {
  return data.toString("base64").replaceAll("+", "-").replaceAll("/", "~").replaceAll("=", "_");
}

export function createDevFileCookies(ssm: AwsSsmClient) {
  let cached: z.infer<typeof signingKey> | undefined;
  return async (expiresAt: number) => {
    if (expiresAt <= Date.now())
      return {
        "CloudFront-Policy": "",
        "CloudFront-Signature": "",
        "CloudFront-Key-Pair-Id": "",
        "CloudFront-Hash-Algorithm": "",
      };
    try {
      if (!cached) {
        const { Parameter } = await ssm.send(
          new GetParameterCommand({
            Name: "/eve/yomawari/dev/feed-cookie-private-key",
            WithDecryption: true,
          }),
        );
        if (Parameter?.Type !== "SecureString" || !Parameter.Value) throw new Error();
        cached = signingKey.parse(JSON.parse(Parameter.Value));
      }
      const policy = Buffer.from(
        JSON.stringify({
          Statement: [
            {
              Resource: "https://dev-intel.evetool.space/killmails/v1/*",
              Condition: { DateLessThan: { "AWS:EpochTime": Math.floor(expiresAt / 1000) } },
            },
          ],
        }),
      );
      return {
        "CloudFront-Policy": encode(policy),
        "CloudFront-Signature": encode(sign("sha256", policy, cached.key)),
        "CloudFront-Key-Pair-Id": cached.id,
        "CloudFront-Hash-Algorithm": "SHA256",
      };
    } catch {
      cached = undefined;
      // A Feed outage must not prevent login or expose SSM errors.
      console.error("Feed cookie signing unavailable");
      return {} as Record<string, string>;
    }
  };
}
