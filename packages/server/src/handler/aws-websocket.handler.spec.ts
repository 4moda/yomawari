import { describe, expect, it, vi } from "vitest";
import { createWebSocketHandler } from "./aws-websocket.handler";

function fixture() {
  const secret = "s".repeat(43),
    id = "a".repeat(64);
  const session = {
    id,
    characterId: 42,
    createdAt: new Date(1),
    expiresAt: new Date(100_000),
    binding: "b".repeat(64),
  };
  const origin = "https://dev-intel.example",
    signerPrefix = "arn:aws:sts::000000000001:assumed-role/dev-signer/";
  const proof = "s".repeat(43),
    connectionId = "abc_1=";
  const connect = vi.fn(async () => {}),
    disconnect = vi.fn(async () => {}),
    closeOthers = vi.fn(async () => {}),
    current = vi.fn<() => Promise<{ session: typeof session; version: number } | null>>(() =>
      Promise.resolve({ session, version: 5 }),
    );
  const handler = createWebSocketHandler({
    origin,
    signerPrefix,
    sessionKey: (s) => (s === secret ? id : "other"),
    prove: (s) => Promise.resolve(s === proof),
    session: current,
    connect,
    disconnect,
    closeOthers,
    now: () => 2000,
  });
  const event = {
    requestContext: {
      requestId: "gateway-request=",
      eventType: "CONNECT",
      routeKey: "$connect",
      stage: "ws",
      apiId: "123456abcd",
      connectionId,
      identity: { userArn: signerPrefix + "web-1" },
    },
    headers: {
      Origin: origin,
      Cookie: "__Host-yomawari_session=" + secret,
      "x-yomawari-ws-origin-proof": proof,
    },
    queryStringParameters: {
      v: "1",
      sessionHash: id,
      characterId: "42",
      binding: session.binding,
    },
  };
  return { event, handler, connect, disconnect, closeOthers, current, secret, id };
}
describe("AWS WebSocket lifecycle admission", () => {
  it("records one independently authenticated, live browser session", async () => {
    const f = fixture();
    expect(await f.handler(f.event)).toMatchObject({ statusCode: 200 });
    expect(f.connect).toHaveBeenCalledExactlyOnceWith(
      {
        id: "abc_1=",
        session: f.id,
        binding: f.event.queryStringParameters.binding,
        expiresAt: 100_000,
        version: 5,
      },
      2000,
    );
    expect(f.closeOthers).toHaveBeenCalledExactlyOnceWith("123456abcd", f.id, "abc_1=");
  });
  it("rejects missing edge proof, wrong origin or principal, and duplicate credentials", async () => {
    const f = fixture(),
      e = f.event;
    for (const bad of [
      { ...e, headers: { ...e.headers, "x-yomawari-ws-origin-proof": "" } },
      { ...e, headers: { ...e.headers, Origin: "https://other.example" } },
      { ...e, requestContext: { ...e.requestContext, apiId: "other.example/" } },
      { ...e, requestContext: { ...e.requestContext, identity: { userArn: "someone-else" } } },
      { ...e, headers: { ...e.headers, Cookie: e.headers.Cookie + "; " + e.headers.Cookie } },
      { ...e, multiValueQueryStringParameters: { v: ["1", "2"] } },
      { ...e, multiValueHeaders: { "x-yomawari-ws-origin-proof": ["wrong", "right"] } },
      { ...e, queryStringParameters: { ...e.queryStringParameters, sessionHash: "other" } },
      { ...e, queryStringParameters: { ...e.queryStringParameters, binding: "outdated" } },
      { ...e, queryStringParameters: { ...e.queryStringParameters, characterId: "43" } },
    ])
      expect(await f.handler(bad)).toMatchObject({ statusCode: 403 });
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("fails closed on a revoked session, on expiry, and on a storage race without echoing diagnostics", async () => {
    const f = fixture(),
      live = await f.current();
    if (!live) throw new Error("Invalid test fixture");
    f.current.mockResolvedValueOnce(null);
    expect(await f.handler(f.event)).toEqual({ statusCode: 403, body: "Forbidden" });

    f.current.mockResolvedValueOnce({
      ...live,
      session: { ...live.session, expiresAt: new Date(2000) },
    });
    expect(await f.handler(f.event)).toEqual({ statusCode: 403, body: "Forbidden" });
    const warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
    f.connect.mockRejectedValueOnce(new Error(f.secret));
    expect(
      await f.handler({
        ...f.event,
        requestContext: {
          ...f.event.requestContext,
          requestId: "SENTINEL_CLIENT_OVERRIDE",
          extendedRequestId: "gateway-request=",
        },
      }),
    ).toEqual({ statusCode: 503, body: "Unavailable" });
    expect(warn.mock.calls).toEqual([
      [
        {
          event: "websocket_failed",
          stage: "connect",
          status: 503,
          apiGatewayRequestId: "gateway-request=",
        },
      ],
    ]);
    warn.mockRestore();
  });
  it("disconnects through the native scoped route without retaining a cookie", async () => {
    const f = fixture(),
      ctx = { ...f.event.requestContext, eventType: "DISCONNECT", routeKey: "$disconnect" };
    expect(await f.handler({ requestContext: ctx })).toMatchObject({ statusCode: 200 });
    expect(f.disconnect).toHaveBeenCalledWith(ctx.connectionId);
    expect(f.current).not.toHaveBeenCalled();
    expect(await f.handler({ requestContext: { ...ctx, stage: "other" } })).toMatchObject({
      statusCode: 403,
    });
  });
  it("logs only safe DEBUG metadata for completed gateway lifecycle events", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const f = fixture();
    expect(await f.handler(f.event)).toMatchObject({ statusCode: 200 });
    expect(
      await f.handler({
        requestContext: {
          ...f.event.requestContext,
          requestId: "disconnect-request=",
          eventType: "DISCONNECT",
          routeKey: "$disconnect",
        },
      }),
    ).toMatchObject({ statusCode: 200 });
    expect(debug.mock.calls).toEqual([
      [{ event: "websocket_connected", status: 200, apiGatewayRequestId: "gateway-request=" }],
      [
        {
          event: "websocket_disconnected",
          status: 200,
          apiGatewayRequestId: "disconnect-request=",
        },
      ],
    ]);
    debug.mockRestore();
  });
});
