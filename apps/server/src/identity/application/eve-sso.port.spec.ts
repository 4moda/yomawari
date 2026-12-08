import { describe, expectTypeOf, it } from "vitest";
import type { EveSso, SsoLogin, SsoLoginStart, SsoRefreshedToken } from "./eve-sso.port";

describe("EveSso", () => {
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
