import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AUTH_ADD_PATH,
  AUTH_ADD_QUERY,
  AUTH_CALLBACK_PATH,
  AUTH_FAILED_QUERY,
  AUTH_LINKED_CHARACTER_PATH,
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

describe("adding a character", () => {
  it("is a login with add=1, and a path per added character", () => {
    expect(AUTH_ADD_QUERY).toEqual({ name: "add", value: "1" });
    expect(AUTH_ADD_PATH).toBe("/api/auth/login?add=1");
    expect(AUTH_LINKED_CHARACTER_PATH).toBe("/api/v1/sessions/current/characters/:characterId");
  });
});

describe("AuthMeResponse", () => {
  it("has loginAvailable, the session or null, its added characters, and an optional event stream", () => {
    expectTypeOf<AuthMeResponse>().toEqualTypeOf<{
      readonly loginAvailable: boolean;
      readonly analyticsMeasurementId?: string;
      readonly adUnit?: string;
      readonly acceptedTermsVersion?: string | null;
      readonly linkedCharacters?: readonly {
        readonly characterId: number;
        readonly characterName: string;
        readonly scopes: readonly string[];
        readonly loginRequired: boolean;
      }[];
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
