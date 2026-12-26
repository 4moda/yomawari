import type { Hono } from "hono";
import type { JumpGraphSource } from "./application/cartography/star-map.port";
import { JUMP_BRIDGE_CONTROLLER_TOKEN } from "./presentation/cartography/jump-bridge.controller";
import { registerCore } from "./composition/core.registry";
import { Container } from "./di/container";
import {
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
} from "./application/diplomacy/contacts-source.port";
import { REFERENCE_DATA_CONTROLLER_TOKEN } from "./presentation/diplomacy/reference-data.controller";
import {
  ESI_SCOPE_OPEN_WINDOW,
  ESI_SCOPE_READ_ONLINE,
  ESI_SCOPE_WRITE_WAYPOINT,
} from "./application/game-client/game-client.port";
import { GAME_CLIENT_CONTROLLER_TOKEN } from "./presentation/game-client/game-client.controller";
import { createApiRoutes, type ApiControllers, type ApiRouteOptions } from "./handler/api.routes";
import { createHttpHandler, type HttpHandlerOptions } from "./handler/http.handler";
import { HEALTH_CONTROLLER_TOKEN } from "./presentation/health/health.controller";
import type { EveSso } from "./application/identity/eve-sso.port";
import { AUTH_CONTROLLER_TOKEN } from "./presentation/identity/auth.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "./presentation/identity/settings.controller";
import { TERMS_CONTROLLER_TOKEN } from "./presentation/identity/terms.controller";
import { SAVED_DATA_CONTROLLER_TOKEN } from "./presentation/identity/saved-data.controller";
import { ANSIBLEX_SCOPES } from "./application/cartography/ansiblex-source.port";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { LOCATION_CONTROLLER_TOKEN } from "./presentation/location/location.controller";

/**
 * The ESI scopes a login asks for: those the features use, each declared next to its port,
 * and those asked for ahead. A new one goes here and in the README: it must also be registered for the application at
 * developers.eveonline.com, or every login fails with invalid_scope.
 */
export const ESI_SCOPES: readonly string[] = [
  ESI_SCOPE_READ_LOCATION,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  // The only ones that write (to the game client).
  ESI_SCOPE_WRITE_WAYPOINT,
  ESI_SCOPE_OPEN_WINDOW,
  ESI_SCOPE_READ_ONLINE,
  ...ANSIBLEX_SCOPES,
];

/**
 * Storage registry for the API composition
 * (such as `registerSqliteStorage`, `registerMemoryStorage`, or a future cloud registry).
 */
export interface AppStorage {
  readonly registerStorage: (container: Container) => void;
}

/** What the identity context needs: stores, EVE SSO (null when not configured), the web. */
export type AppAuth = AppStorage & {
  readonly sso: EveSso | null;
  /** The web's root URL: where a login ends, and the only origin unsafe methods may come from. */
  readonly webUrl: string;
  readonly secureCookies: boolean;
  /** Release tag reported by /api/health (defaults to "dev"). */
  readonly version?: string;
  /** Google Analytics ID given to the web (ADR 0032). Empty or left out: nothing is counted. */
  readonly analyticsMeasurementId?: string | undefined;
  /** AdSense unit given to the web (ADR 0033). Empty or left out: no ads. */
  readonly adUnit?: string | undefined;
};

/**
 * Wires the server's dependencies into a fresh DI container via the storage and core registries.
 */
export function createApiContainer(jumpGraphs: JumpGraphSource, auth: AppAuth): Container {
  const container = new Container();
  auth.registerStorage(container);
  registerCore(container, {
    jumpGraphs,
    sso: auth.sso,
    webUrl: auth.webUrl,
    ...(auth.version !== undefined ? { version: auth.version } : {}),
    analyticsMeasurementId: auth.analyticsMeasurementId,
    adUnit: auth.adUnit,
  });
  return container;
}

/** Builds the HTTP app from an already-configured DI container. */
export function createApiApp(
  container: Container,
  options: Pick<AppAuth, "webUrl" | "secureCookies"> &
    Pick<HttpHandlerOptions, "originRequirement">,
  realtime?: ApiRouteOptions["realtime"],
  localRoster?: ApiRouteOptions["localRoster"],
  localAccount?: Pick<ApiControllers, "auth" | "settings">,
): Hono {
  const routes = createApiRoutes(
    { ...resolveApiControllers(container), ...localAccount },
    {
      secureCookies: options.secureCookies,
      ...(realtime === undefined ? {} : { realtime }),
      ...(localRoster === undefined ? {} : { localRoster }),
      ...(localAccount === undefined ? {} : { localAccountSettings: true }),
    },
  );
  return createHttpHandler(routes, {
    webOrigin: new URL(options.webUrl).origin,
    originRequirement: options.originRequirement,
  });
}

export function resolveApiControllers(container: Container): ApiControllers {
  return {
    health: container.resolve(HEALTH_CONTROLLER_TOKEN),
    jumpBridges: container.resolve(JUMP_BRIDGE_CONTROLLER_TOKEN),
    auth: container.resolve(AUTH_CONTROLLER_TOKEN),
    settings: container.resolve(SETTINGS_CONTROLLER_TOKEN),
    terms: container.resolve(TERMS_CONTROLLER_TOKEN),
    savedData: container.resolve(SAVED_DATA_CONTROLLER_TOKEN),
    referenceData: container.resolve(REFERENCE_DATA_CONTROLLER_TOKEN),
    location: container.resolve(LOCATION_CONTROLLER_TOKEN),
    gameClient: container.resolve(GAME_CLIENT_CONTROLLER_TOKEN),
  };
}
