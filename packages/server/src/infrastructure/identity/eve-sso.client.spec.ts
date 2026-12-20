import { createHash } from "node:crypto";
import {
  createLocalJWKSet,
  errors,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
} from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { SsoInvalidGrantError } from "../../application/identity/eve-sso.port";
import { EVE_SSO_URLS, EveSsoClient, EveSsoError, type EveSsoConfig } from "./eve-sso.client";

const config: EveSsoConfig = {
  clientId: "client-1",
  clientSecret: "secret-1",
  callbackUrl: "http://localhost:5173/api/auth/callback",
  scopes: [],
};

// A test key pair stands in for CCP's: tokens are signed with the private key, and the client
// checks them against a local key set with the public key. Nothing reaches CCP.
let sign: (
  claims: JWTPayload,
  options?: { expiresIn?: string | number | null; alg?: string },
) => Promise<string>;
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
  sign = (claims, { expiresIn = "20m", alg = "RS256" } = {}) => {
    const jwt = new SignJWT(claims).setProtectedHeader({ alg, kid: alg === "RS256" ? "rs" : "es" });
    if (expiresIn !== null) jwt.setExpirationTime(expiresIn);
    return jwt.sign(alg === "RS256" ? rsa.privateKey : ec.privateKey);
  };
});

/** Claims as CCP gives them (the shape of its docs; the values are made up). */
const claims: JWTPayload = {
  iss: "https://login.eveonline.com",
  aud: ["client-1", "EVE Online"],
  sub: "CHARACTER:EVE:90000001",
  name: "Test Pilot",
  scp: ["esi-location.read_location.v1", "esi-skills.read_skills.v1"],
};

/** A fetch that answers with this JSON body and status, and records the requests. */
function answer(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(body === null ? null : JSON.stringify(body), { status })),
  );
}

function tokenFetch(accessToken: string, status = 200) {
  return answer({ access_token: accessToken, refresh_token: "refresh-1" }, status);
}

function exchange(fetchFn: typeof fetch) {
  return new EveSsoClient(config, fetchFn, keys).exchangeCode("code-1", "ver-1");
}

function refresh(fetchFn: typeof fetch, token = "refresh-1") {
  return new EveSsoClient(config, fetchFn, keys).refresh(token);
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
  it("takes character ownership only from the verified signed token", async () => {
    const owner = "synthetic-character-owner";
    const signed = await sign({ ...claims, owner });
    expect(await exchange(tokenFetch(signed))).toMatchObject({ characterOwnerHash: owner });
    expect(await refresh(tokenFetch(signed))).toMatchObject({ characterOwnerHash: owner });

    for (const malformed of [undefined, "", "has whitespace", 42]) {
      const accessToken = await sign({ ...claims, owner: malformed });
      const fetchFn = answer({ access_token: accessToken, owner, refresh_token: "refresh-1" });
      expect(await exchange(fetchFn)).not.toHaveProperty("characterOwnerHash");
      expect(await refresh(fetchFn)).not.toHaveProperty("characterOwnerHash");
    }
  });

  it("posts the code and verifier with Basic credentials and reads the character", async () => {
    const fetchFn = tokenFetch(await sign(claims));

    expect(await exchange(fetchFn)).toEqual({
      characterId: 90000001,
      characterName: "Test Pilot",
      scopes: ["esi-location.read_location.v1", "esi-skills.read_skills.v1"],
      refreshToken: "refresh-1",
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(EVE_SSO_URLS.token);
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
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

  it("gives no refresh token when CCP sends none (login without scopes)", async () => {
    const token = await sign({ ...claims, scp: undefined });

    expect(await exchange(answer({ access_token: token }))).toMatchObject({
      scopes: [],
      refreshToken: null,
    });
  });

  it.each<[string, JWTPayload, string[]]>([
    ["one scope as a string", { scp: "a.v1" }, ["a.v1"]],
    ["a repeated scope", { scp: ["a.v1", "a.v1"] }, ["a.v1"]],
    ["the issuer without https", { iss: "login.eveonline.com" }, ["a.v1"]],
    ["the issuer with a slash", { iss: "https://login.eveonline.com/" }, ["a.v1"]],
  ])("accepts %s", async (_, change, scopes) => {
    const login = await exchange(tokenFetch(await sign({ ...claims, scp: "a.v1", ...change })));

    expect(login.scopes).toEqual(scopes);
  });

  it("accepts an ES256 token", async () => {
    const login = await exchange(tokenFetch(await sign(claims, { alg: "ES256" })));

    expect(login.characterName).toBe("Test Pilot");
  });

  it.each<[string, JWTPayload, new (...args: never[]) => Error]>([
    ["another issuer", { iss: "https://evil.test" }, errors.JWTClaimValidationFailed],
    ["another client", { aud: ["client-2", "EVE Online"] }, errors.JWTClaimValidationFailed],
    ["no EVE Online audience", { aud: ["client-1"] }, EveSsoError],
    ["a subject that is not a character", { sub: "CORPORATION:EVE:98000001" }, ZodError],
    ["no name", { name: undefined }, ZodError],
  ])("rejects a token with %s", async (_, change, error) => {
    await expect(exchange(tokenFetch(await sign({ ...claims, ...change })))).rejects.toThrow(error);
  });

  it("rejects an expired token and one signed by another key", async () => {
    const other = await generateKeyPair("RS256");
    const forged = await new SignJWT({ ...claims, owner: "synthetic-unverified-owner" })
      .setProtectedHeader({ alg: "RS256", kid: "rs" })
      .setExpirationTime("20m")
      .sign(other.privateKey);

    await expect(exchange(tokenFetch(await sign(claims, { expiresIn: "-1m" })))).rejects.toThrow(
      errors.JWTExpired,
    );
    await expect(exchange(tokenFetch(forged))).rejects.toThrow(
      errors.JWSSignatureVerificationFailed,
    );
  });

  it("rejects a refused code with CCP's error code, and a failed request", async () => {
    await expect(exchange(answer({ error: "invalid_grant" }, 400))).rejects.toThrow(
      new SsoInvalidGrantError(`EVE SSO answered 400 (invalid_grant) at ${EVE_SSO_URLS.token}`),
    );
    await expect(exchange(answer(null, 502))).rejects.toThrow(
      new EveSsoError(`EVE SSO answered 502 at ${EVE_SSO_URLS.token}`),
    );
    const down = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("fetch failed")));
    await expect(exchange(down)).rejects.toThrow(TypeError);
  });
});

describe("EveSsoClient.revoke", () => {
  it("posts the refresh token to the revoke endpoint", async () => {
    const fetchFn = answer(null);

    await new EveSsoClient(config, fetchFn, keys).revoke("refresh-1");

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(EVE_SSO_URLS.revoke);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      token_type_hint: "refresh_token",
      token: "refresh-1",
    });
  });

  it("rejects when CCP answers with an error", async () => {
    await expect(new EveSsoClient(config, answer(null, 500), keys).revoke("r")).rejects.toThrow(
      EveSsoError,
    );
  });
});

