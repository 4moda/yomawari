import { log, withGatewayRequest } from "./observability/diagnostic-logger";
export { fanout } from "./aws-fanout-entry";
import { createOriginProofGuard, originProofHeaderName } from "./aws-origin-proof";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { KMSClient } from "@aws-sdk/client-kms";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { createAwsFileCookies } from "./infrastructure/identity/aws-file-cookies.client";
import { readFile } from "node:fs/promises";
import { bootstrapApiLambda, readWebOrigin } from "./aws-api-bootstrap";
import {
  createAwsStorageRegistration,
  type AwsStorageConfig,
} from "./composition/aws-storage.registry";
import type { AwsHttpApiHandler } from "./handler/aws-http-api.handler";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import { LazyJumpGraphLoader } from "./infrastructure/cartography/lazy-jump-graph.loader";
import { parseUniverseFile } from "./infrastructure/cartography/universe-file.repository";
import { CachedSovereigntyClient } from "./infrastructure/diplomacy/cached-sovereignty.client";
import { parseSovereigntyFile } from "./infrastructure/diplomacy/sovereignty-file.loader";
import {
  readPublished,
  S3StaticDataRepository,
  type StaticDataS3Client,
} from "./infrastructure/static-data/s3-static-data.repository";
import {
  createAwsEveClientSecretReader,
  type AwsSsmClient,
} from "./infrastructure/identity/aws-eve-client-secret.client";

import type { SocketIndexDynamo } from "./infrastructure/identity/aws-socket-closer.client";

interface ApiAwsClients {
  readonly dynamo: AwsStorageConfig["dynamo"] & SocketIndexDynamo;
  readonly kms: AwsStorageConfig["kms"];
  readonly s3: StaticDataS3Client;
  readonly ssm: AwsSsmClient;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Initialize on the first invocation; share startup across concurrent calls and retry failures. */
export function createApiLambdaHandler(
  env: Env,
  createClients: (region: string) => ApiAwsClients = awsClients,
  createOriginClient?: (region: string) => AwsSsmClient,
): AwsHttpApiHandler {
  const proveOrigin = createOriginProofGuard(env, createOriginClient);
  let starting: Promise<AwsHttpApiHandler> | undefined;
  return (event, context) =>
    withGatewayRequest(event, async () => {
      if (!(await proveOrigin(event))) {
        return {
          statusCode: 403,
          headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
          body: "Forbidden",
          isBase64Encoded: false,
        };
      }
      starting ??= initialize(env, createClients).catch((error: unknown) => {
        starting = undefined;
        throw error;
      });
      const headers = Object.fromEntries(
        Object.entries(event.headers).filter(
          ([name]) => name.toLowerCase() !== originProofHeaderName,
        ),
      );
      return (await starting)({ ...event, headers }, context);
    });
}

async function initialize(env: Env, createClients: (region: string) => ApiAwsClients) {
  const phase = required(env, "YOMAWARI_PHASE");
  if (phase !== "dev" && phase !== "prd") throw new Error("YOMAWARI_PHASE must be dev or prd.");
  const region = required(env, "AWS_REGION");
  if (!/^[a-z][a-z0-9-]+-[0-9]+$/.test(region)) throw new Error("AWS_REGION is invalid.");
  const tableName = required(env, "YOMAWARI_DYNAMODB_TABLE_NAME");
  const sessionKeyArn = required(env, "YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN");
  const parameterName = required(env, "EVE_SSO_CLIENT_SECRET_PARAMETER_NAME");
  const webOrigin = readWebOrigin(env["YOMAWARI_WEB_ORIGIN"]);

  let clients: ApiAwsClients;
  try {
    clients = createClients(region);
  } catch {
    throw new Error("Unable to initialize API AWS clients.");
  }
  const registerStorage = createAwsStorageRegistration({
    phase,
    tableName,
    sessionKeyArn,
    dynamo: clients.dynamo,
    kms: clients.kms,
  });
  const readEveClientSecret = createAwsEveClientSecretReader({
    phase,
    parameterName,
    client: clients.ssm,
  });
  // The bucket belongs to the account of the session key.
  const account = sessionKeyArn.split(":")[4] ?? "";
  const files = new S3StaticDataRepository(phase, account, clients.s3);
  const begun = performance.now();
  const handler = await bootstrapApiLambda(env, {
    jumpGraphs: createJumpGraphSource(files),
    version: await loadRelease(),
    registerStorage,
    readEveClientSecret,
    ansiblexSovereignty: (esi) =>
      new CachedSovereigntyClient(() =>
        readPublished(files, "sovereignty.json", parseSovereigntyFile, () =>
          esi.fetchSovereigntyMap(),
        ),
      ),
    socketIndex: clients.dynamo,
    fileCookies: createAwsFileCookies({ phase, webOrigin }, clients.ssm),
  });
  log.info({ event: "api_started", durationMs: elapsedMs(begun) });
  return handler;
}

/** The published star map, or the packaged one when that cannot be used. Read on the first use. */
export function createJumpGraphSource(
  files: Pick<S3StaticDataRepository, "read">,
): LazyJumpGraphLoader {
  return new LazyJumpGraphLoader(async () => {
    const begun = performance.now();
    let read = begun;
    const build = (json: unknown) => {
      read = performance.now();
      return loadStarMap(parseUniverseFile(json)).graph;
    };
    const graph = await readPublished(files, "universe.json", build, async () => {
      try {
        const packaged = new URL("./universe.json", import.meta.url);
        return build(JSON.parse(await readFile(packaged, "utf8")));
      } catch {
        throw new Error("Unable to load the packaged API universe.");
      }
    });
    log.info({
      event: "star_map_loaded",
      readMs: elapsedMs(begun, read),
      buildMs: elapsedMs(read),
    });
    return graph;
  });
}

function elapsedMs(from: number, to = performance.now()): number {
  return Math.round(to - from);
}

function required(env: Env, key: string): string {
  const value = env[key];
  if (!value || value.trim() !== value) throw new Error(`${key} must be configured.`);
  return value;
}

function awsClients(region: string): ApiAwsClients {
  return {
    dynamo: new DynamoDBClient({ region }),
    kms: new KMSClient({ region }),
    s3: new S3Client({ region }),
    ssm: new SSMClient({ region }),
  };
}

async function loadRelease(): Promise<string> {
  try {
    const tag = (await readFile(new URL("./release.txt", import.meta.url), "utf8")).trimEnd();
    if (!/^app-v[0-9]+\.[0-9]+\.[0-9]+(?:-snapshot\.[0-9]+)?$/.test(tag))
      throw new Error("Invalid release tag.");
    return tag;
  } catch {
    throw new Error("Unable to load the packaged API release tag.");
  }
}

/** ZIP-root index.mjs export used by the template's index.handler. */
export const handler = createApiLambdaHandler(process.env);

export { websocketHandler } from "./aws-websocket-entry";
