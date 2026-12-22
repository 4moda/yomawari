import { GoneException } from "@aws-sdk/client-apigatewaymanagementapi";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsSocketCloser, type SocketIndexDynamo } from "./aws-socket-closer.client";

const session = toSessionId("a".repeat(64));
const config = { region: "ap-northeast-1", apiId: "123456abcd", phase: "dev" } as const;
function fixture() {
  const query = vi.fn<SocketIndexDynamo["send"]>();
  const remove = vi.fn().mockResolvedValue({ $metadata: {} });
  const close = createAwsSocketCloser(config, { send: query }, { send: remove });
  return { close, query, remove };
}

afterEach(() => vi.restoreAllMocks());
describe("AWS socket closer", () => {
  it("strongly queries only the deleted session's Phase-local reverse index and closes each page", async () => {
    const { close, query, remove } = fixture();
    const key = { pk: { S: `WS#SESSION#${session}` }, sk: { S: "socket-1=" } };
    query
      .mockResolvedValueOnce({ $metadata: {}, Items: [{ sk: key.sk }], LastEvaluatedKey: key })
      .mockResolvedValueOnce({ $metadata: {}, Items: [{ sk: { S: "socket_2" } }] });
    await close(session);
    expect(query.mock.calls.map(([q]) => q.input)).toEqual([
      {
        TableName: "eve-yomawari-dev-table",
        ConsistentRead: true,
        Limit: 8,
        KeyConditionExpression: "#pk = :session",
        Select: "SPECIFIC_ATTRIBUTES",
        ProjectionExpression: "#sk",
        ExpressionAttributeNames: { "#pk": "pk", "#sk": "sk" },
        ExpressionAttributeValues: { ":session": key.pk },
      },
      { ...query.mock.calls[0]?.[0].input, ExclusiveStartKey: key },
    ]);
    expect(remove).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ input: { ConnectionId: "socket-1=" } }),
      query.mock.calls[0]?.[1],
    );
    expect(remove).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ input: { ConnectionId: "socket_2" } }),
      query.mock.calls[1]?.[1],
    );
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("keeps the connection that replaces the others", async () => {
    const { close, query, remove } = fixture();
    query.mockResolvedValue({ $metadata: {}, Items: [{ sk: { S: "old" } }, { sk: { S: "new" } }] });
    await close(session, "new");
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ input: { ConnectionId: "old" } }),
      expect.anything(),
    );
  });

  it("accepts an already gone connection and continues after other failures without logging metadata", async () => {
    const { close, query, remove } = fixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    query.mockResolvedValue({
      $metadata: {},
      Items: [{ sk: { S: "gone" } }, { sk: { S: "failed" } }, { sk: { S: "next" } }],
    });
    remove
      .mockRejectedValueOnce(
        new GoneException({ message: "Gone", $metadata: { httpStatusCode: 410 } }),
      )
      .mockRejectedValueOnce(new Error("Synthetic details"));
    await close(session);
    expect(remove).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "WebSocket cleanup incomplete (event=ws_cleanup_failed)",
    );
    warn.mockClear();
    query.mockResolvedValue({ $metadata: {}, Items: [{ sk: { S: "gone" } }] });
    remove.mockRejectedValueOnce(
      new GoneException({ message: "Gone", $metadata: { httpStatusCode: 410 } }),
    );
    await close(session);
    expect(warn).not.toHaveBeenCalled();
  });

  it("never calls management when the lookup fails, the session is malformed or the row is invalid", async () => {
    const { close, query, remove } = fixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await close(toSessionId("not-a-session-hash"));
    expect(query).not.toHaveBeenCalled();
    query.mockRejectedValueOnce(new Error("Synthetic storage details"));
    await close(session);
    query.mockResolvedValueOnce({ $metadata: {}, Items: [{ sk: { S: "not/a/path" } }] });
    await close(session);
    expect(remove).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
