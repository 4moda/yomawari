import type { Hono } from "hono";
import type { StarMap } from "./cartography/infrastructure/star-map.loader";
import { MAP_CONTROLLER_TOKEN } from "./cartography/presentation/map.controller";
import { SYSTEM_CONTROLLER_TOKEN } from "./cartography/presentation/system.controller";
import { registerCore } from "./composition/core.registry";
import { Container } from "./di/container";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HEALTH_CONTROLLER_TOKEN } from "./health/presentation/health.controller";
import type { EveSso } from "./identity/application/eve-sso.port";
import {
  SESSION_REPOSITORY_TOKEN,
  type SessionRepository,
} from "./identity/application/session-repository.port";
import {
  SETTINGS_REPOSITORY_TOKEN,
  type SettingsRepository,
} from "./identity/application/settings-repository.port";
import { AUTH_CONTROLLER_TOKEN } from "./identity/presentation/auth.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "./identity/presentation/settings.controller";

/**
 * Storage configuration for `createContainer` / `createApp`: either a storage registry hook
 * (such as `registerSqliteStorage` or a future cloud registry) or explicit repository instances.
 */
export type AppStorage =
  | { readonly registerStorage: (container: Container) => void }
  | { readonly sessions: SessionRepository; readonly settings: SettingsRepository };

/** What the identity context needs: stores, EVE SSO (null when not configured), the web. */
export type AppAuth = AppStorage & {
  readonly sso: EveSso | null;
  /** The web's root URL: where a login ends, and the only origin unsafe methods may come from. */
  readonly webUrl: string;
  readonly secureCookies: boolean;
};

/** Wires the server's dependencies into a fresh DI container via the storage and core registries. */
export function createContainer(starMap: StarMap, auth: AppAuth): Container {
  const container = new Container();
  if ("registerStorage" in auth) {
    auth.registerStorage(container);
  } else {
    container.register(SESSION_REPOSITORY_TOKEN, { useValue: auth.sessions });
    container.register(SETTINGS_REPOSITORY_TOKEN, { useValue: auth.settings });
  }
  registerCore(container, { starMap, sso: auth.sso, webUrl: auth.webUrl });
  return container;
}

/** Builds the HTTP app: resolves controllers from the DI container, wires routes and handler. */
export function createApp(starMap: StarMap, auth: AppAuth): Hono {
  const container = createContainer(starMap, auth);
  const routes = createApiRoutes(
    {
      health: container.resolve(HEALTH_CONTROLLER_TOKEN),
      map: container.resolve(MAP_CONTROLLER_TOKEN),
      system: container.resolve(SYSTEM_CONTROLLER_TOKEN),
      auth: container.resolve(AUTH_CONTROLLER_TOKEN),
      settings: container.resolve(SETTINGS_CONTROLLER_TOKEN),
    },
    { secureCookies: auth.secureCookies },
  );
  return createHttpHandler(routes, { webOrigin: new URL(auth.webUrl).origin });
}
