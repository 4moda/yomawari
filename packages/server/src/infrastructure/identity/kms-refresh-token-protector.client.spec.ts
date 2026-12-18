import {
  EncryptCommand,
  DecryptCommand,
  type EncryptCommandOutput,
  type DecryptCommandOutput,
  type KMSClient,
} from "@aws-sdk/client-kms";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createKmsRefreshTokenProtector,
  type RefreshTokenKmsClient,
} from "./kms-refresh-token-protector.client";

const keyArn = "arn:aws:kms:ap-northeast-1:123456789012:key/12345678-1234-1234-1234-123456789abc";
const algorithm = "SYMMETRIC_DEFAULT";
const cipher = Uint8Array.of(1, 2, 3, 4);
const stored = "kms:v1:AQIDBA==";
const token = " \uFEFFsynthetic-更新-token ";
const plain = Buffer.from(token);
const context = { Service: "yomawari", Purpose: "session-refresh-token", Phase: "dev" };
type Send = (
  command: EncryptCommand | DecryptCommand,
) => Promise<EncryptCommandOutput & DecryptCommandOutput>;
function fixture() {
  const send = vi.fn<Send>().mockResolvedValue({
    $metadata: {},
    KeyId: keyArn,
    EncryptionAlgorithm: algorithm,
    CiphertextBlob: Buffer.from(cipher),
    Plaintext: plain,
  });
  const protector = createKmsRefreshTokenProtector({ phase: "dev", keyArn, client: { send } });
  return { send, protector };
}

