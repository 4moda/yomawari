import { savedDataPath, TERMS_VERSION, termsAcceptancePath } from "@yomawari/shared/terms";
import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
  type AttributeValue,
  type DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { DecryptCommand, EncryptCommand, type KMSClient } from "@aws-sdk/client-kms";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  type AuthMeResponse,
} from "@yomawari/shared/auth";
import { ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN } from "./application/cartography/ansiblex-source.port";
import { SOVEREIGNTY_SOURCE_TOKEN } from "./application/diplomacy/sovereignty-source.port";
import { RUN_KILLMAIL_FEED_TOKEN } from "./application/activity/run-killmail-feed.usecase";
import {
  createAwsStorageRegistration,
  type AwsStorageConfig,
} from "./composition/aws-storage.registry";
import { bootstrapApiLambda, type ApiLambdaDependencies } from "./aws-api-bootstrap";
import { registerMemoryStorage } from "./composition/memory.registry";
import type { AwsHttpApiEvent } from "./handler/aws-http-api.handler";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import {
  createAwsEveClientSecretReader,
  type AwsSsmClient,
} from "./infrastructure/identity/aws-eve-client-secret.client";
import type { SocketIndexDynamo } from "./infrastructure/identity/aws-socket-closer.client";
import { EveSsoClient } from "./infrastructure/identity/eve-sso.client";

const fakeParameterName = "/eve/yomawari/prd/eve-sso-client-secret";
const webOrigin = "https://app.example.test";
const validEnv = {
  YOMAWARI_PHASE: "prd",
  YOMAWARI_WEB_ORIGIN: webOrigin,
  EVE_SSO_CLIENT_ID: "test-client",
  EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: fakeParameterName,
} as const;

const starMap = loadStarMap({
  formatVersion: 2,
  sde: { buildNumber: 1, releaseDate: "2026-12-01T00:00:00Z" },
  universeMapBox: { width: 1, height: 1 },
  regions: [],
  constellations: [],
  systems: [30000142, 30000144].map((id) => ({
    id,
    name: String(id),
    securityStatus: 0.9,
    securityBand: "high" as const,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: null,
    universeMap: null,
  })),
  stargates: [],
});

function testDependencies() {
  return {
    jumpGraphs: { load: vi.fn(() => Promise.resolve(starMap.graph)) },
    socketIndex: { send: vi.fn<SocketIndexDynamo["send"]>() },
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
    readonly body?: string;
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
    headers: {
      ...(options.origin === undefined ? {} : { origin: options.origin }),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: options.body }),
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

function fakeStorage() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  // A command recorder with storage for this flow, not a DynamoDB expression evaluator.
  const dynamo = vi.fn(
    async (command: GetItemCommand | PutItemCommand | UpdateItemCommand | DeleteItemCommand) => {
      await Promise.resolve();
      const key = command instanceof PutItemCommand ? command.input.Item : command.input.Key;
      const id = JSON.stringify([command.input.TableName, key?.pk?.S, key?.sk?.S]);
      const old = rows.get(id);
      if (command instanceof GetItemCommand) return { $metadata: {}, Item: old };
      if (command instanceof DeleteItemCommand) {
        rows.delete(id);
        return {
          $metadata: {},
          Attributes: command.input.ReturnValues === "ALL_OLD" ? old : undefined,
        };
      }
      if (command instanceof PutItemCommand) {
        if (!key) throw new Error("Expected a stored item");
        rows.set(id, key);
      } else {
        const values = command.input.ExpressionAttributeValues;
        // Moving the TTL of saved data, which the condition limits to existing items.
        if (values?.[":now"]) {
          if (old && values[":ttl"]) rows.set(id, { ...old, ttl: values[":ttl"] });
          return { $metadata: {} };
        }
        if (values?.[":ids"] && values[":ttl"]) {
          rows.set(id, { ...key, ids: values[":ids"], ttl: values[":ttl"] });
          return { $metadata: {} };
        }
        if (!values?.[":shape"] || !values[":body"] || !values[":ttl"])
          throw new Error("Expected a session update");
        rows.set(id, {
          ...key,
          shape: values[":shape"],
          body: values[":body"],
          ttl: values[":ttl"],
          version: { N: String(Number(old?.version?.N ?? 0) + 1) },
        });
      }
      return { $metadata: {} };
    },
  );
  const token = "synthetic-refresh-token";
  const ciphertext = Uint8Array.of(24, 48);
  const kms = vi.fn(async (command: EncryptCommand | DecryptCommand) => {
    await Promise.resolve();
    const result = {
      $metadata: {},
      KeyId: command.input.KeyId,
      EncryptionAlgorithm: "SYMMETRIC_DEFAULT" as const,
    };
    if (command instanceof EncryptCommand) {
      expect(Buffer.from(command.input.Plaintext ?? []).toString("utf8")).toBe(token);
      return { ...result, CiphertextBlob: ciphertext };
    }
    expect([...(command.input.CiphertextBlob ?? [])]).toEqual([...ciphertext]);
    return { ...result, Plaintext: Buffer.from(token, "utf8") };
  });
  function config(phase: AwsStorageConfig["phase"]): AwsStorageConfig {
    return {
      phase,
      tableName: `eve-yomawari-${phase}-table`,
      sessionKeyArn: `arn:aws:kms:ap-northeast-1:123456789012:key/11111111-1111-1111-1111-11111111111${phase === "dev" ? "1" : "2"}`,
      dynamo: { send: dynamo },
      kms: { send: kms },
    };
  }
  return { rows, dynamo, kms, config, token };
}

