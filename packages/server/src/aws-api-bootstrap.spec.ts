import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
} from "@yomawari/shared/auth";
import { RUN_KILLMAIL_FEED_TOKEN } from "./application/activity/run-killmail-feed.usecase";
import { bootstrapApiLambda, type ApiLambdaDependencies } from "./aws-api-bootstrap";
import { registerMemoryStorage } from "./composition/memory.registry";
import type { AwsHttpApiEvent } from "./handler/aws-http-api.handler";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import {
  createAwsEveClientSecretReader,
  type AwsSecretsManagerClient,
} from "./infrastructure/identity/aws-eve-client-secret.client";
import { EveSsoClient } from "./infrastructure/identity/eve-sso.client";

const fakeSecretArn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:fake/api-AbCdEf";
const webOrigin = "https://app.example.test";
const validEnv = {
  YOMAWARI_PHASE: "prd",
  YOMAWARI_WEB_ORIGIN: webOrigin,
  EVE_SSO_CLIENT_ID: "test-client",
  EVE_SSO_CLIENT_SECRET_ARN: fakeSecretArn,
} as const;

const starMap = loadStarMap({
  formatVersion: 2,
  sde: { buildNumber: 1, releaseDate: "2026-12-01T00:00:00Z" },
  universeMapBox: { width: 1, height: 1 },
  regions: [],
  constellations: [],
  systems: [],
  stargates: [],
});

function testDependencies() {
  return {
    starMap,
    readEveClientSecret: vi.fn<ApiLambdaDependencies["readEveClientSecret"]>(() =>
      Promise.resolve("synthetic-client-secret"),
    ),
    registerStorage: vi.fn<ApiLambdaDependencies["registerStorage"]>((_phase, container) => {
      registerMemoryStorage(container);
    }),
  } satisfies ApiLambdaDependencies;
}

function event(
  rawPath: string,
  options: {
    readonly method?: string;
    readonly rawQueryString?: string;
    readonly cookies?: readonly string[];
    readonly origin?: string;
  } = {},
): AwsHttpApiEvent {
  const method = options.method ?? "GET";
  const routeKey = "ANY /api/{proxy+}";
  return {
    version: "2.0",
    routeKey,
    rawPath,
    rawQueryString: options.rawQueryString ?? "",
    ...(options.cookies === undefined ? {} : { cookies: options.cookies }),
    headers: options.origin === undefined ? {} : { origin: options.origin },
    isBase64Encoded: false,
    requestContext: {
      accountId: "123456789012",
      apiId: "fakeapi",
      domainName: "gateway.example.test",
      domainPrefix: "gateway",
      http: {
        method,
        path: rawPath,
        protocol: "HTTP/1.1",
        sourceIp: "192.0.2.1",
        userAgent: "vitest",
      },
      requestId: "test-id",
      routeKey,
      stage: "$default",
      time: "01/Dec/2026:00:00:00 +0000",
      timeEpoch: 1796083200000,
    },
  };
}

