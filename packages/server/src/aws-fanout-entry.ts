import { decodeFanoutNotification } from "./infrastructure/activity/killmail-notification.client";
import {
  ApiGatewayManagementApiClient,
  DeleteConnectionCommand,
  GoneException,
  PostToConnectionCommand,
} from "@aws-sdk/client-apigatewaymanagementapi";
import { DynamoDBClient, QueryCommand, type AttributeValue } from "@aws-sdk/client-dynamodb";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { socketBinding } from "./infrastructure/identity/socket-binding.client";
import { createFanoutHandler, type FanoutConnection } from "./handler/killmail-fanout.handler";
import { DynamoWebSocketRepository } from "./infrastructure/identity/session/dynamo-websocket.repository";

export function buildFanout(env: NodeJS.ProcessEnv, now = Date.now) {
  const phase = env["YOMAWARI_PHASE"];
  const queueArn = env["FANOUT_QUEUE_ARN"];
  const region = env["AWS_REGION"];
  const apiId = env["WS_API_ID"];
  if (
    (phase !== "dev" && phase !== "prd") ||
    !region ||
    !/^[a-z]{2}-[a-z0-9-]+-\d+$/.test(region) ||
    !queueArn ||
    !new RegExp("^arn:aws:sqs:" + region + ":[0-9]{12}:eve-yomawari-" + phase + "-fanout$").test(
      queueArn,
    ) ||
    !apiId ||
    !/^[a-z0-9]{10}$/.test(apiId)
  )
    throw new Error("Invalid fanout configuration");
  const db = new DynamoDBClient({ region });
  const store = new DynamoWebSocketRepository(db, phase);
  const gateway = new ApiGatewayManagementApiClient({
    region,
    endpoint: `https://${apiId}.execute-api.${region}.amazonaws.com/ws`,
  });
  const queue = new SQSClient({ region });
  const queueUrl = queueArn.replace(
    /^arn:aws:sqs:([^:]+):([^:]+):/,
    "https://sqs.$1.amazonaws.com/$2/",
  );
  return createFanoutHandler(
    queueArn,
    {
      decode: decodeFanoutNotification,
      async pages(range) {
        const pages: FanoutConnection[][] = [];
        let key: Record<string, AttributeValue> | undefined;
        do {
          const page = await db.send(
            new QueryCommand({
              TableName: `eve-yomawari-${phase}-table`,
              ConsistentRead: true,
              KeyConditionExpression: range ? "pk = :pk AND sk BETWEEN :from AND :to" : "pk = :pk",
              ExpressionAttributeValues: {
                ":pk": { S: "WS#CONNECTIONS" },
                ...(range && { ":from": { S: range.from }, ":to": { S: range.to } }),
              },
              Limit: 100,
              ExclusiveStartKey: key,
              Select: "SPECIFIC_ATTRIBUTES",
              ProjectionExpression: "sk, #s, #b, expiresAt",
              ExpressionAttributeNames: { "#s": "session", "#b": "binding" },
            }),
          );
          const connections = (page.Items ?? []).map((row): FanoutConnection => {
            const id = row.sk?.S,
              hash = row.session?.S,
              binding = row.binding?.S,
              expiresAt = Number(row.expiresAt?.N);
            if (
              !id ||
              !hash ||
              !/^[0-9a-f]{64}$/.test(hash) ||
              !binding ||
              !/^[0-9a-f]{64}$/.test(binding) ||
              !Number.isSafeInteger(expiresAt)
            )
              throw new Error("Invalid presence");
            return { id, hash, binding, expiresAt };
          });
          if (connections.length > 0) pages.push(connections);
          key = page.LastEvaluatedKey;
        } while (key);
        return pages;
      },
      async enqueue(body, { from, to }) {
        // The body stays a plain notification, so the receiver validates it like the original.
        await queue.send(
          new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: Buffer.from(body).toString(),
            MessageAttributes: {
              from: { DataType: "String", StringValue: from },
              to: { DataType: "String", StringValue: to },
            },
          }),
        );
      },
      async eligible(page) {
        const sessionOf = await store.sessions(page.map((x) => toSessionId(x.hash)));
        return (connection) => {
          const session = sessionOf(toSessionId(connection.hash));
          return (
            !!session &&
            session.expiresAt.getTime() > now() &&
            socketBinding(session) === connection.binding
          );
        };
      },
      async post(id, bytes) {
        try {
          await gateway.send(new PostToConnectionCommand({ ConnectionId: id, Data: bytes }));
          return "sent";
        } catch (error) {
          if (error instanceof GoneException) return "gone";
          throw error;
        }
      },
      async close(id) {
        try {
          await gateway.send(new DeleteConnectionCommand({ ConnectionId: id }));
        } catch (error) {
          if (!(error instanceof GoneException)) throw error;
        }
      },
      prune: (connection) => store.prune(connection.id, connection.hash, connection.binding),
    },
    now,
  );
}
let warmed: ReturnType<typeof buildFanout> | undefined;
export const fanout = (event: Parameters<ReturnType<typeof buildFanout>>[0]) =>
  (warmed ??= buildFanout(process.env))(event);
