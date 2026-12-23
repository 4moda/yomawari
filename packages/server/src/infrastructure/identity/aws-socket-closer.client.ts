import { log } from "../../observability/diagnostic-logger";
import {
  ApiGatewayManagementApiClient,
  DeleteConnectionCommand,
  GoneException,
  type DeleteConnectionCommandOutput,
} from "@aws-sdk/client-apigatewaymanagementapi";
import { QueryCommand, type QueryCommandOutput } from "@aws-sdk/client-dynamodb";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";

export interface SocketIndexDynamo {
  send(command: QueryCommand, options: { abortSignal: AbortSignal }): Promise<QueryCommandOutput>;
}
type SocketManagement = {
  send(
    command: DeleteConnectionCommand,
    options: { abortSignal: AbortSignal },
  ): Promise<DeleteConnectionCommandOutput>;
};

const BATCH_SIZE = 8;
const TIMEOUT_MS = 1_500;

/**
 * Closes the sockets registered for one session, on this Phase's native gateway: all of them after
 * a logout, or all except the newest one. Never rejects.
 */
export function createAwsSocketCloser(
  config: { region: string; apiId: string; phase: "dev" | "prd" },
  dynamo: SocketIndexDynamo,
  management: SocketManagement = new ApiGatewayManagementApiClient({
    region: config.region,
    endpoint: `https://${config.apiId}.execute-api.${config.region}.amazonaws.com/ws`,
  }),
): (session: SessionId, except?: string) => Promise<void> {
  const { phase } = config;
  if (!/^[a-z0-9]{10}$/.test(config.apiId) || !/^[a-z][a-z0-9-]+-[0-9]+$/.test(config.region)) {
    throw new Error("Invalid WebSocket API configuration for closing.");
  }
  return async (session, except) => {
    if (!/^[a-f0-9]{64}$/.test(session)) return;
    const options = { abortSignal: AbortSignal.timeout(TIMEOUT_MS) };
    let cursor: QueryCommandOutput["LastEvaluatedKey"];
    let incomplete = false;
    try {
      do {
        options.abortSignal.throwIfAborted();
        const page = await dynamo.send(
          new QueryCommand({
            TableName: `eve-yomawari-${phase}-table`,
            ConsistentRead: true,
            KeyConditionExpression: "#pk = :session",
            Select: "SPECIFIC_ATTRIBUTES",
            ProjectionExpression: "#sk",
            ExpressionAttributeNames: { "#pk": "pk", "#sk": "sk" },
            ExpressionAttributeValues: { ":session": { S: `WS#SESSION#${session}` } },
            Limit: BATCH_SIZE,
            ...(cursor ? { ExclusiveStartKey: cursor } : {}),
          }),
          options,
        );
        cursor = page.LastEvaluatedKey;
        const results = await Promise.allSettled(
          (page.Items ?? []).map(async (item) => {
            const id = item.sk?.S;
            if (typeof id !== "string" || !/^[A-Za-z0-9_=-]{1,128}$/.test(id)) {
              throw new Error("Invalid socket connection record.");
            }
            if (id === except) return;
            try {
              await management.send(new DeleteConnectionCommand({ ConnectionId: id }), options);
            } catch (error) {
              if (!(error instanceof GoneException)) throw error;
            }
          }),
        );
        incomplete ||= results.some(({ status }) => status === "rejected");
      } while (cursor && Object.keys(cursor).length > 0);
    } catch {
      incomplete = true;
    }
    // The gateway disconnect handler and TTL clean up its rows.
    if (incomplete) log.warn({ event: "ws_cleanup_failed" });
  };
}