function cookiePair(cookies: readonly string[] | undefined, name: string): string {
  const cookie = cookies?.find((line) => line.startsWith(name + "="))?.split(";", 1)[0];
  if (cookie === undefined) throw new Error("Expected cookie was not sent.");
  return cookie;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bootstrapApiLambda", () => {
  it("uses phase settings for lookup and storage and serves the Gateway login, session, and logout", async () => {
    const deps = testDependencies();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const exchange = vi.spyOn(EveSsoClient.prototype, "exchangeCode").mockResolvedValue({
      characterId: toCharacterId(90000001),
      characterName: "Test Pilot",
      scopes: [],
      refreshToken: null,
    });
    const handler = await bootstrapApiLambda(validEnv, deps);

    expect(deps.readEveClientSecret).toHaveBeenCalledExactlyOnceWith("prd", fakeSecretArn);
    expect(deps.registerStorage).toHaveBeenCalledTimes(1);
    const [phase, container] = deps.registerStorage.mock.calls[0] ?? [];
    expect(phase).toBe("prd");
    if (container === undefined) throw new Error("Expected initialized storage.");
    expect(() => container.resolve(RUN_KILLMAIL_FEED_TOKEN)).toThrow("No provider registered");

    const login = await handler(event(AUTH_LOGIN_PATH));
    expect(login.statusCode).toBe(302);
    const redirect = new URL(login.headers["location"] ?? "");
    expect(redirect.origin).toBe("https://login.eveonline.com");
    expect(redirect.searchParams.get("client_id")).toBe(validEnv.EVE_SSO_CLIENT_ID);
    expect(redirect.searchParams.get("redirect_uri")).toBe(webOrigin + AUTH_CALLBACK_PATH);
    expect(login.cookies?.[0]).toContain("; Secure");
    expect(login.headers).not.toHaveProperty("set-cookie");
    const loginCookie = cookiePair(login.cookies, "__Host-yomawari_login");

    const callback = await handler(
      event(AUTH_CALLBACK_PATH, {
        rawQueryString: new URLSearchParams({
          code: "test-code",
          state: redirect.searchParams.get("state") ?? "",
        }).toString(),
        cookies: [loginCookie],
      }),
    );
    expect(callback.statusCode).toBe(302);
    expect(callback.headers["location"]).toBe(webOrigin + "/");
    expect(callback.cookies?.find((line) => line.startsWith("__Host-yomawari_session="))).toContain(
      "; Secure",
    );
    expect(exchange).toHaveBeenCalledWith("test-code", expect.any(String));
    const cookies = [cookiePair(callback.cookies, "__Host-yomawari_session")];

    const session = await handler(event(AUTH_ME_PATH, { cookies }));
    expect(session.statusCode).toBe(200);
    expect(JSON.parse(session.body)).toMatchObject({
      loginAvailable: true,
      session: { characterId: 90000001 },
    });
    expect(JSON.parse(session.body)).not.toHaveProperty("eventStream");
    // The cloud file route belongs to CloudFront/S3, not this Lambda.
    const files = await handler(event("/killmails/v1/latest.json", { cookies }));
    expect(files.statusCode).toBe(404);
    const foreign = await handler(
      event(AUTH_LOGOUT_PATH, {
        method: "DELETE",
        origin: "https://other.example.test",
        cookies,
      }),
    );
    expect(foreign.statusCode).toBe(403);
    const logout = await handler(
      event(AUTH_LOGOUT_PATH, { method: "DELETE", origin: webOrigin, cookies }),
    );
    expect(logout.statusCode).toBe(204);
    expect(logout.cookies).toEqual([expect.stringContaining("__Host-yomawari_session=;")]);
    const afterLogout = await handler(event(AUTH_ME_PATH, { cookies }));
    expect(JSON.parse(afterLogout.body)).toMatchObject({ session: null });
    expect(deps.readEveClientSecret).toHaveBeenCalledTimes(1);
  });

  it("composes the Secrets Manager reader at startup without a live SDK client", async () => {
    const deps = testDependencies();
    const send = vi.fn<AwsSecretsManagerClient["send"]>().mockResolvedValue({
      $metadata: {},
      ARN: fakeSecretArn,
      SecretString: "synthetic-client-secret",
    });
    const handler = await bootstrapApiLambda(validEnv, {
      ...deps,
      readEveClientSecret: createAwsEveClientSecretReader({
        phase: "prd",
        secretArn: fakeSecretArn,
        client: { send },
      }),
    });

    expect((await handler(event(AUTH_LOGIN_PATH))).statusCode).toBe(302);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      SecretId: fakeSecretArn,
      VersionStage: "AWSCURRENT",
    });
  });

  it.each([
    ["YOMAWARI_PHASE", undefined],
    ["YOMAWARI_PHASE", "prod"],
    ["YOMAWARI_WEB_ORIGIN", undefined],
    ["YOMAWARI_WEB_ORIGIN", "http://app.example.test"],
    ["YOMAWARI_WEB_ORIGIN", "https://app.example.test/?"],
    ["YOMAWARI_WEB_ORIGIN", "https://sensitive-looking@invalid.test"],
    ["YOMAWARI_WEB_ORIGIN", "https://["],
    ["EVE_SSO_CLIENT_ID", undefined],
    ["EVE_SSO_CLIENT_ID", "   "],
    ["EVE_SSO_CLIENT_SECRET_ARN", undefined],
    ["EVE_SSO_CLIENT_SECRET_ARN", "sensitive-looking"],
  ])("rejects missing or invalid %s before contacting any adapter", async (key, value) => {
    const deps = testDependencies();
    await expect(bootstrapApiLambda({ ...validEnv, [key]: value }, deps)).rejects.toThrow(key);
    expect(deps.readEveClientSecret).not.toHaveBeenCalled();
    expect(deps.registerStorage).not.toHaveBeenCalled();
  });

  it("does not fall back to a raw secret supplied in the environment", async () => {
    const deps = testDependencies();
    await expect(
      bootstrapApiLambda(
        {
          ...validEnv,
          EVE_SSO_CLIENT_SECRET_ARN: undefined,
          EVE_SSO_CLIENT_SECRET: "synthetic-secret",
        },
        deps,
      ),
    ).rejects.toThrow("EVE_SSO_CLIENT_SECRET_ARN");
    expect(deps.readEveClientSecret).not.toHaveBeenCalled();
  });

  it("does not pass through exceptions from the secret or storage adapters", async () => {
    const deps = testDependencies();
    const sensitive = new Error("synthetic-sensitive-input");
    deps.readEveClientSecret.mockRejectedValueOnce(sensitive);
    const rejectedSecret = bootstrapApiLambda(validEnv, deps);
    await expect(rejectedSecret).rejects.toThrow(
      /^Unable to load the API Lambda EVE client secret\.$/,
    );
    await expect(rejectedSecret).rejects.not.toHaveProperty("cause");
    expect(deps.registerStorage).not.toHaveBeenCalled();

    deps.readEveClientSecret.mockResolvedValueOnce(" ");
    await expect(bootstrapApiLambda(validEnv, deps)).rejects.toThrow("client secret is empty");
    expect(deps.registerStorage).not.toHaveBeenCalled();

    deps.registerStorage.mockImplementationOnce(() => {
      throw sensitive;
    });
    const rejectedStorage = bootstrapApiLambda(validEnv, deps);
    await expect(rejectedStorage).rejects.toThrow(
      /^Unable to initialize the API Lambda application\.$/,
    );
    await expect(rejectedStorage).rejects.not.toHaveProperty("cause");
  });
});
