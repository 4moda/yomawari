import {
  EncryptCommand,
  DecryptCommand,
  type EncryptCommandOutput,
  type DecryptCommandOutput,
} from "@aws-sdk/client-kms";
import type { RefreshTokenProtector } from "../../application/identity/refresh-token-protector.port";

export interface RefreshTokenKmsClient {
  send(command: EncryptCommand): Promise<EncryptCommandOutput>;
  send(command: DecryptCommand): Promise<DecryptCommandOutput>;
}

export interface KmsRefreshTokenProtectorConfig {
  readonly phase: string;
  readonly keyArn: string;
  readonly client: RefreshTokenKmsClient;
}

const KEY_ARN =
  /^arn:[a-z0-9-]+:kms:[a-z0-9-]+:[0-9]{12}:key\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX = "kms:v1:";
const MAX_PLAINTEXT_BYTES = 4096;
const MAX_CIPHERTEXT_BYTES = 6144;
const MAX_ENCODED_LENGTH = Math.ceil(MAX_CIPHERTEXT_BYTES / 3) * 4;
const FAILED = "Unable to protect or restore the session refresh token.";

/** Cloud-only adapter; callers supply the Phase's resolved key ARN, never its mutable alias. */
export function createKmsRefreshTokenProtector(
  config: KmsRefreshTokenProtectorConfig,
): RefreshTokenProtector {
  if (
    (config.phase !== "dev" && config.phase !== "prd") ||
    typeof config.keyArn !== "string" ||
    config.keyArn.trim() !== config.keyArn ||
    !KEY_ARN.test(config.keyArn)
  ) {
    throw new Error("KMS refresh token protection requires a Phase and complete key ARN.");
  }
  const keyArn = config.keyArn;
  const client = config.client;
  const context = { Service: "yomawari", Purpose: "session-refresh-token", Phase: config.phase };
  return {
    async protect(plaintext) {
      try {
        if (
          typeof plaintext !== "string" ||
          Buffer.byteLength(plaintext, "utf8") > MAX_PLAINTEXT_BYTES
        )
          throw new Error(FAILED);
        const bytes = Buffer.from(plaintext, "utf8");
        if (bytes.toString("utf8") !== plaintext) throw new Error(FAILED);
        requireBytes(bytes, MAX_PLAINTEXT_BYTES);
        const result = await client.send(
          new EncryptCommand({
            KeyId: keyArn,
            EncryptionAlgorithm: "SYMMETRIC_DEFAULT",
            EncryptionContext: { ...context },
            Plaintext: bytes,
          }),
        );
        if (result.KeyId !== keyArn || result.EncryptionAlgorithm !== "SYMMETRIC_DEFAULT")
          throw new Error(FAILED);
        requireBytes(result.CiphertextBlob, MAX_CIPHERTEXT_BYTES);
        return PREFIX + Buffer.from(result.CiphertextBlob).toString("base64");
      } catch {
        // Provider errors can contain input, account details, or key identifiers. Never attach cause.
        throw new Error(FAILED);
      }
    },
    async unprotect(stored) {
      try {
        if (
          typeof stored !== "string" ||
          !stored.startsWith(PREFIX) ||
          stored.length > PREFIX.length + MAX_ENCODED_LENGTH
        )
          throw new Error(FAILED);
        const encoded = stored.slice(PREFIX.length);
        const bytes = Buffer.from(encoded, "base64");
        requireBytes(bytes, MAX_CIPHERTEXT_BYTES);
        if (bytes.toString("base64") !== encoded) throw new Error(FAILED);
        const result = await client.send(
          new DecryptCommand({
            KeyId: keyArn,
            EncryptionAlgorithm: "SYMMETRIC_DEFAULT",
            EncryptionContext: { ...context },
            CiphertextBlob: bytes,
          }),
        );
        if (result.KeyId !== keyArn || result.EncryptionAlgorithm !== "SYMMETRIC_DEFAULT")
          throw new Error(FAILED);
        requireBytes(result.Plaintext, MAX_PLAINTEXT_BYTES);
        // Fatal decoding rejects corrupt UTF-8; ignoreBOM preserves an actual leading U+FEFF.
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(result.Plaintext);
      } catch {
        throw new Error(FAILED);
      }
    },
  };
}

function requireBytes(value: unknown, max: number): asserts value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength > max)
    throw new Error(FAILED);
}
