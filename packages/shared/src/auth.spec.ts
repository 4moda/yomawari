import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_FAILED_QUERY,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  type AuthMeResponse,
} from "./auth";

describe("auth paths", () => {
  it("exports login, callback, and v1 session paths", () => {
    expect([AUTH_LOGIN_PATH, AUTH_CALLBACK_PATH, AUTH_LOGOUT_PATH, AUTH_ME_PATH]).toEqual([
      "/api/auth/login",
      "/api/auth/callback",
      "/api/v1/sessions/current",
      "/api/v1/sessions/current",
    ]);
  });
});

describe("AUTH_FAILED_QUERY", () => {
  it("is login=failed", () => {
    expect(AUTH_FAILED_QUERY).toEqual({ name: "login", value: "failed" });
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
