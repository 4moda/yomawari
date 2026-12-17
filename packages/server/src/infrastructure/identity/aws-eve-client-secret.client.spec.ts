import { GetSecretValueCommand, type SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createAwsEveClientSecretReader,
  type AwsSecretsManagerClient,
} from "./aws-eve-client-secret.client";

const arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:test/dev-AbCd12";
const otherArn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:test/prd-EfGh34";
const fixtureSecret = "  synthetic-client-secret  ";

function fakeSend() {
  return vi.fn<AwsSecretsManagerClient["send"]>().mockResolvedValue({
    $metadata: {},
    ARN: arn,
    SecretString: fixtureSecret,
  });
}

describe("createAwsEveClientSecretReader", () => {
  it("accepts the real AWS SDK client type without creating one in tests", () => {
    expectTypeOf<SecretsManagerClient>().toExtend<AwsSecretsManagerClient>();
  });

  it("reads AWSCURRENT with the bound ARN and preserves the secret exactly", async () => {
    const send = fakeSend();
    const read = createAwsEveClientSecretReader({ phase: "dev", secretArn: arn, client: { send } });

    await expect(read("dev", arn)).resolves.toBe(fixtureSecret);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(GetSecretValueCommand);
    expect(command?.input).toEqual({ SecretId: arn, VersionStage: "AWSCURRENT" });
  });

  it.each(["test/dev", arn.slice(0, -7), `${arn}\n`, `${arn}:AWSCURRENT`, `${arn}*`])(
    "rejects an incomplete or invalid configured ARN (%j)",
    (secretArn) => {
      const send = fakeSend();
      expect(() =>
        createAwsEveClientSecretReader({ phase: "dev", secretArn, client: { send } }),
      ).toThrow(/^AWS Secrets Manager reader requires a complete Secrets Manager secret ARN\.$/);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("rejects an invalid configured phase before consulting the SDK", () => {
    const send = fakeSend();
    expect(() =>
      createAwsEveClientSecretReader({ phase: "prod", secretArn: arn, client: { send } }),
    ).toThrow(/^AWS Secrets Manager reader requires phase dev or prd\.$/);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not request another phase or a different ARN", async () => {
    const send = fakeSend();
    const read = createAwsEveClientSecretReader({ phase: "dev", secretArn: arn, client: { send } });

    await expect(read("prd", arn)).rejects.toThrow(/Requested phase does not match/);
    await expect(read("dev", otherArn)).rejects.toThrow(/Requested secret ARN does not match/);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([{ ARN: otherArn }, {}])(
    "requires the response to identify the exact ARN (%j)",
    async (identity) => {
      const send = fakeSend().mockResolvedValueOnce({
        $metadata: {},
        ...identity,
        SecretString: fixtureSecret,
      });
      const read = createAwsEveClientSecretReader({
        phase: "dev",
        secretArn: arn,
        client: { send },
      });

      await expect(read("dev", arn)).rejects.toThrow(
        /^AWS Secrets Manager returned a secret for an unexpected ARN\.$/,
      );
    },
  );

  it.each([
    [{ SecretBinary: Uint8Array.of(42), SecretString: fixtureSecret }, /returned a binary secret/],
    [{}, /missing SecretString/],
    [{ SecretString: "" }, /returned a blank SecretString/],
    [{ SecretString: " \n\t" }, /returned a blank SecretString/],
  ] as const)("rejects missing, binary, or blank data (%j)", async (payload, message) => {
    const send = fakeSend().mockResolvedValueOnce({ $metadata: {}, ARN: arn, ...payload });
    const read = createAwsEveClientSecretReader({ phase: "dev", secretArn: arn, client: { send } });

    await expect(read("dev", arn)).rejects.toThrow(message);
  });

  it("does not expose a provider error, cause, request ARN, or payload", async () => {
    const send = fakeSend().mockRejectedValueOnce(new Error(arn, { cause: fixtureSecret }));
    const read = createAwsEveClientSecretReader({ phase: "dev", secretArn: arn, client: { send } });

    const result = read("dev", arn);
    await expect(result).rejects.toThrow(
      /^Unable to read the EVE client secret from AWS Secrets Manager\.$/,
    );
    await expect(result).rejects.not.toHaveProperty("cause");
  });
});
