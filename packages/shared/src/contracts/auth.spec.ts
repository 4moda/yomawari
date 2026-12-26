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
  it("has loginAvailable, the session or null, and an optional event stream", () => {
    expectTypeOf<AuthMeResponse>().toEqualTypeOf<{
      readonly loginAvailable: boolean;
      readonly analyticsMeasurementId?: string;
      readonly adUnit?: string;
      readonly acceptedTermsVersion?: string | null;
      readonly eventStream?: {
        readonly url: string;
        readonly expiresAt: string;
      } | null;
      readonly session: {
        readonly characterId: number;
        readonly characterName: string;
        readonly scopes: readonly string[];
        readonly createdAt: string;
        readonly expiresAt: string;
      } | null;
    }>();
  });
});
