import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import type { KillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import { RUN_KILLMAIL_FEED_TOKEN } from "./application/activity/run-killmail-feed.usecase";
import { R2z2StateRepository } from "./infrastructure/activity/r2z2-state.repository";
import type { FeedKill } from "./application/activity/killmail-feed.port";
import {
  KILLMAIL_FILES_TOKEN,
  type NamedKillmail,
} from "./application/activity/killmail-files.port";
import { SESSION_USECASE_TOKEN } from "./application/identity/session.usecase";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { createApiApp, type AppAuth } from "./composition-root";
import { NoOriginRequirement } from "./handler/http.handler";
import { KILLMAIL_EVENTS_TOKEN, registerLocalFeed } from "./composition/local-feed.registry";
import { registerLocalStaticData } from "./composition/local-static-data.registry";
import type { Container } from "./di/container";
import { mountKillmailFiles, mountStaticData } from "./handler/local-http.handler";
import { createRealtimeHandler } from "./handler/realtime.handler";
import { ConnectionTickets } from "./infrastructure/identity/connection-tickets.client";
import { createLocalAccountRoster } from "./composition/local-account-roster.registry";
import { createOrdinaryLocalAccount } from "./composition/ordinary-local-account.registry";
import { ACTIVITY_CONTROLLER_TOKEN } from "./presentation/activity/activity.controller";
import { SOVEREIGNTY_CONTROLLER_TOKEN } from "./presentation/diplomacy/sovereignty.controller";
import { AUTH_CONTROLLER_TOKEN } from "./presentation/identity/auth.controller";

/** Wires the local HTTP and WebSocket transports to the same sessions and feed. */
export function createLocalApp(
  container: Container,
  options: Pick<AppAuth, "webUrl" | "secureCookies"> & {
    readonly experimentalAccountRoster?: true;
    readonly ordinaryLocalAccount?: true;
  },
) {
  const secrets = container.resolve(SESSION_SECRETS_TOKEN);
  const sessions = container.resolve(SESSION_USECASE_TOKEN);
  const realtime = createRealtimeHandler(
    options.webUrl,
    options.secureCookies,
    new ConnectionTickets(),
    {
      sessionKey: (secret) => secrets.idOf(secret),
      current: (id) => ordinary?.currentById(id) ?? sessions.currentById(toSessionId(id)),
    },
  );
  const events = container.resolve(KILLMAIL_EVENTS_TOKEN);
  const publish = (
    { observedAt, killmail }: KillmailObserved,
    file: FeedKill,
    named?: NamedKillmail,
    replay?: boolean,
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
      replay,
    );
  };
  const ordinary: ReturnType<typeof createOrdinaryLocalAccount> | undefined =
    options.ordinaryLocalAccount
      ? createOrdinaryLocalAccount(container, options.webUrl, (id) => {
          realtime.invalidate(id);
        })
      : undefined;
  const roster =
    ordinary?.roster ??
    (options.experimentalAccountRoster
      ? createLocalAccountRoster(container, options.webUrl)
      : undefined);
  const app = createApiApp(
    container,
    { ...options, originRequirement: new NoOriginRequirement() },
    realtime,
    roster,
    ordinary,
  );
  mountKillmailFiles(
    app,
    container.resolve(KILLMAIL_FILES_TOKEN),
    ordinary?.auth ?? container.resolve(AUTH_CONTROLLER_TOKEN),
    options.secureCookies,
  );
  registerLocalStaticData(container);
  mountStaticData(
    app,
    container.resolve(SOVEREIGNTY_CONTROLLER_TOKEN),
    container.resolve(ACTIVITY_CONTROLLER_TOKEN),
  );
  events.on("killmail.observed", publish);
  return {
    app,
    attach: realtime.attach,
    close() {
      events.off("killmail.observed", publish);
      realtime.close();
    },
  };
}

// A disabled or unusable persistent feed leaves the local file routes available, but empty.
// Only a successfully opened and restored persistent store starts the collector (ADR 0014).
export function openLocalFeed(container: Container, persistentPath: string | null) {
  if (persistentPath !== null) {
    console.log("zKillboard feed: state in " + persistentPath);
    let state: R2z2StateRepository | undefined;
    try {
      state = new R2z2StateRepository(persistentPath);
      registerLocalFeed(container, state);
      const feed = container.resolve(RUN_KILLMAIL_FEED_TOKEN);
      const blocked = feed.blockedUntil();
      if (blocked !== null) {
        console.warn(
          "zKillboard feed: blocked by zKillboard, no request before " + blocked.toISOString(),
        );
      }
      return { state, feed };
    } catch (error) {
      state?.close();
      console.error("zKillboard feed: off, cannot use its state file:", error);
    }
  }
  const state = new R2z2StateRepository(":memory:");
  registerLocalFeed(container, state);
  return { state, feed: null };
}
