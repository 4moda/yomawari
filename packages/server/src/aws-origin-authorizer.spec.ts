import type { GetParameterCommand } from "@aws-sdk/client-ssm";
import { describe, expect, it, vi } from "vitest";
import { createOriginAuthorizer } from "./aws-origin-authorizer";

const proof = "synthetic_".padEnd(48, "x");
const env = { YOMAWARI_PHASE: "dev", AWS_REGION: "ap-northeast-1" };
const event = (value: unknown = proof) => ({
  version: "2.0",
  type: "REQUEST",
  headers: { "x-yomawari-origin-proof": value },
});
const parameter = {
  Name: "/eve/yomawari/dev/http-origin-proof",
  Type: "SecureString" as const,
  Value: proof,
};

describe("HTTP origin REQUEST authorizer", () => {
  it("admits the forwarded proof without reading/changing end-user authorization", async () => {
    const send = vi.fn().mockResolvedValue({ Parameter: parameter });
    const authorize = createOriginAuthorizer(env, () => ({ send }));
    const forwarded = {
      ...event(),
      headers: { ...event().headers, authorization: "Bearer end-user", cookie: "session=owner" },
    };
    expect(await authorize(forwarded)).toEqual({ isAuthorized: true });
    expect(forwarded.headers.authorization).toBe("Bearer end-user");
    expect((send.mock.calls[0]?.[0] as GetParameterCommand).input).toEqual({
      Name: parameter.Name,
      WithDecryption: true,
    });
  });
  it.each([
    undefined,
    null,
    {},
    { ...event(), version: "1.0" },
    event(""),
    event("wrong"),
    event([proof]),
    event(`${proof},${proof}`),
    { ...event(), headers: { "x-yomawari-origin-proof": proof, "X-Yomawari-Origin-Proof": proof } },
  ])("rejects malformed/missing proof before SSM or the app", async (input) => {
    const create = vi.fn();
    const authorize = createOriginAuthorizer(env, create);
    expect(await authorize(input)).toEqual({ isAuthorized: false });
    expect(create).not.toHaveBeenCalled();
  });
  it("rejects valid-shaped but incorrect proof", async () => {
    const authorize = createOriginAuthorizer(env, () => ({
      send: vi.fn().mockResolvedValue({ Parameter: parameter }),
    }));
    expect(await authorize(event("z".repeat(48)))).toEqual({ isAuthorized: false });
    expect(await authorize(event("z".repeat(43)))).toEqual({ isAuthorized: false });
  });
  it.each([
    { ...env, YOMAWARI_PHASE: "prd" },
    { ...env, AWS_REGION: "" },
  ])("rejects incorrect deployment binding", async (config) => {
    const create = vi.fn();
    expect(await createOriginAuthorizer(config, create)(event())).toEqual({ isAuthorized: false });
    expect(create).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { Parameter: { ...parameter, Name: "/eve/yomawari/prd/http-origin-proof" } },
    { Parameter: { ...parameter, Type: "String" } },
    { Parameter: { ...parameter, Value: "" } },
  ])("rejects unexpected SSM responses", async (response) => {
    expect(
      await createOriginAuthorizer(env, () => ({ send: vi.fn().mockResolvedValue(response) }))(
        event(),
      ),
    ).toEqual({ isAuthorized: false });
  });
  it("expires cached values, fails closed on lookup failure and retries without returning provider details", async () => {
    let time = 0;
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Parameter: parameter })
      .mockRejectedValueOnce(new Error("sensitive-provider-detail"))
      .mockResolvedValue({ Parameter: parameter });
    const authorize = createOriginAuthorizer(
      env,
      () => ({ send }),
      () => time,
    );
    expect(await authorize(event())).toEqual({ isAuthorized: true });
    time = 59_999;
    expect(await authorize(event())).toEqual({ isAuthorized: true });
    expect(send).toHaveBeenCalledTimes(1);
    time = 60_000;
    expect(await authorize(event())).toEqual({ isAuthorized: false });
    expect(await authorize(event())).toEqual({ isAuthorized: true });
  });
});
