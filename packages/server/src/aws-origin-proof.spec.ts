import type { GetParameterCommand } from "@aws-sdk/client-ssm";
import { describe, expect, it, vi } from "vitest";
import { createOriginProofGuard } from "./aws-origin-proof";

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

describe("HTTP origin proof guard", () => {
  it("admits the forwarded proof without reading/changing end-user authorization", async () => {
    const send = vi.fn().mockResolvedValue({ Parameter: parameter });
    const authorize = createOriginProofGuard(env, () => ({ send }));
    const forwarded = {
      ...event(),
      headers: { ...event().headers, authorization: "Bearer end-user", cookie: "session=owner" },
    };
    expect(await authorize(forwarded)).toBe(true);
    expect(forwarded.headers.authorization).toBe("Bearer end-user");
    expect((send.mock.calls[0]?.[0] as GetParameterCommand).input).toEqual({
      Name: parameter.Name,
      WithDecryption: true,
    });
  });
  it("reads only the prd proof for the prd entry", async () => {
    const name = "/eve/yomawari/prd/http-origin-proof";
    const send = vi.fn().mockResolvedValue({ Parameter: { ...parameter, Name: name } });
    const authorize = createOriginProofGuard({ ...env, YOMAWARI_PHASE: "prd" }, () => ({ send }));
    expect(await authorize(event())).toBe(true);
    expect((send.mock.calls[0]?.[0] as GetParameterCommand).input.Name).toBe(name);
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
    const authorize = createOriginProofGuard(env, create);
    expect(await authorize(input)).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
  it("rejects valid-shaped but incorrect proof", async () => {
    const authorize = createOriginProofGuard(env, () => ({
      send: vi.fn().mockResolvedValue({ Parameter: parameter }),
    }));
    expect(await authorize(event("z".repeat(48)))).toBe(false);
    expect(await authorize(event("z".repeat(43)))).toBe(false);
  });
  it.each([
    { ...env, YOMAWARI_PHASE: "invalid" },
    { ...env, AWS_REGION: "" },
  ])("rejects incorrect deployment binding", async (config) => {
    const create = vi.fn();
    expect(await createOriginProofGuard(config, create)(event())).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { Parameter: { ...parameter, Name: "/eve/yomawari/prd/http-origin-proof" } },
    { Parameter: { ...parameter, Type: "String" } },
    { Parameter: { ...parameter, Value: "" } },
  ])("rejects unexpected SSM responses", async (response) => {
    expect(
      await createOriginProofGuard(env, () => ({ send: vi.fn().mockResolvedValue(response) }))(
        event(),
      ),
    ).toBe(false);
  });
  it("expires cached values, fails closed on lookup failure and retries without returning provider details", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let time = 0;
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Parameter: parameter })
      .mockRejectedValueOnce(new Error("sensitive-provider-detail"))
      .mockResolvedValue({ Parameter: parameter });
    const authorize = createOriginProofGuard(
      env,
      () => ({ send }),
      () => time,
    );
    expect(await authorize(event())).toBe(true);
    time = 59_999;
    expect(await authorize(event())).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    time = 60_000;
    expect(await authorize(event())).toBe(false);
    expect(warn.mock.calls).toEqual([
      ["HTTP origin proof unavailable (event=http_origin_proof_failed, reason=lookup_failed)"],
    ]);
    expect(await authorize(event())).toBe(true);
    warn.mockRestore();
  });
});
