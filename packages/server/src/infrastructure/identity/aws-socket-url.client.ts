import { Sha256 } from "@aws-crypto/sha256-js";
import { AssumeRoleCommand, STSClient, type AssumeRoleCommandOutput } from "@aws-sdk/client-sts";
import { memoize } from "@smithy/core/config";
import { buildQueryString, HttpRequest } from "@smithy/core/protocols";
import { SignatureV4 } from "@smithy/signature-v4";
import type { EventStream } from "@yomawari/shared/auth";
import type { SessionMetadata } from "@yomawari/shared/domain/identity/session.entity";
import { socketBinding } from "./socket-binding.client";

const MAX_SECONDS = 300;
type Phase = "dev" | "prd";

export interface SignerStsClient {
  send(command: AssumeRoleCommand): Promise<AssumeRoleCommandOutput>;
}

interface SocketConfig {
  readonly phase: Phase;
  readonly region: string;
  readonly webOrigin: string;
  readonly sessionKeyArn: string;
  readonly apiId: string;
}

/** The native API hostname is the signed Host. CloudFront forwards the same path and query there. */
export function createAwsSocketIssuer(
  config: SocketConfig,
  sts: SignerStsClient = new STSClient({ region: config.region }),
  now: () => number = Date.now,
): (session: SessionMetadata) => Promise<EventStream | null> {
  const viewerHost = config.phase === "dev" ? "dev-intel.evetool.space" : "intel.evetool.space";
  const key = /^arn:aws:kms:([a-z0-9-]+):(\d{12}):key\/[0-9a-f-]+$/.exec(config.sessionKeyArn);
  if (
    !/^[a-z0-9]{10}$/.test(config.apiId) ||
    !key?.[2] ||
    key[1] !== config.region ||
    config.webOrigin !== `https://${viewerHost}`
  ) {
    throw new Error("Invalid WebSocket API configuration for this Phase.");
  }
  const hostname = `${config.apiId}.execute-api.${config.region}.amazonaws.com`;
  const roleArn = `arn:aws:iam::${key[2]}:role/eve-yomawari-${config.phase}-ws-signer`;
  // Reuse only this dedicated role's temporary credentials, never ambient Lambda credentials.
  const credentials = memoize(
    async () => {
      const { Credentials: c } = await sts.send(
        new AssumeRoleCommand({
          RoleArn: roleArn,
          RoleSessionName: "yomawari-ws",
          DurationSeconds: 900,
        }),
      );
      if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration)
        throw new Error("Missing temporary signer credentials.");
      return {
        accessKeyId: c.AccessKeyId,
        secretAccessKey: c.SecretAccessKey,
        sessionToken: c.SessionToken,
        expiration: c.Expiration,
      };
    },
    (c) => c.expiration.getTime() - now() <= MAX_SECONDS * 1000,
  );
  return async (session) => {
    try {
      if (!/^[0-9a-f]{64}$/.test(session.id) || session.expiresAt.getTime() <= now()) return null;
      const c = await credentials();
      const start = Math.floor(now() / 1000);
      const until = Math.floor(
        Math.min(session.expiresAt.getTime(), c.expiration.getTime()) / 1000,
      );
      const expiresIn = Math.min(MAX_SECONDS, until - start);
      if (expiresIn <= 0) return null;
      const signer = new SignatureV4({
        region: config.region,
        service: "execute-api",
        sha256: Sha256,
        credentials: c,
      });
      const request = new HttpRequest({
        method: "GET",
        protocol: "https:",
        hostname,
        path: "/ws",
        headers: { host: hostname },
        query: {
          v: "1",
          characterId: String(session.characterId),
          sessionHash: session.id,
          binding: socketBinding(session),
        },
      });
      const signed = await signer.presign(request, {
        expiresIn,
        signingDate: new Date(start * 1000),
      });
      if (!signed.query?.["X-Amz-Signature"]) return null;
      return {
        url: `wss://${viewerHost}/ws?${buildQueryString(signed.query)}`,
        expiresAt: new Date((start + expiresIn) * 1000).toISOString(),
      };
    } catch {
      // Keep the signed-in session usable; provider errors and signed URLs are never logged.
      return null;
    }
  };
}
