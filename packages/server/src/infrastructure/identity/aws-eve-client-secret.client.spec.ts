import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { createAwsEveClientSecretReader, type AwsSsmClient } from "./aws-eve-client-secret.client";

const name = "/eve/yomawari/dev/eve-sso-client-secret";
const otherName = "/eve/yomawari/prd/eve-sso-client-secret";
const value = "  synthetic-client-secret  ";
const parameter = { Name: name, Type: "SecureString" as const, Value: value };
function fakeSend() {
  return vi.fn<AwsSsmClient["send"]>().mockResolvedValue({ $metadata: {}, Parameter: parameter });
}

describe("createAwsEveClientSecretReader", () => {
  it("accepts the real SDK client type without constructing it", () => {
    expectTypeOf<SSMClient>().toExtend<AwsSsmClient>();
  });
  it("requests exact name with decryption and preserves the value", async () => {
    const send = fakeSend();
    const read = createAwsEveClientSecretReader({
      phase: "dev",
      parameterName: name,
      client: { send },
    });
    await expect(read("dev", name)).resolves.toBe(value);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetParameterCommand);
    expect(send.mock.calls[0]?.[0].input).toEqual({ Name: name, WithDecryption: true });
  });
  it.each([
    otherName,
    "",
    "eve/yomawari/dev/eve-sso-client-secret",
    `${name}:1`,
    `${name}:label`,
    `${name}*`,
    `${name}\n`,
    "arn:aws:ssm:ap-northeast-1:123456789012:parameter/eve/yomawari/dev/eve-sso-client-secret",
  ])("rejects a wrong or malformed configured name (%j)", (parameterName) => {
    const send = fakeSend();
    expect(() =>
      createAwsEveClientSecretReader({ phase: "dev", parameterName, client: { send } }),
    ).toThrow(/requires the EVE client secret parameter name/);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects an unsupported phase", () => {
    expect(() =>
      createAwsEveClientSecretReader({
        phase: "prod",
        parameterName: name,
        client: { send: fakeSend() },
      }),
    ).toThrow(/requires phase dev or prd/);
  });
  it("rejects a different requested name or phase before sending", async () => {
    const send = fakeSend();
    const read = createAwsEveClientSecretReader({
      phase: "dev",
      parameterName: name,
      client: { send },
    });
    await expect(read("prd", name)).rejects.toThrow(/does not match/);
    await expect(read("dev", otherName)).rejects.toThrow(/does not match/);
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    undefined,
    {},
    { ...parameter, Name: otherName },
    { ...parameter, Type: "String" },
    { ...parameter, Type: "StringList" },
    { ...parameter, Type: undefined },
    { ...parameter, Value: undefined },
    { ...parameter, Value: "" },
    { ...parameter, Value: " \n\t" },
  ])("rejects missing, unencrypted, mismatched or empty data (%j)", async (Parameter) => {
    const send = fakeSend().mockResolvedValueOnce({
      $metadata: {},
      ...(Parameter === undefined ? {} : { Parameter }),
    });
    const read = createAwsEveClientSecretReader({
      phase: "dev",
      parameterName: name,
      client: { send },
    });
    await expect(read("dev", name)).rejects.toThrow(/AWS SSM returned/);
  });
  it.each([null, undefined, "synthetic-invalid-response"])(
    "rejects malformed SDK output (%j)",
    async (response) => {
      const send = fakeSend().mockResolvedValueOnce(
        response as unknown as Awaited<ReturnType<AwsSsmClient["send"]>>,
      );
      const read = createAwsEveClientSecretReader({
        phase: "dev",
        parameterName: name,
        client: { send },
      });
      await expect(read("dev", name)).rejects.toThrow(
        /^AWS SSM returned an invalid secret response\.$/,
      );
    },
  );
  it("sanitizes provider errors without their cause or secret", async () => {
    const send = fakeSend().mockRejectedValueOnce(new Error(name, { cause: value }));
    const read = createAwsEveClientSecretReader({
      phase: "dev",
      parameterName: name,
      client: { send },
    });
    const result = read("dev", name);
    await expect(result).rejects.toThrow(/^Unable to read the EVE client secret from AWS SSM\.$/);
    await expect(result).rejects.not.toHaveProperty("cause");
  });
});
