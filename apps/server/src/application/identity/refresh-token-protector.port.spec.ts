import { describe, expect, expectTypeOf, it } from "vitest";
import { tokenName } from "../../di/token";
import {
  REFRESH_TOKEN_PROTECTOR_TOKEN,
  type RefreshTokenProtector,
} from "./refresh-token-protector.port";

describe("RefreshTokenProtector", () => {
  it("protects and unprotects non-null refresh token strings asynchronously", () => {
    expectTypeOf<RefreshTokenProtector["protect"]>().toEqualTypeOf<
      (plaintext: string) => Promise<string>
    >();
    expectTypeOf<RefreshTokenProtector["unprotect"]>().toEqualTypeOf<
      (stored: string) => Promise<string>
    >();
    expect(tokenName(REFRESH_TOKEN_PROTECTOR_TOKEN)).toBe("identity.RefreshTokenProtector");
  });
});
