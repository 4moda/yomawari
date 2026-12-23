import { log } from "./observability/diagnostic-logger";
import { socketBinding } from "./infrastructure/identity/socket-binding.client";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { timingSafeEqual } from "node:crypto";
import { createWebSocketHandler } from "./handler/aws-websocket.handler";
import { DynamoWebSocketRepository } from "./infrastructure/identity/session/dynamo-websocket.repository";
import { NodeSessionSecrets } from "./infrastructure/identity/session-secrets.client";
import { createAwsSocketCloser } from "./infrastructure/identity/aws-socket-closer.client";
import type { AwsSsmClient } from "./infrastructure/identity/aws-eve-client-secret.client";

const proofFormat = /^[A-Za-z0-9_-]{43,128}$/;
export function webSocketOriginProof(
  phase: "dev" | "prd",
  ssm: AwsSsmClient,
  now: () => number = Date.now,
) {
  const name = `/eve/yomawari/${phase}/ws-origin-proof`;
  let cached: { value: string; until: number } | undefined;
  return async (supplied: string) => {
    if (!proofFormat.test(supplied)) return false;
    if (!cached || cached.until <= now()) {
      cached = undefined;
      const { Parameter: p } = await ssm.send(
        new GetParameterCommand({ Name: name, WithDecryption: true }),
      );
      if (p?.Name !== name || p.Type !== "SecureString" || !p.Value || !proofFormat.test(p.Value)) {
        log.warn({ event: "websocket_origin_proof_failed", reason: "invalid_parameter" });
        return false;
      }
      cached = { value: p.Value, until: now() + 60_000 };
    }
    return (
      supplied.length === cached.value.length &&
      timingSafeEqual(Buffer.from(supplied), Buffer.from(cached.value))
    );
  };
}

let handle: ReturnType<typeof createWebSocketHandler> | undefined;
/** The ZIP may be shared with HTTP, but only the separately permissioned :live alias can serve WS. */
export async function websocketHandler(event: unknown, context: { invokedFunctionArn: string }) {
  const phase = process.env["YOMAWARI_PHASE"];
  const region = process.env["AWS_REGION"];
  const arn = context.invokedFunctionArn.split(":");
  if (
    (phase !== "dev" && phase !== "prd") ||
    !region ||
    !/^[a-z][a-z0-9-]+-[0-9]+$/.test(region) ||
    arn.length !== 8 ||
    arn[0] !== "arn" ||
    arn[1] !== "aws" ||
    arn[2] !== "lambda" ||
    arn[3] !== region ||
    !arn[4] ||
    !/^\d{12}$/.test(arn[4]) ||
    arn[5] !== "function" ||
    arn[6] !== `eve-yomawari-${phase}-websocket` ||
    arn[7] !== "live"
  )
    return { statusCode: 403, body: "Forbidden" };
  if (!handle) {
    const dynamo = new DynamoDBClient({ region });
    const repository = new DynamoWebSocketRepository(dynamo, phase);
    let closeSockets: ReturnType<typeof createAwsSocketCloser> | undefined;
    const secrets = new NodeSessionSecrets();
    handle = createWebSocketHandler({
      origin: `https://${phase === "dev" ? "dev-intel" : "intel"}.evetool.space`,
      signerPrefix: `arn:aws:sts::${arn[4]}:assumed-role/eve-yomawari-${phase}-ws-signer/`,
      sessionKey: (s) => secrets.idOf(s),
      prove: webSocketOriginProof(phase, new SSMClient({ region })),
      session: async (id) => {
        const found = await repository.session(toSessionId(id));
        return found
          ? {
              version: found.version,
              session: { ...found.session, binding: socketBinding(found.session) },
            }
          : null;
      },
      connect: (record, now) =>
        repository.connect({ ...record, session: toSessionId(record.session) }, now),
      disconnect: (id) => repository.disconnect(id),
      // Only this Phase's gateway may invoke the function, so the API ID never changes.
      closeOthers: (apiId, session, id) =>
        (closeSockets ??= createAwsSocketCloser({ region, apiId, phase }, dynamo))(
          toSessionId(session),
          id,
        ),
      now: Date.now,
    });
  }
  return handle(event);
}
