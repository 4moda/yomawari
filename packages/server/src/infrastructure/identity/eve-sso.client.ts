import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  SsoInvalidGrantError,
  type EveSso,
  type SsoLogin,
  type SsoLoginStart,
  type SsoRefreshedToken,
} from "../../application/identity/eve-sso.port";

/** CCP's EVE SSO endpoints (ADR 0010; the revoke URL is from CCP's "revoking refresh tokens" page). */
export const EVE_SSO_URLS = {
  authorize: "https://login.eveonline.com/v2/oauth/authorize",
  token: "https://login.eveonline.com/v2/oauth/token",
  revoke: "https://login.eveonline.com/v2/oauth/revoke",
  jwks: "https://login.eveonline.com/oauth/jwks",
} as const;

const USER_AGENT = "yomawari";

/** The app registered at developers.eveonline.com, from the EVE_SSO_* environment variables. */
export interface EveSsoConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Must be the callback URL registered with CCP. */
  readonly callbackUrl: string;
  /** Asked for at login; none means login only. */
  readonly scopes: readonly string[];
}

const tokenResponseSchema = z.object({
  access_token: z.string(),
  // CCP's docs say it may give no refresh token (ADR 0010), so it is optional here.
  refresh_token: z.string().min(1).optional(),
});

/** The error body of a refused request (OAuth 2.0), e.g. `{ "error": "invalid_grant" }`. */
const errorResponseSchema = z.object({ error: z.string() });

/** How long to wait for CCP before giving up on a token or revoke request. */
const TIMEOUT_MS = 10_000;

/** CCP refused a request, or its token is not for this app. jose and zod errors pass as they are. */
export class EveSsoError extends Error {
  override readonly name = "EveSsoError";
}

/** The claims of CCP's access token that we use (checked after the signature). */
const ownerHashSchema = z.string().regex(/^\S+$/);
const claimsSchema = z.object({
  sub: z.string().regex(/^CHARACTER:EVE:[1-9][0-9]*$/),
  name: z.string().min(1),
  aud: z.array(z.string()),
  exp: z.number().positive(),
  // One scope comes as a string, several as an array, none as no claim.
  scp: z.union([z.string(), z.array(z.string())]).optional(),
});

/**
 * EVE SSO over HTTP: authorization code with the Client Secret and PKCE (S256). The access token
 * is a JWT, checked with jose against CCP's JWKS. Everything from CCP is checked with zod here.
 */
export class EveSsoClient implements EveSso {
  private readonly keys: JWTVerifyGetKey;

  /** `fetchFn` and `keys` are replaced in specs, so no request reaches CCP. */
  constructor(
    private readonly config: EveSsoConfig,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    keys?: JWTVerifyGetKey,
  ) {
    // jose fetches the key set once and again only for an unknown key id.
    this.keys =
      keys ??
      createRemoteJWKSet(new URL(EVE_SSO_URLS.jwks), { headers: { "User-Agent": USER_AGENT } });
  }

  startLogin(): SsoLoginStart {
    const state = randomBytes(16).toString("base64url");
    const codeVerifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code",
      redirect_uri: this.config.callbackUrl,
      client_id: this.config.clientId,
      state,
      code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    if (this.config.scopes.length > 0) query.set("scope", this.config.scopes.join(" "));
    return { url: `${EVE_SSO_URLS.authorize}?${query.toString()}`, state, codeVerifier };
  }

  async exchangeCode(code: string, codeVerifier: string): Promise<SsoLogin> {
    const text = await this.post(EVE_SSO_URLS.token, {
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
    });
    const tokens = tokenResponseSchema.parse(JSON.parse(text));
    const verified = await this.verifyAccessToken(tokens.access_token);
    return {
      characterId: verified.characterId,
      characterName: verified.characterName,
      ...(verified.characterOwnerHash === undefined
        ? {}
        : { characterOwnerHash: verified.characterOwnerHash }),
      scopes: verified.scopes,
      refreshToken: tokens.refresh_token ?? null,
    };
  }

  async refresh(refreshToken: string): Promise<SsoRefreshedToken> {
    const text = await this.post(EVE_SSO_URLS.token, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    const tokens = tokenResponseSchema.parse(JSON.parse(text));
    const verified = await this.verifyAccessToken(tokens.access_token);
    return {
      characterId: verified.characterId,
      ...(verified.characterOwnerHash === undefined
        ? {}
        : { characterOwnerHash: verified.characterOwnerHash }),
      accessToken: tokens.access_token,
      expiresAt: verified.expiresAt,
      scopes: verified.scopes,
      refreshToken: tokens.refresh_token ?? null,
    };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.post(EVE_SSO_URLS.revoke, { token_type_hint: "refresh_token", token: refreshToken });
  }

  private async verifyAccessToken(accessToken: string) {
    const { payload } = await jwtVerify(accessToken, this.keys, {
      // CCP's docs give these forms of the issuer.
      issuer: [
        "login.eveonline.com",
        "https://login.eveonline.com",
        "https://login.eveonline.com/",
      ],
      audience: this.config.clientId,
      algorithms: ["RS256", "ES256"],
    });
    const claims = claimsSchema.parse(payload);
    if (!claims.aud.includes("EVE Online"))
      throw new EveSsoError('The token is not for "EVE Online"');
    // Only the verified JWT can supply this claim. Existing single-character login does not require it.
    const ownerHash = ownerHashSchema.safeParse(payload["owner"]);
    return {
      characterId: toCharacterId(Number(claims.sub.slice("CHARACTER:EVE:".length))),
      characterName: claims.name,
      ...(ownerHash.success ? { characterOwnerHash: ownerHash.data } : {}),
      scopes: [...new Set(typeof claims.scp === "string" ? [claims.scp] : (claims.scp ?? []))],
      expiresAt: new Date(claims.exp * 1000),
    };
  }

  /**
   * A form POST with the client's Basic credentials; the body as text. Rejects unless 2xx, and
   * after TIMEOUT_MS.
   */
  private async post(url: string, form: Record<string, string>): Promise<string> {
    const { clientId, clientSecret } = this.config;
    const response = await this.fetchFn(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      // Only CCP's error code goes into the message (and so the log), never the request.
      const refused = errorResponseSchema.safeParse(safeJson(text));
      const code = refused.success ? ` (${refused.data.error})` : "";
      const message = `EVE SSO answered ${String(response.status)}${code} at ${url}`;
      if (refused.data?.error === "invalid_grant") throw new SsoInvalidGrantError(message);
      throw new EveSsoError(message);
    }
    return text;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
