import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { activeSession, type Auth } from "../hooks/use-auth.hook";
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
import { useIntelLogs } from "../providers/intel-logs.provider";
import { ReportFeed } from "../organisms/report-feed.component";
import { SystemDock } from "../organisms/system-dock.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import { SplitViewTemplate } from "../templates/split-view.template";
import { HomeLink } from "../atoms/home-link.component";
import styles from "./app.module.scss";

export type AppPageName = "intel";

function show(page: AppPageName) {
  window.location.hash = PAGE_HASH[page];
}

function LocationAge({ observedAt }: { readonly observedAt: number }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 10_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const minutes = Math.max(0, Math.floor((now - observedAt) / 60_000));
  return <span data-testid="location-age">{t("playerLocation.age", { count: minutes })}</span>;
}

interface AppPageProps {
  /** Whether the map shortcuts are enabled. */
  readonly pasteEnabled: boolean;
  readonly jumpBridgeRevision?: number;
  readonly intelSessionKey?: string | null;
  readonly auth: Auth;
  readonly loginFailed: boolean;
}

/**
 * The universe map, the selected system and the feed of enemy reports. The header has the EVE Online
 * login and the link to the about page; the system search is one of the map's buttons.
 */
export function AppPage({
  pasteEnabled,
  auth,
  loginFailed,
  jumpBridgeRevision,
  intelSessionKey,
}: AppPageProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  // The selected system, ringed on the map (a click, a search pick or following); null for none.
  const [selection, setSelection] = useState<{ id: number; fromLocal: boolean } | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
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
  const session = activeSession(auth.state);
  const characterId = session?.characterId ?? null;
  // The logged-in character's Ansiblex jump bridges, drawn on the map; none while logged out.
  const jumpBridges = useJumpBridges(characterId, jumpBridgeRevision);
  // The feed's own window, while it is detached from the panel (ADR 0016).
  const {
    window: feedWindow,
    open: openWindow,
    close: closeFeedWindow,
  } = useOwnWindow(t("feed.window.title"));
  const { settings } = useCurrentSettings();
  // Enemy alerts: their sound, and the timer that keeps the polls going behind the game.
  const { timer, sound } = useAlertTools();
  const soundOn = settings?.alertSound ?? true;
  const hiddenTimer = characterId !== null && soundOn ? timer : null;
  const logs = useIntelLogs();
  const systemsByName = useMemo(
    () =>
      universe.status === "ok"
        ? new Map(universe.value.systems.map(({ name, id }) => [name, id]))
        : null,
    [universe],
  );
  const location = usePlayerLocation({
    characterId: auth.loggingOut ? null : characterId,
    sessionStartedAt: session?.createdAt,
    folder: logs.folder,
    needsPermission: logs.needsPermission,
    ready: logs.folderReady && (logs.folder === null || universe.status !== "loading"),
    systems: systemsByName,
    ownWindow: feedWindow,
    background: hiddenTimer,
  });
  const player = location.location;
  const localAlerts = player.status === "located" && player.source === "local";
  const selected = selection?.fromLocal && !localAlerts ? picked : (selection?.id ?? null);
  // Nothing can alert until a new login: then nothing is asked for behind the game, and there is
  // no sound to enable.
  const noAlerts = player.status === "sessionEnded" || player.status === "scopeMissing";
  const background = noAlerts ? null : hiddenTimer;
  const soundLocked = useSoundLocked(sound, soundOn && localAlerts);
  const stopped = useAlertsStopped({ characterId, player, loggingOut: auth.loggingOut }, null);
  // Who was seen where lately, without the character's friends: the map's markers and the feed.
  const reportMinutes = settings?.reportMinutes ?? REPORT_MINUTES_DEFAULT;
  const killReports = useKillReports(
    auth.loggingOut ? null : session,
    reportMinutes,
    intelSessionKey,
  );
  // What the character's intel channels said, merged in (none while logged out).
  const intel = useIntelReports(
    characterId,
    feedWindow,
    reportMinutes,
    background,
    intelSessionKey,
  );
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
  const [lastFollowed, setLastFollowed] = useState({ id: followedId, local: localAlerts });
  if (followedId !== lastFollowed.id || localAlerts !== lastFollowed.local) {
    setLastFollowed({ id: followedId, local: localAlerts });
    if (followedId !== null) setSelection({ id: followedId, fromLocal: localAlerts });
    else if (
      selection?.fromLocal ||
      (player.status !== "located" && selected === lastFollowed.id)
    ) {
      setSelection(picked === null ? null : { id: picked, fromLocal: false });
    }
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
    {
      characterId: auth.loggingOut ? null : characterId,
      sessionStartedAt: session?.createdAt,
      ...(intel === null ? {} : { observedIntel: intel.lines }),
      distances: reachable,
      locationSource: player.status === "located" ? player.source : "unavailable",
      maxJumps: settings?.alertJumps ?? ALERT_JUMPS_DEFAULT,
    },
    soundOn && localAlerts ? sound : null,
  );
  // Updating the dock fetches system history. A Local move only updates the map.
  const dockSystemId = selection?.fromLocal ? picked : selected;
  const selectedSystem = useMemo(() => {
    if (universe.status !== "ok") return null;
    const { systems, regions } = universe.value;
    const system = systems.find(({ id }) => id === dockSystemId);
    if (system === undefined) return null;
    return {
      ...system,
      regionName: regions.find(({ id }) => id === system.regionId)?.name ?? null,
    };
  }, [universe, dockSystemId]);
  // Who holds the selected system, as far as known: nothing when unheld or not loaded.
  const relation =
    sovereignty.status === "ok" && dockSystemId !== null
      ? sovereignty.relations.get(dockSystemId)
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
      setSelection(null);
      setPicked(null);
      setFound(null);
      setNotice("search.wormhole");
      return;
    }
    show("intel");
    setSelection({ id: system.id, fromLocal: false });
    setPicked(system.id);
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
      distances={location.pending ? undefined : distances}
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
            <HomeLink>
              <img
                className={styles.brand}
                src={`${import.meta.env.BASE_URL}assets/intel-deck.svg`}
                width={22}
                height={22}
                alt=""
                aria-hidden="true"
              />
              {t("app.title")}
            </HomeLink>
          </h1>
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
            {characterId !== null && !auth.loggingOut && (
              <div className={styles.location} title={t("playerLocation.help")}>
                {player.status === "located" ? (
                  <span>
                    {t(`playerLocation.${player.source}`)}{" "}
                    <LocationAge observedAt={player.observedAt} />
                  </span>
                ) : (
                  <span>{t("playerLocation.unavailable")}</span>
                )}
                {location.permissionDenied && <span> {t("playerLocation.permission")}</span>}
                {!localAlerts &&
                  player.status !== "sessionEnded" &&
                  player.status !== "scopeMissing" && (
                    <button type="button" onClick={location.refresh}>
                      {t("playerLocation.refresh")}
                    </button>
                  )}
              </div>
            )}
            {characterId !== null && (
              <IntelLogStatus permissionRequired={location.permissionDenied} />
            )}
            <AccountStatus
              state={auth.state}
              loggingOut={auth.loggingOut}
              {...(auth.rosterApi ? { rosterApi: auth.rosterApi } : {})}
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
      <div className={styles.page}>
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
                  shortcut={pasteEnabled}
                />
              }
              menu={game.menu}
              player={player}
              {...(pilots && { pilots })}
              following={following}
              onFollowingChange={setFollowing}
              onPick={(id) => {
                // The ring moves to the clicked system; the zoom and pan stay where they are.
                setSelection({ id, fromLocal: false });
                setPicked(id);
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
                  key={`${String(characterId)}:${session?.createdAt ?? ""}:${String(auth.loggingOut)}:${String(selectedSystem.id)}`}
                  liveKills={killReports.systemKills}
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
