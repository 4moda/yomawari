import { describe, expect, expectTypeOf, it } from "vitest";
import {
  SsoInvalidGrantError,
  type EveSso,
  type SsoLogin,
  type SsoLoginStart,
  type SsoRefreshedToken,
} from "./eve-sso.port";

describe("EveSso", () => {
  it("has its own error for a grant CCP no longer accepts", () => {
    expect(new SsoInvalidGrantError("refused").name).toBe("SsoInvalidGrantError");
  });

  it("starts a login synchronously and talks to CCP asynchronously", () => {
    expectTypeOf<EveSso["startLogin"]>().toEqualTypeOf<() => SsoLoginStart>();
    expectTypeOf<EveSso["exchangeCode"]>().toEqualTypeOf<
      (code: string, codeVerifier: string) => Promise<SsoLogin>
    >();
    expectTypeOf<EveSso["refresh"]>().toEqualTypeOf<
      (refreshToken: string) => Promise<SsoRefreshedToken>
    >();
    expectTypeOf<EveSso["revoke"]>().toEqualTypeOf<(refreshToken: string) => Promise<void>>();
  });
});
