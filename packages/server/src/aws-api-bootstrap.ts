import { AUTH_CALLBACK_PATH } from "@yomawari/shared/auth";
import {
  createAppFromContainer,
  createContainer,
  ESI_SCOPES,
  type AppAuth,
} from "./composition-root";
import type { Container } from "./di/container";
import { createAwsHttpApiHandler, type AwsHttpApiHandler } from "./handler/aws-http-api.handler";
import type { StarMap } from "./infrastructure/cartography/star-map.loader";
import type { ShipNames } from "./infrastructure/intel/ship-name.loader";
import { EveSsoClient } from "./infrastructure/identity/eve-sso.client";

export type ApiLambdaPhase = "dev" | "prd";

export interface ApiLambdaDependencies {
  readonly starMap: StarMap;
  readonly ships?: readonly ShipNames[];
  /** Resolve the configured Secrets Manager reference for this phase; return the secret itself. */
  readonly readEveClientSecret: (phase: ApiLambdaPhase, secretArn: string) => Promise<string>;
  /** Register the real storage adapters for this phase. There is no local or in-memory default. */
  readonly registerStorage: (phase: ApiLambdaPhase, container: Container) => void;
}

const SECRET_ARN =
  /^arn:[a-z0-9-]+:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$/;
const WEB_ORIGIN = /^https:\/\/[^/?#\\\s]+\/?$/i;

/**
 * Compose the cloud HTTP API once during Lambda startup, before handling events. The caller supplies
 * the phase-scoped AWS adapters; this module is not a deployable Lambda entry point.
 */
export async function bootstrapApiLambda(
  env: Readonly<Record<string, string | undefined>>,
  dependencies: ApiLambdaDependencies,
): Promise<AwsHttpApiHandler> {
  const phase = env["YOMAWARI_PHASE"];
  if (phase !== "dev" && phase !== "prd") {
    throw new Error("YOMAWARI_PHASE must be dev or prd.");
  }
  const webOrigin = readWebOrigin(env["YOMAWARI_WEB_ORIGIN"]);
  const clientId = env["EVE_SSO_CLIENT_ID"];
  if (clientId === undefined || clientId === "" || /[:\s]/.test(clientId)) {
    throw new Error("EVE_SSO_CLIENT_ID must be set to a valid OAuth client ID.");
  }
  const secretArn = env["EVE_SSO_CLIENT_SECRET_ARN"];
  if (secretArn === undefined || !SECRET_ARN.test(secretArn)) {
    throw new Error("EVE_SSO_CLIENT_SECRET_ARN must be a Secrets Manager secret ARN.");
  }

  const clientSecret = await readClientSecret(dependencies, phase, secretArn);
  try {
    const auth: AppAuth = {
      registerStorage: (container) => {
        dependencies.registerStorage(phase, container);
      },
      sso: new EveSsoClient({
        clientId,
        clientSecret,
        callbackUrl: new URL(AUTH_CALLBACK_PATH, webOrigin).href,
        scopes: ESI_SCOPES,
      }),
      webUrl: webOrigin,
      secureCookies: true,
      runtime: "cloud",
    };
    const container = createContainer(dependencies.starMap, auth, dependencies.ships);
    return createAwsHttpApiHandler(createAppFromContainer(container, auth));
  } catch {
    // Initialization exceptions may contain adapter settings. Do not attach the raw cause.
    throw new Error("Unable to initialize the API Lambda application.");
  }
}

function readWebOrigin(value: string | undefined): string {
  if (value !== undefined && WEB_ORIGIN.test(value)) {
    try {
      const url = new URL(value);
      if (url.username === "" && url.password === "" && url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // URL errors may include raw input; report only the field and expected shape.
    }
  }
  throw new Error("YOMAWARI_WEB_ORIGIN must be an HTTPS origin.");
}

async function readClientSecret(
  dependencies: ApiLambdaDependencies,
  phase: ApiLambdaPhase,
  secretArn: string,
): Promise<string> {
  let secret: string;
  try {
    secret = await dependencies.readEveClientSecret(phase, secretArn);
  } catch {
    throw new Error("Unable to load the API Lambda EVE client secret.");
  }
  if (secret.trim() === "") throw new Error("The API Lambda EVE client secret is empty.");
  return secret;
}
