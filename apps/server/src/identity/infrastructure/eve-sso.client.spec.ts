import { createHash } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { EVE_SSO_URLS, EveSsoClient, type EveSsoConfig } from "./eve-sso.client";

const config: EveSsoConfig = {
  clientId: "client-1",
  clientSecret: "secret-1",
  callbackUrl: "http://localhost:5173/api/auth/callback",
  scopes: [],
};

// A test key pair stands in for CCP's: tokens are signed with the private key, and the client
// checks them against a local key set with the public key. Nothing reaches CCP.
let sign: (claims: JWTPayload, options?: { expiresIn?: string; alg?: string }) => Promise<string>;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const rsa = await generateKeyPair("RS256");
  const ec = await generateKeyPair("ES256");
  keys = createLocalJWKSet({
    keys: [
      { ...(await exportJWK(rsa.publicKey)), kid: "rs", alg: "RS256" },
      { ...(await exportJWK(ec.publicKey)), kid: "es", alg: "ES256" },
    ],
  });
  sign = (claims, { expiresIn = "20m", alg = "RS256" } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg, kid: alg === "RS256" ? "rs" : "es" })
      .setExpirationTime(expiresIn)
      .sign(alg === "RS256" ? rsa.privateKey : ec.privateKey);
});

/** Claims as CCP gives them (the shape of its docs; the values are made up). */
const claims: JWTPayload = {
  iss: "https://login.eveonline.com",
  aud: ["client-1", "EVE Online"],
  sub: "CHARACTER:EVE:90000001",
  name: "Test Pilot",
  scp: ["esi-location.read_location.v1", "esi-skills.read_skills.v1"],
};

/** A fetch that answers the token request with this access token, and records the requests. */
function tokenFetch(accessToken: string, status = 200) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify({ access_token: accessToken, refresh_token: "refresh-1" }), {
        status,
      }),
    ),
  );
}

describe("EveSsoClient.startLogin", () => {
  it("sends the browser to CCP with the state and the S256 challenge of the verifier", () => {
    const start = new EveSsoClient(config).startLogin();
    const url = new URL(start.url);

    expect(`${url.origin}${url.pathname}`).toBe(EVE_SSO_URLS.authorize);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      redirect_uri: config.callbackUrl,
      client_id: "client-1",
      state: start.state,
      code_challenge: createHash("sha256").update(start.codeVerifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    expect(start.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new EveSsoClient(config).startLogin().state).not.toBe(start.state);
  });

  it("asks for the configured scopes, separated by spaces", () => {
    const client = new EveSsoClient({ ...config, scopes: ["a.v1", "b.v1"] });

    expect(new URL(client.startLogin().url).searchParams.get("scope")).toBe("a.v1 b.v1");
  });
});

describe("EveSsoClient.exchangeCode", () => {
  it("posts the code and verifier with Basic credentials and reads the character", async () => {
    const fetchFn = tokenFetch(await sign(claims));

    const login = await new EveSsoClient(config, fetchFn, keys).exchangeCode("code-1", "ver-1");

    expect(login).toEqual({
      characterId: 90000001,
      characterName: "Test Pilot",
      scopes: ["esi-location.read_location.v1", "esi-skills.read_skills.v1"],
      refreshToken: "refresh-1",
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(EVE_SSO_URLS.token);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Basic ${Buffer.from("client-1:secret-1").toString("base64")}`,
    );
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "ver-1",
    });
  });

  it.each<[string, JWTPayload, string[]]>([
    ["one scope as a string", { scp: "a.v1" }, ["a.v1"]],
    ["no scope claim", { scp: undefined }, []],
    ["the issuer without https", { iss: "login.eveonline.com" }, ["a.v1"]],
  ])("accepts %s", async (_, change, scopes) => {
    const token = await sign({ ...claims, scp: "a.v1", ...change });
    const login = await new EveSsoClient(config, tokenFetch(token), keys).exchangeCode("c", "v");

    expect(login.scopes).toEqual(scopes);
  });

  it("accepts an ES256 token", async () => {
    const token = await sign(claims, { alg: "ES256" });
    const login = await new EveSsoClient(config, tokenFetch(token), keys).exchangeCode("c", "v");

    expect(login.characterName).toBe("Test Pilot");
  });

  it.each<[string, JWTPayload]>([
    ["another issuer", { iss: "https://evil.test" }],
    ["another client", { aud: ["client-2", "EVE Online"] }],
    ["no EVE Online audience", { aud: ["client-1"] }],
    ["a subject that is not a character", { sub: "CORPORATION:EVE:98000001" }],
    ["no name", { name: undefined }],
  ])("rejects a token with %s", async (_, change) => {
    const token = await sign({ ...claims, ...change });

    await expect(
      new EveSsoClient(config, tokenFetch(token), keys).exchangeCode("c", "v"),
    ).rejects.toThrow();
  });

  it("rejects an expired token, one signed by another key, and a refused code", async () => {
    const expired = await sign(claims, { expiresIn: "-1m" });
    const other = await generateKeyPair("RS256");
    const forged = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "rs" })
      .setExpirationTime("20m")
      .sign(other.privateKey);
    const client = (token: string, status = 200) =>
      new EveSsoClient(config, tokenFetch(token, status), keys);

    await expect(client(expired).exchangeCode("c", "v")).rejects.toThrow();
    await expect(client(forged).exchangeCode("c", "v")).rejects.toThrow();
    await expect(client(await sign(claims), 400).exchangeCode("c", "v")).rejects.toThrow(
      `EVE SSO answered 400 at ${EVE_SSO_URLS.token}`,
    );
  });
});

describe("EveSsoClient.revoke", () => {
  it("posts the refresh token to the revoke endpoint", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 200 })));

    await new EveSsoClient(config, fetchFn, keys).revoke("refresh-1");

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(EVE_SSO_URLS.revoke);
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      token_type_hint: "refresh_token",
      token: "refresh-1",
    });
  });

  it("rejects when CCP answers with an error", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 500 })));

    await expect(new EveSsoClient(config, fetchFn, keys).revoke("r")).rejects.toThrow("500");
  });
});
