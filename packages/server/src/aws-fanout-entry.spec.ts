import { DynamoWebSocketRepository } from "./infrastructure/identity/session/dynamo-websocket.repository";
import { socketBinding } from "./infrastructure/identity/socket-binding.client";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, it, expect, vi } from "vitest";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  ApiGatewayManagementApiClient,
  DeleteConnectionCommand,
  GoneException,
  PostToConnectionCommand,
} from "@aws-sdk/client-apigatewaymanagementapi";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { buildFanout } from "./aws-fanout-entry";

// The SDK overloads send with a callback as its final overload; our adapters use its promise form.
const dynamo = DynamoDBClient.prototype as { send(command: unknown): Promise<unknown> };
const management = ApiGatewayManagementApiClient.prototype as {
  send(command: unknown): Promise<unknown>;
};
const sqs = SQSClient.prototype as { send(command: unknown): Promise<unknown> };
const arn = "arn:aws:sqs:ap-northeast-1:111111111111:eve-yomawari-dev-fanout";
const env = {
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_PHASE: "dev",
  WS_API_ID: "abc0123456",
  FANOUT_QUEUE_ARN: arn,
};
describe("AWS fanout", () => {
  it("rejects a different Phase/Region queue or arbitrary management endpoint", () => {
    for (const change of [
      { YOMAWARI_PHASE: "prd" },
      { AWS_REGION: "us-east-1" },
      { WS_API_ID: "bad.example" },
    ])
      expect(() => buildFanout({ ...env, ...change })).toThrow("Invalid fanout configuration");
  });
  it("pages the Phase table without scanning and only closes the connection of a missing session", async () => {
    const cursor = { pk: { S: "WS#CONNECTIONS" }, sk: { S: "a" } };
    const send = vi.spyOn(dynamo, "send").mockImplementation(async (command: unknown) => {
      await Promise.resolve();
      const {
        constructor: { name },
        input,
      } = command as { constructor: { name: string }; input: Record<string, unknown> };
      expect(input.TableName ?? "eve-yomawari-dev-table").toBe("eve-yomawari-dev-table");
      if (name === "QueryCommand") {
        expect(input.Select).toBe("SPECIFIC_ATTRIBUTES");
        expect(input.ConsistentRead).toBe(true);
        return input.ExclusiveStartKey
          ? { Items: [] }
          : {
              LastEvaluatedKey: cursor,
              Items: [
                {
                  ...cursor,
                  session: { S: "a".repeat(64) },
                  binding: { S: "b".repeat(64) },
                  expiresAt: { N: "1000" },
                },
              ],
            };
      }
      if (name === "GetItemCommand") {
        expect(input.ConsistentRead).toBe(true);
        return {};
      }
      if (name === "TransactWriteItemsCommand") return {};
      throw new Error("unexpected AWS operation");
    });
    const post = vi
      .spyOn(management, "send")
      .mockRejectedValue(new GoneException({ message: "gone", $metadata: {} }));
    try {
      expect(
        await buildFanout(
          env,
          () => 100,
        )({
          Records: [
            {
              messageId: "one",
              eventSource: "aws:sqs",
              eventSourceARN: arn,
              body: JSON.stringify({
                v: 1,
                type: "killmail.observed",
                at: "2026-01-01T00:00:00Z",
                id: "a",
                killmails: [],
                names: {},
                tickers: {},
              }),
            },
          ],
        }),
      ).toEqual({ batchItemFailures: [] });
      expect(send).toHaveBeenCalledTimes(4);
      expect(post).toHaveBeenCalledOnce();
      expect(post.mock.calls[0]?.[0]).toBeInstanceOf(DeleteConnectionCommand);
    } finally {
      vi.restoreAllMocks();
    }
  });
  it("queues one notification per page of 100, and reads only that range for it", async () => {
    const row = (sk: string) => ({
      sk: { S: sk },
      session: { S: "a".repeat(64) },
      binding: { S: "b".repeat(64) },
      expiresAt: { N: "1000" },
    });
    const query = vi
      .spyOn(dynamo, "send")
      .mockResolvedValueOnce({ Items: [row("a"), row("b")], LastEvaluatedKey: { sk: { S: "b" } } })
      .mockResolvedValueOnce({ Items: [row("c")] })
      .mockResolvedValueOnce({ Items: [] });
    const queued = vi.spyOn(sqs, "send").mockResolvedValue({});
    const notification = {
      v: 1,
      type: "killmail.observed",
      id: "a",
      at: "2026-01-01T00:00:00Z",
      killmails: [],
      names: {},
      tickers: {},
    };
    const record = {
      messageId: "one",
      eventSource: "aws:sqs",
      eventSourceARN: arn,
      body: JSON.stringify({ ...notification, privateContext: "extra" }),
    };
    try {
      const run = buildFanout(env, () => 100);
      expect(await run({ Records: [record] })).toEqual({ batchItemFailures: [] });
      const messages = queued.mock.calls.map(([command]) => (command as SendMessageCommand).input);
      const range = (from: string, to: string) => ({
        QueueUrl: "https://sqs.ap-northeast-1.amazonaws.com/111111111111/eve-yomawari-dev-fanout",
        MessageBody: JSON.stringify(notification),
        MessageAttributes: {
          from: { DataType: "String", StringValue: from },
          to: { DataType: "String", StringValue: to },
        },
      });
      expect(messages).toEqual([range("a", "b"), range("c", "c")]);

      // Lambda receives the same attributes with a lower-case first letter.
      const messageAttributes = { from: { stringValue: "a" }, to: { stringValue: "b" } };
      expect(await run({ Records: [{ ...record, messageAttributes }] })).toEqual({
        batchItemFailures: [],
      });
      expect(query.mock.calls[2]?.[0]).toMatchObject({
        input: {
          KeyConditionExpression: "pk = :pk AND sk BETWEEN :from AND :to",
          ExpressionAttributeValues: { ":from": { S: "a" }, ":to": { S: "b" } },
        },
      });
      expect(queued).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
    }
  });
  it.each(["current", "revoked", "expired"] as const)(
    "sends while the recorded binding is live and otherwise closes: %s",
    async (state) => {
      const id = toSessionId("a".repeat(64)),
        session = {
          id,
          characterId: toCharacterId(1),
          characterName: "Pilot",
          scopes: [],
          createdAt: new Date(1),
          expiresAt: new Date(900),
        };
      const binding = socketBinding(session);
      const delivered = vi.spyOn(management, "send").mockResolvedValue({});
      vi.spyOn(dynamo, "send").mockResolvedValue({
        Items: [
          {
            sk: { S: "client" },
            session: { S: id },
            binding: { S: binding },
            expiresAt: { N: "1500" },
          },
        ],
      });
      const pruned = vi.spyOn(DynamoWebSocketRepository.prototype, "prune").mockResolvedValue();
      vi.spyOn(DynamoWebSocketRepository.prototype, "session").mockResolvedValue({
        session: state === "revoked" ? { ...session, scopes: ["changed"] } : session,
        version: 2,
      });
      try {
        const run = buildFanout(env, () => (state === "expired" ? 900 : 100));
        expect(
          await run({
            Records: [
              {
                messageId: "a",
                eventSource: "aws:sqs",
                eventSourceARN: arn,
                body: JSON.stringify({
                  v: 1,
                  type: "killmail.observed",
                  at: "2026-01-01T00:00:00Z",
                  id: "a",
                  killmails: [],
                  names: {},
                  tickers: {},
                }),
              },
            ],
          }),
        ).toEqual({ batchItemFailures: [] });
        expect(delivered).toHaveBeenCalledOnce();
        expect(delivered.mock.calls[0]?.[0]).toBeInstanceOf(
          state === "current" ? PostToConnectionCommand : DeleteConnectionCommand,
        );
        expect(pruned).toHaveBeenCalledTimes(state === "current" ? 0 : 1);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );
});
