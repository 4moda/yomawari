import { describe, expect, it, vi } from "vitest";
import { type GetParameterCommand, type GetParameterCommandOutput } from "@aws-sdk/client-ssm";
import { webSocketOriginProof, websocketHandler } from "./aws-websocket-entry";
describe("WebSocket edge proof", () => {
  it("only reads the Phase WS SecureString; expired cache is not a fallback", async () => {
    let now = 0;
    const value = "s".repeat(43),
      Name = "/eve/yomawari/dev/ws-origin-proof";
    const send = vi.fn<(command: GetParameterCommand) => Promise<GetParameterCommandOutput>>(() =>
      Promise.resolve({
        $metadata: {},
        Parameter: { Name, Type: "SecureString" as const, Value: value },
      }),
    );
    const proof = webSocketOriginProof("dev", { send }, () => now);
    expect(await proof("bad")).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(await proof(value)).toBe(true);
    expect(send.mock.calls[0]?.[0].input).toEqual({ Name, WithDecryption: true });
    expect(await proof("z".repeat(43))).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    now = 60_000;
    send.mockResolvedValueOnce({
      $metadata: {},
      Parameter: {
        Name: "/eve/yomawari/dev/http-origin-proof",
        Type: "SecureString",
        Value: value,
      },
    });
    expect(await proof(value)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([
      [
        "WebSocket origin proof unavailable (event=websocket_origin_proof_failed, reason=invalid_parameter)",
      ],
    ]);
    warn.mockRestore();
  });
  it("will not wire the handler for a different function or unqualified invocation", async () => {
    expect(
      await websocketHandler(
        {},
        { invokedFunctionArn: "arn:aws:lambda:ap-northeast-1:000000000001:function:unrelated" },
      ),
    ).toEqual({ statusCode: 403, body: "Forbidden" });
  });
});
