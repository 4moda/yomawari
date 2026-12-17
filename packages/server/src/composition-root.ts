import type { Hono } from "hono";
import { ACTIVITY_CONTROLLER_TOKEN } from "./presentation/activity/activity.controller";
import type { StarMap } from "./infrastructure/cartography/star-map.loader";
import { JUMP_BRIDGE_CONTROLLER_TOKEN } from "./presentation/cartography/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN } from "./presentation/cartography/map.controller";
import { SYSTEM_CONTROLLER_TOKEN } from "./presentation/cartography/system.controller";
import { toSessionId } from "@yomawari/domain/identity/session.entity";
import type { KillmailObserved } from "@yomawari/domain/activity/killmail-observed.event";
import type { FeedKill } from "./application/activity/killmail-feed.port";
import type { NamedKillmail } from "./application/activity/killmail-files.port";
import { SESSION_USECASE_TOKEN } from "./application/identity/session.usecase";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { ConnectionTickets } from "./infrastructure/identity/connection-tickets.client";
import { createRealtimeHandler } from "./handler/realtime.handler";
import { KILLMAIL_EVENTS_TOKEN, registerCore } from "./composition/core.registry";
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
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler, mountKillmailFiles } from "./handler/http.handler";
import { KILLMAIL_FILES_TOKEN } from "./application/activity/killmail-files.port";
import { HEALTH_CONTROLLER_TOKEN } from "./presentation/health/health.controller";
import type { ShipNames } from "./infrastructure/intel/ship-name.loader";
import type { EveSso } from "./application/identity/eve-sso.port";
import { AUTH_CONTROLLER_TOKEN } from "./presentation/identity/auth.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "./presentation/identity/settings.controller";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { LOCATION_CONTROLLER_TOKEN } from "./presentation/location/location.controller";

/**
 * Asked for before their feature exists (the user's choice), so that one login is enough:
 * Ansiblex structures (#48). They move next to its port when it is built.
 */
const ESI_SCOPES_AHEAD: readonly string[] = [
  "esi-search.search_structures.v1",
  "esi-universe.read_structures.v1",
];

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
  ...ESI_SCOPES_AHEAD,
];

/**
 * Storage configuration for `createContainer` / `createApp`: a storage registry hook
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
  /** Cloud serves killmail files from the CDN/S3, not the local Node feed. */
  readonly runtime?: "local" | "cloud";
  /** Release tag reported by /api/health (defaults to "dev"). */
  readonly version?: string;
};

/**
 * Wires the server's dependencies into a fresh DI container via the storage and core registries.
 * `ships` are the names intel is read with (data/ships.json); without them no ship is recognised.
 */
export function createContainer(
  starMap: StarMap,
  auth: AppAuth,
  ships: readonly ShipNames[] = [],
): Container {
  const container = new Container();
  auth.registerStorage(container);
  registerCore(container, {
    starMap,
    ships,
    sso: auth.sso,
    webUrl: auth.webUrl,
    runtime: auth.runtime ?? "local",
    ...(auth.version !== undefined ? { version: auth.version } : {}),
  });
  return container;
}

/** Builds the HTTP app from an already-configured DI container. */
export function createAppFromContainer(
  container: Container,
  options: Pick<AppAuth, "webUrl" | "secureCookies" | "runtime">,
  realtime?: ReturnType<typeof createRealtimeHandler>,
): Hono {
  const routes = createApiRoutes(
    {
      health: container.resolve(HEALTH_CONTROLLER_TOKEN),
      map: container.resolve(MAP_CONTROLLER_TOKEN),
      system: container.resolve(SYSTEM_CONTROLLER_TOKEN),
      jumpBridges: container.resolve(JUMP_BRIDGE_CONTROLLER_TOKEN),
      auth: container.resolve(AUTH_CONTROLLER_TOKEN),
      settings: container.resolve(SETTINGS_CONTROLLER_TOKEN),
      referenceData: container.resolve(REFERENCE_DATA_CONTROLLER_TOKEN),
      activity: container.resolve(ACTIVITY_CONTROLLER_TOKEN),
      location: container.resolve(LOCATION_CONTROLLER_TOKEN),
      gameClient: container.resolve(GAME_CLIENT_CONTROLLER_TOKEN),
    },
    { secureCookies: options.secureCookies, ...(realtime === undefined ? {} : { realtime }) },
  );
  const app = createHttpHandler(routes, { webOrigin: new URL(options.webUrl).origin });
  if (options.runtime !== "cloud") {
    mountKillmailFiles(
      app,
      container.resolve(KILLMAIL_FILES_TOKEN),
      container.resolve(AUTH_CONTROLLER_TOKEN),
      options.secureCookies,
    );
  }
  return app;
}

/** Wires the local HTTP and WebSocket transports to the same sessions and feed. */
export function createLocalApp(
  container: Container,
  options: Pick<AppAuth, "webUrl" | "secureCookies">,
) {
  const secrets = container.resolve(SESSION_SECRETS_TOKEN);
  const sessions = container.resolve(SESSION_USECASE_TOKEN);
  const realtime = createRealtimeHandler(
    options.webUrl,
    options.secureCookies,
    new ConnectionTickets(),
    {
      sessionKey: (secret) => secrets.idOf(secret),
      activeUntil: async (id) =>
        (await sessions.currentById(toSessionId(id)))?.expiresAt.getTime() ?? null,
    },
  );
  const events = container.resolve(KILLMAIL_EVENTS_TOKEN);
  const publish = (
    { observedAt, killmail }: KillmailObserved,
    file: FeedKill,
    named?: NamedKillmail,
  ) => {
    const sequence = file.sequence ?? killmail.sequence;
    if (sequence === undefined) return;
    realtime.publish(
      observedAt,
      named ?? {
        killmail: {
          ...killmail,
          sequence,
          occurredAt: killmail.occurredAt.toISOString(),
          publishedAt: new Date(file.publishedMs).toISOString(),
        },
        names: {},
        tickers: {},
      },
    );
  };
  events.on("killmail.observed", publish);
  return {
    app: createAppFromContainer(container, options, realtime),
    attach: realtime.attach,
    close() {
      events.off("killmail.observed", publish);
      realtime.close();
    },
  };
}

/** Builds the HTTP app: resolves controllers from the DI container, wires routes and handler. */
export function createApp(starMap: StarMap, auth: AppAuth): Hono {
  return createAppFromContainer(createContainer(starMap, auth), auth);
}
