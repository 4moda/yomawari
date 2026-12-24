import { afterEach, describe, expect, it, vi } from "vitest";
import { log, schedulerExecutionId, withGatewayRequest } from "./logger";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runtime diagnostic log", () => {
  it("emits one structured message with the Gateway ID and no request content", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    withGatewayRequest(
      {
        requestContext: { requestId: "client-override", extendedRequestId: "gateway-id=" },
        headers: { authorization: "SENTINEL_HEADER" },
        body: "SENTINEL_BODY",
      },
      () => {
        log.warn({ event: "operation_failed", status: 503 });
      },
    );
    expect(warn.mock.calls).toEqual([
      [
        {
          event: "operation_failed",
          status: 503,
          apiGatewayRequestId: "gateway-id=",
        },
      ],
    ]);
    log.warn({ event: "periodic_task" });
    expect(warn.mock.calls.at(-1)).toEqual([{ event: "periodic_task" }]);
  });

  it("isolates request context over asynchronous execution", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await Promise.all(
      ["one", "two"].map((requestId) =>
        withGatewayRequest({ requestContext: { requestId } }, async () => {
          await Promise.resolve();
          log.info({ event: "complete", sample: requestId });
        }),
      ),
    );
    expect(info.mock.calls).toEqual([
      [{ event: "complete", sample: "one", apiGatewayRequestId: "one" }],
      [{ event: "complete", sample: "two", apiGatewayRequestId: "two" }],
    ]);
  });

  it("omits malformed or absent context and keeps the selected severity", () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    withGatewayRequest({ requestContext: { requestId: "bad\nheader" } }, () => {
      log.debug({ event: "detail" });
    });
    log.error({ event: "failed" });
    expect(debug.mock.calls).toEqual([[{ event: "detail" }]]);
    expect(error.mock.calls).toEqual([[{ event: "failed" }]]);
  });

  it("reads only a well-formed Scheduler execution ID", () => {
    expect(schedulerExecutionId({ schedulerExecutionId: "d32c5-kddcf5" })).toBe("d32c5-kddcf5");
    for (const event of [
      null,
      {},
      { schedulerExecutionId: 1 },
      { schedulerExecutionId: "<aws.scheduler.execution-id>" },
    ])
      expect(schedulerExecutionId(event)).toBeUndefined();
  });
});