describe("EveSsoClient.refresh", () => {
  it("posts the refresh token with Basic credentials and returns the checked access token", async () => {
    const expSeconds = Math.floor(Date.now() / 1000) + 1200;
    const accessToken = await sign(claims, { expiresIn: expSeconds });
    const fetchFn = answer({ access_token: accessToken, refresh_token: "refresh-2" });

    expect(await refresh(fetchFn, "refresh-1")).toEqual({
      characterId: 90000001,
      accessToken,
      expiresAt: new Date(expSeconds * 1000),
      scopes: ["esi-location.read_location.v1", "esi-skills.read_skills.v1"],
      refreshToken: "refresh-2",
    });

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(EVE_SSO_URLS.token);
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Basic ${Buffer.from("client-1:secret-1").toString("base64")}`,
    );
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
    });
  });

  it("returns null refreshToken when CCP does not rotate it, and deduplicates scopes", async () => {
    const accessToken = await sign({ ...claims, scp: ["a.v1", "a.v1"] }, { alg: "ES256" });

    expect(await refresh(answer({ access_token: accessToken }))).toMatchObject({
      accessToken,
      scopes: ["a.v1"],
      refreshToken: null,
    });
  });

  it("rejects an expired token, a token without exp, and a wrong audience", async () => {
    await expect(refresh(tokenFetch(await sign(claims, { expiresIn: "-1m" })))).rejects.toThrow(
      errors.JWTExpired,
    );
    await expect(refresh(tokenFetch(await sign(claims, { expiresIn: null })))).rejects.toThrow(
      ZodError,
    );
    await expect(refresh(tokenFetch(await sign({ ...claims, aud: ["client-1"] })))).rejects.toThrow(
      EveSsoError,
    );
  });

  it("rejects when CCP refuses the refresh token or fails", async () => {
    await expect(refresh(answer({ error: "invalid_grant" }, 400))).rejects.toThrow(
      SsoInvalidGrantError,
    );
    await expect(refresh(answer(null, 503))).rejects.toThrow(EveSsoError);
    await expect(refresh(answer({ error: "invalid_grant" }, 400))).rejects.toThrow(
      new SsoInvalidGrantError(`EVE SSO answered 400 (invalid_grant) at ${EVE_SSO_URLS.token}`),
    );
    await expect(refresh(answer(null, 503))).rejects.toThrow(
      new EveSsoError(`EVE SSO answered 503 at ${EVE_SSO_URLS.token}`),
    );
  });
});
