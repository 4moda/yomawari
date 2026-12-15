import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { SYSTEM_SEARCH_MIN_LENGTH } from "@yomawari/shared/map";
import { ALERT_JUMPS_DEFAULT, REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import type { UniverseSystem } from "@yomawari/shared/universe";
import { jumpDistances } from "../../domain/jump-distance.service";
import { DismissibleNotice } from "../atoms/dismissible-notice.component";
import type { MapColorMode } from "../atoms/map-mode-switch.component";
import { useActivity } from "../hooks/use-activity.hook";
import { useAlertsStopped } from "../hooks/use-alerts-stopped.hook";
import { useApiResult } from "../hooks/use-api-result.hook";
import { useAuth } from "../hooks/use-auth.hook";
import { useCurrentSettings } from "../hooks/use-current-settings.hook";
import { useEnemyAlerts } from "../hooks/use-enemy-alerts.hook";
import { useFeedFilter } from "../hooks/use-feed-filter.hook";
import { useFollowPlayer } from "../hooks/use-follow-player.hook";
import { useGameClient } from "../hooks/use-game-client.hook";
import { useIntelReports } from "../hooks/use-intel-reports.hook";
import { useMapReports } from "../hooks/use-map-reports.hook";
import { useGangs } from "../hooks/use-gangs.hook";
import { useOwnWindow } from "../hooks/use-own-window.hook";
import { useJumpBridges } from "../hooks/use-jump-bridges.hook";
import { useKillReports } from "../hooks/use-kill-reports.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { usePlayerLocation } from "../hooks/use-player-location.hook";
import { useSoundLocked } from "../hooks/use-sound-locked.hook";
import { useSovereignty } from "../hooks/use-sovereignty.hook";
import { useUniverse } from "../hooks/use-universe.hook";
import { AccountStatus } from "../molecules/account-status.component";
import { AlertStack } from "../molecules/alert-stack.component";
import { AlertsStoppedNotice } from "../molecules/alerts-stopped-notice.component";
import { CommandNotices } from "../molecules/command-notices.component";
import { IntelLogStatus } from "../molecules/intel-log-status.component";
import { MapSearch } from "../molecules/map-search.component";
import { useAlertTools } from "../providers/alerts.provider";
import { useIntelLogsFor } from "../providers/intel-logs.provider";
import { LocalAnalysis } from "../organisms/local-analysis.component";
import { ReportFeed } from "../organisms/report-feed.component";
import { SystemDock } from "../organisms/system-dock.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import { SplitViewTemplate } from "../templates/split-view.template";
import styles from "./app.module.scss";

export type AppPageName = "intel" | "capsuleers";

function show(page: AppPageName) {
  window.location.hash = PAGE_HASH[page];
}

interface AppPageProps {
  /** The one of the two that is shown. */
  readonly page: AppPageName;
  /** Whether a paste is taken as the Local list: not under the about page or the settings. */
  readonly pasteEnabled: boolean;
}

/**
 * The two pages under one header. Intel: the whole universe, below it the dock of the selected
 * system, beside them the feed of enemy reports. Capsuleers: the analysis of the Local list. Both
 * stay mounted, and the alerts sound and show on both. The header has the menu, the EVE Online
 * login and the link to the about page; the system search is one of the map's buttons.
 */
export function AppPage({ page, pasteEnabled }: AppPageProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  // The selected system, ringed on the map (a click, a search pick or following); null for none.
  const [selected, setSelected] = useState<number | null>(null);
  // A search pick centres the map on the system (a new object each time, so the same one again too).
  const [found, setFound] = useState<{ id: number } | null>(null);
  // How system dots on the universe map are coloured: security band by default, or sovereignty.
  const [colorMode, setColorMode] = useState<MapColorMode>("security");

  // The server trims and collapses spaces too; doing it here keeps one request per search.
  // A search needs no retry counter: changing the text changes the key, and going back loads again.
  const query = text.trim().replace(/\s+/g, " ");
  const search = useApiResult(query.length >= SYSTEM_SEARCH_MIN_LENGTH ? query : null, (api) =>
    api.searchSystems(query),
  );
  const universe = useUniverse();
  const auth = useAuth();
  const session = auth.state.status === "ok" ? auth.state.value.session : null;
  const characterId = session?.characterId ?? null;
  // The logged-in character's Ansiblex jump bridges, drawn on the map; none while logged out.
  const jumpBridges = useJumpBridges(characterId);
  // The intel logs are sent while logged in, whatever page is shown.
  useIntelLogsFor(characterId);
  // The feed's own window, while it is detached from the panel (ADR 0016).
  const {
    window: feedWindow,
    open: openWindow,
    close: closeFeedWindow,
  } = useOwnWindow(t("feed.window.title"));
  const { settings } = useCurrentSettings(characterId);
  // Enemy alerts: their sound, and the timer that keeps the polls going behind the game.
  const { timer, sound } = useAlertTools();
  const soundOn = settings?.alertSound ?? true;
  const hiddenTimer = characterId !== null && soundOn ? timer : null;
  // Where the character is (asked again and again while logged in).
  const player = usePlayerLocation(characterId, feedWindow, hiddenTimer);
  // Nothing can alert until a new login: then nothing is asked for behind the game, and there is
  // no sound to enable.
  const noAlerts = player.status === "sessionEnded" || player.status === "scopeMissing";
  const background = noAlerts ? null : hiddenTimer;
  const soundLocked = useSoundLocked(sound, characterId !== null && soundOn && !noAlerts);
  const stopped = useAlertsStopped(
    { characterId, player, loggingOut: auth.loggingOut },
    soundOn ? sound : null,
  );
  // Who was seen where lately, without the character's friends: the map's markers and the feed.
  const reportMinutes = settings?.reportMinutes ?? REPORT_MINUTES_DEFAULT;
  const killReports = useKillReports(characterId, feedWindow, reportMinutes, background);
  // What the character's intel channels said, merged in (none while logged out).
  const intel = useIntelReports(characterId, feedWindow, reportMinutes, background);
  const mapReports = useMapReports(killReports, intel);
  const { reports, records, now, complete, contactsMissing } = mapReports;
  // Whether the map follows the character.
  const [following, setFollowing] = useFollowPlayer();
  // Here, not in the feed, so that they stay when it moves between the panel and its window.
  const [feedFilter, setFeedFilter] = useFeedFilter();
  // Whether the dock of the selected system is open: the user's picks open it, its button closes
  // it. Following only changes what an open dock shows.
  const [dockOpen, setDockOpen] = useState(false);
  // While following, the character's system becomes the selected one: when first located, when it
  // changes and when following is switched on. A click or a search pick stands until the next of
  // these. Set while rendering, not in an effect (react.dev: "You might not need an effect").
  const followedId = following && player.status === "located" ? player.systemId : null;
  const [lastFollowed, setLastFollowed] = useState<number | null>(null);
  if (followedId !== lastFollowed) {
    setLastFollowed(followedId);
    if (followedId !== null) setSelected(followedId);
  }
  // Who is marked on the map: for now only the logged-in character.
  const character =
    session !== null ? { id: session.characterId, name: session.characterName } : null;
  const pilots =
    character !== null && player.status === "located"
      ? [{ characterId: character.id, name: character.name, systemId: player.systemId }]
      : undefined;
  // The system menu's commands to the character's game, and what came of them.
  const game = useGameClient(character);
  // Sovereignty standing relations: loaded for the sovereignty mode and the dock, refreshed when
  // login changes.
  const sovereignty = useSovereignty(colorMode === "sovereignty" || dockOpen, characterId);
  // Per-system activity statistics: loaded only in activity mode.
  const activity = useActivity(colorMode === "activity");
  // Active gangs: loaded ONLY in threats mode so default Security mode makes zero threat requests.
  const gangs = useGangs(colorMode === "threats", characterId);
  const modeStatus =
    colorMode === "sovereignty"
      ? sovereignty.status
      : colorMode === "activity"
        ? activity.status
        : colorMode === "threats"
          ? gangs.status
          : "idle";
  const loginFailed = useLoginFailed();
  const systemsById = useMemo(
    () =>
      universe.status === "ok"
        ? new Map(universe.value.systems.map((system) => [system.id, system]))
        : null,
    [universe],
  );
  // The jumps from where the character is; null while that is not known.
  const playerId = player.status === "located" ? player.systemId : null;
  const reachable = useMemo(
    () =>
      universe.status === "ok" && playerId !== null
        ? jumpDistances(universe.value.stargates, playerId)
        : null,
    [universe, playerId],
  );
  // Only itself reachable: a system without stargates (J-space), from where nothing can be counted.
  const noGates = reachable?.size === 1;
  const distances = noGates ? null : reachable;
  // Also in J-space, where only the character's own system can be counted.
  const alerts = useEnemyAlerts(
    mapReports,
    { characterId, distances: reachable, maxJumps: settings?.alertJumps ?? ALERT_JUMPS_DEFAULT },
    soundOn ? sound : null,
  );
  const selectedSystem = useMemo(() => {
    if (universe.status !== "ok") return null;
    const { systems, regions } = universe.value;
    const system = systems.find(({ id }) => id === selected);
    if (system === undefined) return null;
    return {
      ...system,
      regionName: regions.find(({ id }) => id === system.regionId)?.name ?? null,
    };
  }, [universe, selected]);
  // Who holds the selected system, as far as known: nothing when unheld or not loaded.
  const relation =
    sovereignty.status === "ok" && selected !== null
      ? sovereignty.relations.get(selected)
      : undefined;
  const held =
    sovereignty.status === "ok" && relation !== undefined
      ? sovereignty.personalized
        ? relation
        : "claimed"
      : null;
  // One message at a time, below the header: a failed login (from the address), a failed log out,
  // or a search pick in J-space.
  const [notice, setNotice] = useState<
    "auth.failed" | "auth.logoutFailed" | "search.wormhole" | "feed.window.blocked" | null
  >(loginFailed ? "auth.failed" : null);
  // Where the focus goes when the message closes (its button goes away with it).
  const title = useRef<HTMLHeadingElement>(null);

  // Selects a system and centres the map on it (a search pick or a row of the feed).
  const goTo = useCallback((system: Pick<UniverseSystem, "id" | "securityBand">) => {
    if (system.securityBand === "wormhole") {
      // J-space is not on the universe map: say so, and leave no ring on another system.
      setSelected(null);
      setFound(null);
      setNotice("search.wormhole");
      return;
    }
    show("intel");
    setSelected(system.id);
    setFound({ id: system.id });
    setDockOpen(true);
    setNotice((previous) => (previous === "search.wormhole" ? null : previous));
  }, []);
  // Kept the same over renders, so that the feed is not drawn again with each one.
  const openFromFeed = useCallback(
    (id: number) => {
      const system = systemsById?.get(id);
      if (system !== undefined) goTo(system);
    },
    [systemsById, goTo],
  );
  const detachFeed = useCallback(() => {
    setNotice(null);
    void openWindow().then((opened) => {
      if (!opened) setNotice("feed.window.blocked");
    });
  }, [openWindow]);
  // In the page and, when open, in the feed's window.
  const alertStack = (
    <AlertStack
      alerts={alerts.alerts}
      systems={systemsById}
      distances={reachable}
      contactsMissing={contactsMissing}
      onOpen={openFromFeed}
      onDismiss={alerts.dismiss}
    />
  );
  // One feed, in the panel or in its own window.
  const feed = (
    <ReportFeed
      reports={mapReports}
      systems={systemsById}
      distances={distances}
      noGates={noGates}
      onOpen={openFromFeed}
      filter={feedFilter}
      onFilterChange={setFeedFilter}
      onDetach={feedWindow === null ? detachFeed : undefined}
    />
  );

  return (
    <AppShellTemplate
      header={
        <>
          <h1 ref={title} className={styles.title} tabIndex={-1}>
            {t("app.title")}
          </h1>
          <nav className={styles.nav} aria-label={t("app.nav.label")}>
            {(["intel", "capsuleers"] as const).map((name) => (
              <a
                key={name}
                href={PAGE_HASH[name]}
                aria-current={name === page ? "page" : undefined}
              >
                {t(`app.nav.${name}`)}
              </a>
            ))}
          </nav>
          <div className={styles.end}>
            {/* Only once the settings are read: a muted pilot is not asked. */}
            {soundLocked && settings !== null && (
              <button
                type="button"
                className={styles.unheard}
                onClick={() => {
                  sound.unlock();
                }}
              >
                {t("alert.soundOff")}
              </button>
            )}
            {characterId !== null && <IntelLogStatus />}
            <AccountStatus
              state={auth.state}
              loggingOut={auth.loggingOut}
              onLogOut={async () => {
                setNotice(null);
                const ok = await auth.logOut();
                if (!ok) setNotice("auth.logoutFailed");
                return ok;
              }}
            />
            {/* The CCP notice is on the about page; the EVE Developer License wants it kept (7.1). */}
            <a className={styles.link} href={PAGE_HASH.about}>
              {t("app.about")}
            </a>
          </div>
          <div className={styles.alerts}>{alertStack}</div>
          {notice !== null && (
            <DismissibleNotice
              message={t(notice)}
              onDismiss={() => {
                setNotice(null);
                title.current?.focus();
              }}
            />
          )}
        </>
      }
      flush
    >
      <div className={styles.page} hidden={page !== "intel"}>
        <SplitViewTemplate
          separatorLabel={t("panel.resize")}
          dockSeparatorLabel={t("system.resize")}
          panelLabel={t("panel.label")}
          main={
            <UniverseMap
              universe={universe}
              jumpBridges={jumpBridges}
              reports={reports}
              killRecords={records}
              reportMinutes={reportMinutes}
              now={now}
              reportsComplete={complete}
              contactsMissing={contactsMissing}
              colorMode={colorMode}
              onColorModeChange={setColorMode}
              sovereigntyRelations={sovereignty.relations}
              activityBySystemId={activity.bySystemId}
              gangs={gangs.gangs}
              modeStatus={modeStatus}
              selected={selected}
              centreOn={found}
              // The keyboard path to a system on the map.
              search={
                <MapSearch
                  text={text}
                  onTextChange={setText}
                  result={search}
                  onPick={goTo}
                  // Only while Intel is what is read: not under the about page or the settings.
                  shortcut={pasteEnabled && page === "intel"}
                />
              }
              menu={game.menu}
              player={player}
              {...(pilots && { pilots })}
              following={following}
              onFollowingChange={setFollowing}
              onPick={(id) => {
                // The ring moves to the clicked system; the zoom and pan stay where they are.
                setSelected(id);
                setDockOpen(true);
                setNotice((previous) => (previous === "search.wormhole" ? null : previous));
              }}
            />
          }
          {...(dockOpen &&
            selectedSystem !== null && {
              dock: (
                <SystemDock
                  // A new system starts at the top of its list.
                  // Also by who looks: the standings in the list are theirs.
                  key={`${String(characterId)}:${String(selectedSystem.id)}`}
                  loggedIn={characterId !== null}
                  system={selectedSystem}
                  jumps={distances?.get(selectedSystem.id) ?? null}
                  sovereignty={held}
                  menu={game.menu}
                  onClose={() => {
                    setDockOpen(false);
                    title.current?.focus();
                  }}
                />
              ),
            })}
          panel={
            <>
              {feedWindow === null ? (
                feed
              ) : (
                <div className={styles.detached}>
                  <p>{t("feed.window.detached")}</p>
                  <button type="button" onClick={closeFeedWindow}>
                    {t("feed.window.close")}
                  </button>
                </div>
              )}
              {/* A portal keeps the same React tree: texts, data and clicks work as in the panel. */}
              {feedWindow !== null &&
                createPortal(
                  <>
                    <div className={styles.popup}>
                      {stopped.reason !== null && (
                        // Without the link: this small window cannot be taken to the login.
                        <AlertsStoppedNotice reason={stopped.reason} onDismiss={stopped.dismiss} />
                      )}
                      {alertStack}
                    </div>
                    <div className={styles.window}>{feed}</div>
                  </>,
                  feedWindow.document.body,
                )}
            </>
          }
        />
      </div>
      <div className={styles.page} hidden={page !== "capsuleers"}>
        {/* A result holds what this login may see, so it does not outlive it. */}
        <LocalAnalysis
          key={characterId ?? "loggedOut"}
          listening={pasteEnabled}
          onPaste={() => {
            show("capsuleers");
          }}
        />
      </div>
      <div className={styles.commands}>
        <CommandNotices notices={game.notices} onDismiss={game.dismiss} />
      </div>
      {/* Outside the page, so that it also shows over the about page, which hides this one. */}
      {stopped.reason !== null &&
        createPortal(
          <div className={styles.stopped}>
            <AlertsStoppedNotice reason={stopped.reason} onDismiss={stopped.dismiss} withLogin />
          </div>,
          document.body,
        )}
    </AppShellTemplate>
  );
}