describe("KMS refresh token protector", () => {
  it("accepts the real SDK client type without creating a live client", () => {
    expectTypeOf<KMSClient>().toExtend<RefreshTokenKmsClient>();
  });
  it("roundtrips an unchanged token with the same exact key and context", async () => {
    const { send, protector } = fixture();
    expect(await protector.protect(token)).toBe(stored);
    expect(await protector.unprotect(stored)).toBe(token);
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(EncryptCommand);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      KeyId: keyArn,
      EncryptionAlgorithm: algorithm,
      EncryptionContext: context,
      Plaintext: plain,
    });
    expect(send.mock.calls[1]?.[0]).toBeInstanceOf(DecryptCommand);
    expect(send.mock.calls[1]?.[0].input).toEqual({
      KeyId: keyArn,
      EncryptionAlgorithm: algorithm,
      EncryptionContext: context,
      CiphertextBlob: Buffer.from(cipher),
    });
  });
  it("separates Phase context and rejects a ciphertext from the other Phase", async () => {
    const send = vi.fn<Send>().mockImplementation((command: EncryptCommand | DecryptCommand) => {
      if (command.input.EncryptionContext?.Phase !== "dev")
        return Promise.reject(new Error("synthetic context mismatch"));
      return Promise.resolve({
        $metadata: {},
        KeyId: keyArn,
        EncryptionAlgorithm: algorithm,
        CiphertextBlob: Buffer.from(cipher),
        Plaintext: plain,
      });
    });
    const dev = createKmsRefreshTokenProtector({ phase: "dev", keyArn, client: { send } });
    const prd = createKmsRefreshTokenProtector({ phase: "prd", keyArn, client: { send } });
    await expect(prd.unprotect(await dev.protect(token))).rejects.toThrow(
      "Unable to protect or restore",
    );
    expect(send.mock.calls[1]?.[0].input.EncryptionContext).toEqual({ ...context, Phase: "prd" });
  });
  it.each([
    "",
    "alias/test",
    keyArn.replace("key/", "alias/"),
    keyArn + "\n",
    "12345678-1234-1234-1234-123456789abc",
  ])("rejects invalid key config %j", (value) => {
    const send = vi.fn();
    expect(() =>
      createKmsRefreshTokenProtector({ phase: "dev", keyArn: value, client: { send } }),
    ).toThrow("requires a Phase");
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects invalid Phase", () => {
    expect(() =>
      createKmsRefreshTokenProtector({ phase: "prod", keyArn, client: { send: vi.fn() } }),
    ).toThrow("requires a Phase");
  });
  it.each(["", "\ud800", "a".repeat(4097), "あ".repeat(1366)])(
    "rejects invalid plaintext before send (%#)",
    async (value) => {
      const { send, protector } = fixture();
      await expect(protector.protect(value)).rejects.toThrow("Unable to protect or restore");
      expect(send).not.toHaveBeenCalled();
    },
  );
  it("accepts exactly 4096 UTF-8 bytes", async () => {
    const { send, protector } = fixture();
    await protector.protect("a".repeat(4096));
    const command = send.mock.calls[0]?.[0];
    if (!(command instanceof EncryptCommand)) throw new Error("Expected encryption");
    expect(command.input.Plaintext?.byteLength).toBe(4096);
  });
  it.each([
    "",
    "plaintext",
    "kms:v2:AQIDBA==",
    "kms:v1:",
    "kms:v1:AQIDBA",
    "kms:v1:AQIDBA==\n",
    "kms:v1:AQIDBB==",
    "kms:v1:!!!!",
    "kms:v1:" + "A".repeat(8196),
  ])("rejects malformed representation before send (%#)", async (value) => {
    const { send, protector } = fixture();
    await expect(protector.unprotect(value)).rejects.toThrow("Unable to protect or restore");
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { KeyId: keyArn + "x" },
    { KeyId: keyArn },
    { KeyId: keyArn, EncryptionAlgorithm: "RSAES_OAEP_SHA_256" as const },
  ])("rejects wrong or missing response identity (%#)", async (response) => {
    const { send, protector } = fixture();
    send.mockResolvedValue({
      $metadata: {},
      CiphertextBlob: Buffer.from(cipher),
      Plaintext: plain,
      ...response,
    });
    await expect(protector.protect(token)).rejects.toThrow("Unable to protect or restore");
    await expect(protector.unprotect(stored)).rejects.toThrow("Unable to protect or restore");
  });
  it.each([undefined, new Uint8Array(), new Uint8Array(6145)])(
    "rejects invalid ciphertext result (%#)",
    async (bytes) => {
      const { send, protector } = fixture();
      send.mockResolvedValue({
        $metadata: {},
        KeyId: keyArn,
        EncryptionAlgorithm: algorithm,
        CiphertextBlob: bytes,
      });
      await expect(protector.protect(token)).rejects.toThrow("Unable to protect or restore");
    },
  );
  it.each([undefined, new Uint8Array(), new Uint8Array(4097), Uint8Array.of(0xc0, 0xaf)])(
    "rejects invalid decrypted bytes (%#)",
    async (bytes) => {
      const { send, protector } = fixture();
      send.mockResolvedValue({
        $metadata: {},
        KeyId: keyArn,
        EncryptionAlgorithm: algorithm,
        Plaintext: bytes,
      });
      await expect(protector.unprotect(stored)).rejects.toThrow("Unable to protect or restore");
    },
  );
  it("preserves leading BOM rather than silently removing data", async () => {
    const { send, protector } = fixture();
    send.mockResolvedValue({
      $metadata: {},
      KeyId: keyArn,
      EncryptionAlgorithm: algorithm,
      Plaintext: Buffer.from("\uFEFFx"),
    });
    expect(await protector.unprotect(stored)).toBe("\uFEFFx");
  });
  it("does not expose provider errors or their cause", async () => {
    const { send, protector } = fixture();
    send.mockRejectedValue(new Error(token + keyArn, { cause: stored }));
    for (const result of [protector.protect(token), protector.unprotect(stored)]) {
      await expect(result).rejects.toThrow(
        /^Unable to protect or restore the session refresh token\.$/,
      );
      await expect(result).rejects.not.toHaveProperty("cause");
    }
  });
});