async function loginCookieFor(
  handler: Awaited<ReturnType<typeof bootstrapApiLambda>>,
  origin = webOrigin,
) {
  const login = await handler(event(AUTH_LOGIN_PATH));
  expect(login.statusCode).toBe(302);
  const redirect = new URL(login.headers["location"] ?? "");
  const callback = await handler(
    event(AUTH_CALLBACK_PATH, {
      rawQueryString: new URLSearchParams({
        code: "synthetic-code",
        state: redirect.searchParams.get("state") ?? "",
      }).toString(),
      cookies: [cookiePair(login.cookies, "__Host-yomawari_login")],
    }),
  );
  expect(callback.statusCode).toBe(302);
  expect(callback.headers["location"]).toBe(origin + "/map");
  return cookiePair(callback.cookies, "__Host-yomawari_session");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bootstrapApiLambda", () => {
  it("accepts the v3 clients by type without constructing them", () => {
    expectTypeOf<DynamoDBClient>().toExtend<AwsStorageConfig["dynamo"]>();
    expectTypeOf<KMSClient>().toExtend<AwsStorageConfig["kms"]>();
  });

  it("connects the real Dynamo storage adapters and KMS protector with Phase-separated Lambda requests", async () => {
    const { config, dynamo, kms, rows, token } = fakeStorage();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const login = {
      characterId: toCharacterId(90000001),
      characterName: "Test Pilot",
      characterOwnerHash: "synthetic-owner-a",
      scopes: [],
      refreshToken: token,
    };
    const exchange = vi.spyOn(EveSsoClient.prototype, "exchangeCode").mockResolvedValue(login);
    const revoke = vi.spyOn(EveSsoClient.prototype, "revoke").mockResolvedValue(undefined);
    const deps = testDependencies();
    const cloud = (phase: AwsStorageConfig["phase"]) =>
      bootstrapApiLambda(
        {
          ...validEnv,
          YOMAWARI_PHASE: phase,
          EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: `/eve/yomawari/${phase}/eve-sso-client-secret`,
        },
        {
          ...deps,
          registerStorage: createAwsStorageRegistration(config(phase)),
        },
      );
    const dev = await cloud("dev");
    const prd = await cloud("prd");
    expect(dynamo).not.toHaveBeenCalled();
    expect(deps.jumpGraphs.load).not.toHaveBeenCalled();
    expect(kms).not.toHaveBeenCalled();

    const devCookies = [await loginCookieFor(dev)];
    const settingsPath = "/api/v1/characters/90000001/settings";
    const bridgesPath = "/api/v1/characters/90000001/jump-bridges";
    // Cloud mutations require the configured Origin even when the victim's cookie is present.
    // Reject before session reads, writes, token decryption, or upstream calls.
    const storageCalls = dynamo.mock.calls.length;
    const kmsCalls = kms.mock.calls.length;
    for (const origin of [undefined, "null", "https://sibling.example.test"]) {
      for (const [path, method] of [
        [settingsPath, "PUT"],
        [savedDataPath(90000001), "DELETE"],
        [AUTH_LOGOUT_PATH, "DELETE"],
      ] as const) {
        const refused = await dev(
          event(path, {
            method,
            cookies: devCookies,
            ...(origin === undefined ? {} : { origin }),
          }),
        );
        expect(refused.statusCode).toBe(403);
      }
    }
    expect(dynamo).toHaveBeenCalledTimes(storageCalls);
    expect(kms).toHaveBeenCalledTimes(kmsCalls);
    expect(revoke).not.toHaveBeenCalled();
    const settings = {
      intelChannels: ["Probe"],
      watchRange: 4,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: false,
      theme: "dark",
    };
    const bridges = { bridges: [{ from: 30000142, to: 30000144 }] };
    const putInDev = (path: string, body: object) =>
      dev(
        event(path, {
          method: "PUT",
          cookies: devCookies,
          origin: webOrigin,
          body: JSON.stringify(body),
        }),
      );
    expect((await putInDev(settingsPath, settings)).statusCode).toBe(200);
    expect((await putInDev(bridgesPath, bridges)).statusCode).toBe(200);
    expect(
      (await putInDev(termsAcceptancePath(90000001), { version: TERMS_VERSION })).statusCode,
    ).toBe(200);
    expect(
      JSON.parse((await dev(event(settingsPath, { cookies: devCookies }))).body),
    ).toMatchObject(settings);
    expect(JSON.parse((await dev(event(bridgesPath, { cookies: devCookies }))).body)).toMatchObject(
      bridges,
    );
    expect(
      dynamo.mock.calls.every(([command]) => command.input.TableName === config("dev").tableName),
    ).toBe(true);
    const devRows = [...rows.values()];
    // Everything kept for the character ends by itself, and a login puts it off.
    expect(devRows.every((row) => Number(row.ttl?.N) > Date.now() / 1000)).toBe(true);
    expect(devRows.map((row) => row.sk?.S).sort()).toEqual([
      "CHARACTER_OWNER",
      "JUMP_BRIDGES",
      "SESSION",
      "SESSIONS",
      "SETTINGS",
      "TERMS",
    ]);
    expect(devRows.find((row) => row.sk?.S === "SESSION")?.body?.S).toContain("kms:v1:");
    expect(JSON.stringify(devRows)).not.toContain(token);
    expect(kms.mock.calls.map(([command]) => command.constructor)).toEqual([EncryptCommand]);

    expect((await prd(event(settingsPath, { cookies: devCookies }))).statusCode).toBe(401);
    const prdCookies = [await loginCookieFor(prd)];
    const prdSettings = await prd(event(settingsPath, { cookies: prdCookies }));
    const prdBridges = await prd(event(bridgesPath, { cookies: prdCookies }));
    expect(prdSettings.statusCode).toBe(200);
    expect(JSON.parse(prdSettings.body)).toMatchObject({ intelChannels: [] });
    expect(JSON.parse(prdBridges.body)).toMatchObject({ bridges: [] });
    expect(
      JSON.parse((await dev(event(AUTH_ME_PATH, { cookies: prdCookies }))).body),
    ).toMatchObject({ session: null });
    expect(kms.mock.calls.map(([command]) => command.constructor)).toEqual([
      EncryptCommand,
      EncryptCommand,
    ]);

    const logout = await dev(
      event(AUTH_LOGOUT_PATH, { method: "DELETE", origin: webOrigin, cookies: devCookies }),
    );
    expect(logout.statusCode).toBe(204);
    expect(revoke).toHaveBeenCalledExactlyOnceWith(token);
    const deletions = dynamo.mock.calls.filter(([command]) => command instanceof DeleteItemCommand);
    expect(deletions.at(-1)?.[0].input).toMatchObject({
      TableName: config("dev").tableName,
      ReturnValues: "ALL_OLD",
    });
    expect(kms.mock.calls.map(([command]) => command.constructor)).toEqual([
      EncryptCommand,
      EncryptCommand,
      DecryptCommand,
    ]);
    expect(
      kms.mock.calls.map(([command]) => [
        command.input.KeyId,
        command.input.EncryptionContext?.["Phase"],
      ]),
    ).toEqual([
      [config("dev").sessionKeyArn, "dev"],
      [config("prd").sessionKeyArn, "prd"],
      [config("dev").sessionKeyArn, "dev"],
    ]);
    expect(
      JSON.parse((await dev(event(AUTH_ME_PATH, { cookies: devCookies }))).body),
    ).toMatchObject({ session: null });
    expect(
      JSON.parse((await prd(event(AUTH_ME_PATH, { cookies: prdCookies }))).body),
    ).toMatchObject({ session: { characterId: 90000001 }, acceptedTermsVersion: null });

    // Logging out kept the rest; deleting the saved data leaves nothing in the Phase's table.
    const inDev = () => [...rows.keys()].filter((id) => id.includes(config("dev").tableName));
    expect(inDev().length).toBeGreaterThan(0);
    // Items saved before they had a TTL get one at the next login, and keep what they hold.
    const owned = ["SETTINGS", "JUMP_BRIDGES", "TERMS"].map((kind) =>
      JSON.stringify([config("dev").tableName, `${kind}#character:90000001`, kind]),
    );
    const before = owned.map((id) => {
      const { ttl, ...withoutTtl } = rows.get(id) ?? {};
      expect(ttl).toBeDefined();
      rows.set(id, withoutTtl);
      return withoutTtl;
    });
    const again = await loginCookieFor(dev);
    owned.forEach((id, index) => {
      const { ttl, ...rest } = rows.get(id) ?? {};
      expect(Number(ttl?.N)).toBeGreaterThan(Date.now() / 1000 + 364 * 86_400);
      expect(rest).toEqual(before[index]);
    });
    // After a transfer, the login waits until the previous owner's data and sessions are gone.
    const meIn = async (cookie: string) =>
      JSON.parse((await dev(event(AUTH_ME_PATH, { cookies: [cookie] }))).body) as AuthMeResponse;
    exchange.mockResolvedValue({ ...login, characterOwnerHash: "synthetic-owner-b" });
    const storage = dynamo.getMockImplementation();
    if (!storage) throw new Error("Expected the fake DynamoDB");
    let failing = true;
    dynamo.mockImplementation((command) => {
      if (failing && command instanceof DeleteItemCommand && command.input.Key?.sk?.S === "TERMS") {
        failing = false;
        return Promise.reject(new Error("private"));
      }
      return storage(command);
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(loginCookieFor(dev)).rejects.toThrow();
    expect(warn).toHaveBeenCalledWith({
      event: "sso_login_failed",
      reason: "owner_check_failed",
      apiGatewayRequestId: "test-id",
    });
    expect((await meIn(again)).session).toBeNull();
    const newOwner = await loginCookieFor(dev);
    expect(await meIn(newOwner)).toMatchObject({
      session: { characterId: 90000001 },
      acceptedTermsVersion: null,
    });
    expect(
      inDev()
        .map((id) => rows.get(id)?.sk?.S)
        .sort(),
    ).toEqual(["CHARACTER_OWNER", "SESSION", "SESSIONS"]);
    const deletion = await dev(
      event(savedDataPath(90000001), {
        method: "DELETE",
        origin: webOrigin,
        cookies: [newOwner],
      }),
    );
    expect(deletion.statusCode).toBe(204);
    expect(inDev()).toEqual([]);
    expect(
      JSON.parse((await prd(event(AUTH_ME_PATH, { cookies: prdCookies }))).body),
    ).toMatchObject({ session: { characterId: 90000001 } });
  });

  it("refuses cross-Phase registry configuration and bootstrap binding before storage I/O", async () => {
    const { config, dynamo, kms } = fakeStorage();
    expect(() =>
      createAwsStorageRegistration({ ...config("dev"), tableName: config("prd").tableName }),
    ).toThrow(/Phase-matched/);
    expect(() =>
      createAwsStorageRegistration({ ...config("dev"), sessionKeyArn: "mutable-alias" }),
    ).toThrow(/complete key ARN/);
    await expect(
      bootstrapApiLambda(validEnv, {
        ...testDependencies(),
        registerStorage: createAwsStorageRegistration(config("dev")),
      }),
    ).rejects.toThrow(/^Unable to initialize the API Lambda application\.$/);
    expect(dynamo).not.toHaveBeenCalled();
    expect(kms).not.toHaveBeenCalled();
  });

  it("wraps the ESI sovereignty of the Ansiblex check when asked", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const deps = testDependencies();
    const source = { fetchSovereigntyMap: () => Promise.resolve([]) };
    const ansiblexSovereignty = vi.fn(() => source);
    await bootstrapApiLambda(validEnv, { ...deps, ansiblexSovereignty });
    const container = deps.registerStorage.mock.calls[0]?.[1];
    expect(container?.resolve(ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN)).toBe(source);
    expect(ansiblexSovereignty).toHaveBeenCalledWith(container?.resolve(SOVEREIGNTY_SOURCE_TOKEN));
  });

  it("uses phase settings for lookup and storage and serves the Gateway login, session, and logout", async () => {
    const deps = testDependencies();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const exchange = vi.spyOn(EveSsoClient.prototype, "exchangeCode").mockResolvedValue({
      characterId: toCharacterId(90000001),
      characterName: "Test Pilot",
      scopes: [],
      refreshToken: null,
    });
    const handler = await bootstrapApiLambda(validEnv, deps);

    expect(deps.readEveClientSecret).toHaveBeenCalledExactlyOnceWith("prd", fakeParameterName);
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
    expect(callback.headers["location"]).toBe(webOrigin + "/map");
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

  it.each(["dev", "prd"] as const)(
    "only returns a signed socket URL to a live %s session and closes its sockets on logout",
    async (phase) => {
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      vi.spyOn(EveSsoClient.prototype, "exchangeCode").mockResolvedValue({
        characterId: toCharacterId(90000001),
        characterName: "Test Pilot",
        scopes: [],
        refreshToken: null,
      });
      const origin =
        phase === "dev" ? "https://dev-intel.evetool.space" : "https://intel.evetool.space";
      const query = vi.fn<SocketIndexDynamo["send"]>().mockResolvedValue({ $metadata: {} });
      const send = vi.fn().mockResolvedValue({
        $metadata: {},
        Credentials: {
          AccessKeyId: "EXAMPLE",
          SecretAccessKey: "synthetic-key",
          SessionToken: "synthetic-token",
          Expiration: new Date(Date.now() + 900_000),
        },
      });
      const app = await bootstrapApiLambda(
        {
          ...validEnv,
          YOMAWARI_PHASE: phase,
          YOMAWARI_WEB_ORIGIN: origin,
          EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: `/eve/yomawari/${phase}/eve-sso-client-secret`,
          AWS_REGION: "ap-northeast-1",
          YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN: fakeStorage().config(phase).sessionKeyArn,
          YOMAWARI_WEBSOCKET_API_ID: "a1b2c3d4e5",
          YOMAWARI_GA_MEASUREMENT_ID: phase === "prd" ? "G-TEST" : "",
          YOMAWARI_AD_UNIT: phase === "prd" ? "ca-pub-1/2" : "",
        },
        { ...testDependencies(), socketSts: { send }, socketIndex: { send: query } },
      );
      // The home page asks this way for the public settings: no session, no ticket, no cookies.
      const anonymous = await app(event(AUTH_ME_PATH));
      expect(JSON.parse(anonymous.body)).toEqual({
        loginAvailable: true,
        ...(phase === "prd" ? { analyticsMeasurementId: "G-TEST", adUnit: "ca-pub-1/2" } : {}),
        eventStream: null,
        session: null,
      });
      expect(send).not.toHaveBeenCalled();
      const cookie = await loginCookieFor(app, origin);
      const cookies = [cookie];
      const unsupported = await app(event(AUTH_ME_PATH, { cookies, rawQueryString: "v=2" }));
      expect(JSON.parse(unsupported.body)).toMatchObject({ eventStream: null });
      expect(send).not.toHaveBeenCalled();
      const current = await app(event(AUTH_ME_PATH, { cookies }));
      expect(current.statusCode).toBe(200);
      expect(current.headers["cache-control"]).toContain("no-store");
      const { eventStream } = JSON.parse(current.body) as AuthMeResponse;
      if (!eventStream) throw new Error("No socket URL");
      const url = new URL(eventStream.url);
      expect(url.host + url.pathname).toBe(new URL(origin).host + "/ws");
      expect(url.href).not.toContain(cookie.slice(cookie.indexOf("=") + 1));
      expect(send).toHaveBeenCalledTimes(1);
      let duringCleanup: AuthMeResponse | undefined;
      query.mockImplementationOnce(async () => {
        const current = await app(event(AUTH_ME_PATH, { cookies }));
        duringCleanup = JSON.parse(current.body) as AuthMeResponse;
        return { $metadata: {} };
      });
      const logout = await app(event(AUTH_LOGOUT_PATH, { cookies, method: "DELETE", origin }));
      expect(logout.statusCode).toBe(204);
      expect(duringCleanup).toMatchObject({ session: null, eventStream: null });
      expect(logout.cookies?.[0]).toContain("__Host-yomawari_session=;");
      const hash = url.searchParams.get("sessionHash");
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(query.mock.calls[0]?.[0].input.TableName).toBe(`eve-yomawari-${phase}-table`);
      expect(query.mock.calls[0]?.[0].input.ExpressionAttributeValues).toEqual({
        ":session": { S: `WS#SESSION#${hash ?? ""}` },
      });
      await app(event(AUTH_LOGOUT_PATH, { cookies, method: "DELETE", origin }));
      expect(query).toHaveBeenCalledTimes(1);
      expect(JSON.parse((await app(event(AUTH_ME_PATH, { cookies }))).body)).toMatchObject({
        eventStream: null,
      });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["dev", "prd"] as const)(
    "issues and clears signed Feed cookies on %s when configured and fails closed when unavailable",
    async (phase) => {
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      vi.spyOn(EveSsoClient.prototype, "exchangeCode").mockResolvedValue({
        characterId: toCharacterId(90000001),
        characterName: "Test Pilot",
        scopes: [],
        refreshToken: null,
      });
      const origin =
        phase === "dev" ? "https://dev-intel.evetool.space" : "https://intel.evetool.space";
      const fileCookies = vi
        .fn<NonNullable<ApiLambdaDependencies["fileCookies"]>>()
        .mockResolvedValue({
          "CloudFront-Policy": "policy",
          "CloudFront-Signature": "sig",
          "CloudFront-Key-Pair-Id": "K123",
          "CloudFront-Hash-Algorithm": "SHA256",
        });
      const env = {
        ...validEnv,
        YOMAWARI_PHASE: phase,
        YOMAWARI_WEB_ORIGIN: origin,
        EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: `/eve/yomawari/${phase}/eve-sso-client-secret`,
        AWS_REGION: "ap-northeast-1",
        YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN: fakeStorage().config(phase).sessionKeyArn,
        YOMAWARI_WEBSOCKET_API_ID: "a1b2c3d4e5",
      };
      const socketSts = {
        send: vi.fn().mockResolvedValue({
          $metadata: {},
          Credentials: {
            AccessKeyId: "EXAMPLE",
            SecretAccessKey: "synthetic-key",
            SessionToken: "synthetic-token",
            Expiration: new Date(Date.now() + 900_000),
          },
        }),
      };
      const socketIndex = {
        send: vi.fn<SocketIndexDynamo["send"]>().mockResolvedValue({ $metadata: {} }),
      };
      const app = await bootstrapApiLambda(env, {
        ...testDependencies(),
        fileCookies,
        socketSts,
        socketIndex,
      });
      const cookie = await loginCookieFor(app, origin);
      const current = await app(event(AUTH_ME_PATH, { cookies: [cookie] }));
      expect(current.statusCode).toBe(200);
      expect(current.cookies).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^CloudFront-Policy=policy;.*Path=\/killmails\/v1\//),
          expect.stringMatching(/^CloudFront-Signature=sig;.*Path=\/killmails\/v1\//),
        ]),
      );
      fileCookies.mockResolvedValueOnce({
        "CloudFront-Policy": "",
        "CloudFront-Signature": "",
        "CloudFront-Key-Pair-Id": "",
        "CloudFront-Hash-Algorithm": "",
      });
      const logout = await app(
        event(AUTH_LOGOUT_PATH, { cookies: [cookie], method: "DELETE", origin }),
      );
      expect(logout.statusCode).toBe(204);
      expect(logout.cookies).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^CloudFront-Policy=;.*Path=\/killmails\/v1\//),
        ]),
      );
      // Fail-closed: when signing returns empty object, login/session succeeds with no CloudFront cookies.
      fileCookies.mockResolvedValueOnce({});
      const unavailableApp = await bootstrapApiLambda(env, {
        ...testDependencies(),
        fileCookies,
        socketSts,
        socketIndex,
      });
      const sessionCookie = await loginCookieFor(unavailableApp, origin);
      fileCookies.mockResolvedValueOnce({});
      const meWithoutKey = await unavailableApp(event(AUTH_ME_PATH, { cookies: [sessionCookie] }));
      expect(meWithoutKey.statusCode).toBe(200);
      expect(meWithoutKey.cookies ?? []).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^CloudFront-/)]),
      );
    },
  );

  it("composes the SSM reader at startup without a live SDK client", async () => {
    const deps = testDependencies();
    const send = vi.fn<AwsSsmClient["send"]>().mockResolvedValue({
      $metadata: {},
      Parameter: {
        Name: fakeParameterName,
        Type: "SecureString",
        Value: "synthetic-client-secret",
      },
    });
    const handler = await bootstrapApiLambda(validEnv, {
      ...deps,
      readEveClientSecret: createAwsEveClientSecretReader({
        phase: "prd",
        parameterName: fakeParameterName,
        client: { send },
      }),
    });

    expect((await handler(event(AUTH_LOGIN_PATH))).statusCode).toBe(302);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      Name: fakeParameterName,
      WithDecryption: true,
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
    ["EVE_SSO_CLIENT_SECRET_PARAMETER_NAME", undefined],
    ["EVE_SSO_CLIENT_SECRET_PARAMETER_NAME", "sensitive-looking"],
    ["EVE_SSO_CLIENT_SECRET_PARAMETER_NAME", "/eve/yomawari/dev/eve-sso-client-secret"],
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
          EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: undefined,
          EVE_SSO_CLIENT_SECRET: "synthetic-secret",
        },
        deps,
      ),
    ).rejects.toThrow("EVE_SSO_CLIENT_SECRET_PARAMETER_NAME");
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
