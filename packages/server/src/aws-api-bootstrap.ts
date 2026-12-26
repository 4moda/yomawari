import { AUTH_CALLBACK_PATH } from "@yomawari/shared/auth";
import { createApiApp, createApiContainer, ESI_SCOPES, type AppAuth } from "./composition-root";
import {
  ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN,
  type AnsiblexSovereigntySource,
} from "./application/cartography/ansiblex-source.port";
import {
  SOVEREIGNTY_SOURCE_TOKEN,
  type SovereigntySource,
} from "./application/diplomacy/sovereignty-source.port";
import type { Container } from "./di/container";
import { createAwsHttpApiHandler, type AwsHttpApiHandler } from "./handler/aws-http-api.handler";
import { RequiredOrigin } from "./handler/http.handler";
import type { JumpGraphSource } from "./application/cartography/star-map.port";
import { isEveClientSecretParameterName } from "./infrastructure/identity/aws-eve-client-secret.client";
import {
  createAwsSocketCloser,
  type SocketIndexDynamo,
} from "./infrastructure/identity/aws-socket-closer.client";
import { EveSsoClient } from "./infrastructure/identity/eve-sso.client";

import {
  createAwsSocketIssuer,
  type SignerStsClient,
} from "./infrastructure/identity/aws-socket-url.client";

export type ApiLambdaPhase = "dev" | "prd";

export interface ApiLambdaDependencies {
  readonly jumpGraphs: JumpGraphSource;
  /** Wraps the ESI source with the published file. */
  readonly ansiblexSovereignty?: (esi: SovereigntySource) => AnsiblexSovereigntySource;
  readonly socketSts?: SignerStsClient;
  readonly fileCookies?: (expiresAt: number) => Promise<Readonly<Record<string, string>>>;
  readonly socketIndex: SocketIndexDynamo;
  /** Release tag from the packaged API artifact. */
  readonly version?: string;
  /** Resolve the configured SSM SecureString name for this phase; return the secret itself. */
  readonly readEveClientSecret: (phase: ApiLambdaPhase, parameterName: string) => Promise<string>;
  /** Register the real storage adapters for this phase. There is no local or in-memory default. */
  readonly registerStorage: (phase: ApiLambdaPhase, container: Container) => void;
}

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
  const parameterName = env["EVE_SSO_CLIENT_SECRET_PARAMETER_NAME"];
  if (!isEveClientSecretParameterName(phase, parameterName)) {
    throw new Error(
      "EVE_SSO_CLIENT_SECRET_PARAMETER_NAME must be the EVE client secret parameter name for its phase.",
    );
  }

  const clientSecret = await readClientSecret(dependencies, phase, parameterName);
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
      webUrl: new URL("/map", webOrigin).href,
      secureCookies: true,
      analyticsMeasurementId: env["YOMAWARI_GA_MEASUREMENT_ID"],
      adUnit: env["YOMAWARI_AD_UNIT"],
      ...(dependencies.version === undefined ? {} : { version: dependencies.version }),
    };
    const container = createApiContainer(dependencies.jumpGraphs, auth);
    const { ansiblexSovereignty } = dependencies;
    if (ansiblexSovereignty)
      container.register(ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN, {
        useFactory: (c) => ansiblexSovereignty(c.resolve(SOVEREIGNTY_SOURCE_TOKEN)),
      });
    const apiId = env["YOMAWARI_WEBSOCKET_API_ID"];
    const region = env["AWS_REGION"] ?? "";
    const realtime = !apiId
      ? undefined
      : {
          ...(dependencies.fileCookies ? { fileCookies: dependencies.fileCookies } : {}),
          issue: createAwsSocketIssuer(
            {
              phase,
              webOrigin,
              apiId,
              region,
              sessionKeyArn: env["YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN"] ?? "",
            },
            dependencies.socketSts,
          ),
          closeAfterLogout: createAwsSocketCloser(
            { phase, region, apiId },
            dependencies.socketIndex,
          ),
        };
    return createAwsHttpApiHandler(
      createApiApp(container, { ...auth, originRequirement: new RequiredOrigin() }, realtime),
    );
  } catch {
    // Initialization exceptions may contain adapter settings. Do not attach the raw cause.
    throw new Error("Unable to initialize the API Lambda application.");
  }
}

export function readWebOrigin(value: string | undefined): string {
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
  parameterName: string,
): Promise<string> {
  let secret: string;
  try {
    secret = await dependencies.readEveClientSecret(phase, parameterName);
  } catch {
    throw new Error("Unable to load the API Lambda EVE client secret.");
  }
  if (secret.trim() === "") throw new Error("The API Lambda EVE client secret is empty.");
  return secret;
}
