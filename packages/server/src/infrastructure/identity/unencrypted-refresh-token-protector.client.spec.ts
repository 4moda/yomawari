import { describe, expect, it } from "vitest";
import { UnencryptedLocalRefreshTokenProtector } from "./unencrypted-refresh-token-protector.client";

describe("UnencryptedLocalRefreshTokenProtector", () => {
  it("passes non-empty tokens through unchanged for local compatibility", async () => {
    const protector = new UnencryptedLocalRefreshTokenProtector();

    expect(await protector.protect("refresh-token-value")).toBe("refresh-token-value");
    expect(await protector.unprotect("refresh-token-value")).toBe("refresh-token-value");
  });

  it("rejects empty strings without surfacing secrets", async () => {
    const protector = new UnencryptedLocalRefreshTokenProtector();

    await expect(protector.protect("")).rejects.toThrow("Refresh token must not be empty");
    await expect(protector.unprotect("")).rejects.toThrow("Stored refresh token must not be empty");
  });
});
