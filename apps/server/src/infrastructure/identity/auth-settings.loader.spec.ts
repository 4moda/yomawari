import { describe, expect, it } from "vitest";
import { DEFAULT_CALLBACK_URL, loadAuthSettings } from "./auth-settings.loader";

describe("loadAuthSettings", () => {
  it("has no SSO without the client id and secret, and defaults to the Vite dev server", () => {
    expect(loadAuthSettings({})).toEqual({
      sso: null,
      webUrl: "http://localhost:5173/",
      secureCookies: false,
    });
    expect(DEFAULT_CALLBACK_URL).toBe("http://localhost:5173/api/auth/callback");
  });

  it.each([
    ["no secret", { EVE_SSO_CLIENT_ID: "id" }],
    ["an empty secret", { EVE_SSO_CLIENT_ID: "id", EVE_SSO_CLIENT_SECRET: " " }],
    ["an empty id", { EVE_SSO_CLIENT_ID: "", EVE_SSO_CLIENT_SECRET: "secret" }],
  ])("has no SSO with %s", (_, env) => {
    expect(loadAuthSettings(env).sso).toBeNull();
  });

  it("reads the client and the callback URL", () => {
    const settings = loadAuthSettings({
      EVE_SSO_CLIENT_ID: "id",
      EVE_SSO_CLIENT_SECRET: "secret",
      EVE_SSO_CALLBACK_URL: "https://yomawari.example/api/auth/callback",
    });

    expect(settings).toEqual({
      sso: {
        clientId: "id",
        clientSecret: "secret",
        callbackUrl: "https://yomawari.example/api/auth/callback",
      },
      webUrl: "https://yomawari.example/",
      secureCookies: true,
    });
  });

  it("ignores EVE_SSO_SCOPES, which an older .env may still have", () => {
    const env = {
      EVE_SSO_CLIENT_ID: "id",
      EVE_SSO_CLIENT_SECRET: "secret",
      EVE_SSO_SCOPES: "a.v1",
    };

    expect(loadAuthSettings(env).sso).not.toHaveProperty("scopes");
  });

  it.each(["not a url", "localhost:5173/api/auth/callback"])(
    "stops the server for the callback URL %s",
    (url) => {
      expect(() => loadAuthSettings({ EVE_SSO_CALLBACK_URL: url })).toThrow();
    },
  );
});
