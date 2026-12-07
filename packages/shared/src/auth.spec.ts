import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  type AuthMeResponse,
} from "./auth";

describe("auth paths", () => {
  it("live under /api/auth", () => {
    expect([AUTH_LOGIN_PATH, AUTH_CALLBACK_PATH, AUTH_LOGOUT_PATH, AUTH_ME_PATH]).toEqual([
      "/api/auth/login",
      "/api/auth/callback",
      "/api/auth/logout",
      "/api/auth/me",
    ]);
  });
});

describe("AuthMeResponse", () => {
  it("has the character or null, and whether login is available", () => {
    expectTypeOf<AuthMeResponse>().toEqualTypeOf<{
      readonly character: { readonly id: number; readonly name: string } | null;
      readonly loginAvailable: boolean;
    }>();
  });
});
