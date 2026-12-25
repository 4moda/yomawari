import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ALERT_JUMPS_DEFAULT, REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import type { UniverseSystem } from "@yomawari/shared/universe";
import { jumpDistances } from "../../domain/jump-distance.service";
import { searchSystems } from "../../domain/system-search.service";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { WarningNote } from "../atoms/warning-note.component";
import { useAlertsStopped } from "../hooks/use-alerts-stopped.hook";
import { activeSession, type Auth } from "../hooks/use-auth.hook";
import { useChangeSettings } from "../hooks/use-change-settings.hook";
import { useCurrentSettings } from "../hooks/use-current-settings.hook";
import { useEnemyAlerts } from "../hooks/use-enemy-alerts.hook";
import { useFeedFilter } from "../hooks/use-feed-filter.hook";
import { useFollowPlayer } from "../hooks/use-follow-player.hook";
import { useGameClient } from "../hooks/use-game-client.hook";
import { useIntelReports } from "../hooks/use-intel-reports.hook";
import { useMapReports } from "../hooks/use-map-reports.hook";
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
import { FirstTimeGuide } from "../molecules/first-time-guide.component";
import { IntelResumeBubble } from "../molecules/intel-resume-bubble.component";
import { Notice } from "../molecules/notice.component";
import { VolumeControl } from "../molecules/volume-control.component";
import { MapSearch } from "../molecules/map-search.component";
import { useAnalytics } from "../providers/analytics.provider";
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

interface AppPageProps {
  /** Whether the map shortcuts are enabled. */
  readonly pasteEnabled: boolean;
  readonly intelSessionKey?: string | null;
  readonly auth: Auth;
  readonly loginFailed: boolean;
}

/**
 * The universe map, the selected system and the feed of enemy reports. The header has the EVE Online
 * login; the system search and the location refresh are among the map's buttons.
 */
export function AppPage({ pasteEnabled, auth, loginFailed, intelSessionKey }: AppPageProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  // The system the user chose, ringed on the map and shown in the dock; null for none. Never the
  // followed location: the dock fetches the system's kills, which would tell the server where the
  // character is, also when only the Local log knows it.
  const [selected, setSelected] = useState<number | null>(null);
  // A search pick centres the map on the system (a new object each time, so the same one again too).
  const [found, setFound] = useState<{ id: number } | null>(null);

  const universe = useUniverse();
  const matches = useMemo(
    () => searchSystems(universe.status === "ok" ? universe.value.systems : [], text),
    [universe, text],
  );
  const session = activeSession(auth.state);
  const characterId = session?.characterId ?? null;
  // The logged-in character's Ansiblex jump bridges, drawn on the map; none while logged out.
  const jumpBridges = useJumpBridges(characterId);
  // The feed's own window, while it is detached from the panel (ADR 0016).
  const {
    window: feedWindow,
    open: openWindow,
    close: closeFeedWindow,
  } = useOwnWindow(t("feed.window.title"));
  const { settings } = useCurrentSettings();
  // Enemy alerts: their sound, and the timer that keeps the polls going behind the game.
  const { timer, sound } = useAlertTools();
  const { pending, change } = useChangeSettings();
  const soundOn = pending.alertSound ?? settings?.alertSound ?? true;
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
  // What is wrong is marked in the header on the icon where it can be put right: the portrait for
  // what needs a new login, the settings for the rest.
  const intelProblem = logs.report?.problem ?? null;
  const loginWarning =
    player.status === "sessionEnded"
      ? t("auth.sessionEnded")
      : player.status === "scopeMissing"
        ? t("location.scopeMissing")
        : intelProblem === "loggedOut"
          ? t("intelLogs.problem.loggedOut")
          : null;
  const intelStopped =
    logs.folder !== null &&
    player.status !== "sessionEnded" &&
    (logs.needsPermission || location.permissionDenied);
  const settingsWarning = intelStopped
    ? t("intelLogs.stopped")
    : intelProblem !== null && intelProblem !== "loggedOut" && player.status !== "sessionEnded"
      ? t(`intelLogs.problem.${intelProblem}`)
      : null;
  const fromLocal = player.status === "located" && player.source === "local";
  // Nothing can alert until a new login: then nothing is asked for behind the game, and there is
  // no sound to enable.
  const noAlerts = player.status === "sessionEnded" || player.status === "scopeMissing";
  const background = noAlerts ? null : hiddenTimer;
  const soundLocked = useSoundLocked(sound, soundOn && player.status === "located");
  const stopped = useAlertsStopped(
    characterId !== null && !auth.loggingOut && player.status === "sessionEnded",
    soundOn ? sound : null,
  );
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
  const { reports, records, now, complete, contactsMissing, contactsLoading } = mapReports;
  // Whether the map follows the character.
  const [following, setFollowing] = useFollowPlayer();
  // Here, not in the feed, so that they stay when it moves between the panel and its window.
  const [feedFilter, setFeedFilter] = useFeedFilter();
  // Whether the dock of the selected system is open: the user's picks open it, its button closes
  // it.
  const [dockOpen, setDockOpen] = useState(false);
  // Who is marked on the map: for now only the logged-in character.
  const character =
    session !== null ? { id: session.characterId, name: session.characterName } : null;
  const pilots =
    character !== null && player.status === "located"
      ? [{ characterId: character.id, name: character.name, systemId: player.systemId }]
      : undefined;
  // The system menu's commands to the character's game, and what came of them.
  const game = useGameClient(character);
  // Who holds which system, for the dock: loaded while it is open, again when the login changes.
  const sovereignty = useSovereignty(dockOpen, characterId);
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
      located: player.status === "located",
      maxJumps: settings?.alertJumps ?? ALERT_JUMPS_DEFAULT,
    },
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
  const relation = selected !== null ? sovereignty?.relations.get(selected) : undefined;
  const held =
    sovereignty !== null && relation !== undefined
      ? sovereignty.personalized
        ? relation
        : "claimed"
      : null;
  // One message at a time, below the header: a failed login (from the address), a failed log out,
  // or a search pick in J-space.
  const [notice, setNotice] = useState<
    | "auth.failed"
    | "auth.logoutFailed"
    | "search.wormhole"
    | "feed.window.blocked"
    | "alert.soundNotSaved"
    | null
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
  const analytics = useAnalytics();
  const detachFeed = useCallback(() => {
    setNotice(null);
    void openWindow().then((opened) => {
      if (opened) analytics?.count("open_feed_window");
      else setNotice("feed.window.blocked");
    });
  }, [analytics, openWindow]);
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
          <Heading as="h1" size="title" ref={title} tabIndex={-1}>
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
          </Heading>
          <div className={styles.end}>
            <AccountStatus
              state={auth.state}
              loggingOut={auth.loggingOut}
              {...(auth.rosterApi ? { rosterApi: auth.rosterApi } : {})}
              loginWarning={loginWarning}
              settingsWarning={settingsWarning}
              settingsBubble={
                intelStopped ? (
                  <IntelResumeBubble />
                ) : (
                  settings !== null &&
                  player.status !== "sessionEnded" && (
                    <FirstTimeGuide channels={settings.intelChannels} />
                  )
                )
              }
              onLogOut={async () => {
                setNotice(null);
                const ok = await auth.logOut();
                if (!ok) setNotice("auth.logoutFailed");
                return ok;
              }}
            >
              {settings !== null && (
                <VolumeControl
                  sound={sound}
                  on={soundOn}
                  onChange={(on) => {
                    void change({ alertSound: on }).then((result) => {
                      if (result?.kind === "error") setNotice("alert.soundNotSaved");
                    });
                  }}
                  locked={soundLocked}
                />
              )}
            </AccountStatus>
          </div>
          <div className={styles.alerts}>{alertStack}</div>
          {notice !== null && (
            <div className={styles.notice}>
              <Notice
                tone="danger"
                onDismiss={() => {
                  setNotice(null);
                  title.current?.focus();
                }}
              >
                {t(notice)}
              </Notice>
            </div>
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
              contactsMissing={contactsMissing && !contactsLoading}
              warnings={
                <>
                  {killReports.staleSince !== null && (
                    <WarningNote>
                      {t("feed.outOfDate", { time: killReports.staleSince })}
                    </WarningNote>
                  )}
                </>
              }
              selected={selected}
              centreOn={found}
              // The keyboard path to a system on the map.
              search={
                <MapSearch
                  text={text}
                  onTextChange={setText}
                  matches={matches}
                  status={universe.status}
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
              // Not while the Local log, read all the time, gives the location, nor without a login
              // that allows asking for it.
              onRefreshLocation={
                characterId === null || auth.loggingOut || fromLocal || noAlerts
                  ? undefined
                  : location.refresh
              }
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
                  key={`${String(characterId)}:${session?.createdAt ?? ""}:${String(auth.loggingOut)}:${String(selectedSystem.id)}`}
                  liveKills={killReports.systemKills}
                  clockOffset={killReports.clockOffset}
                  loggedIn={characterId !== null}
                  contactsLoading={contactsLoading}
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
                  <Text tone="muted">{t("feed.window.detached")}</Text>
                  <Button onClick={closeFeedWindow}>{t("feed.window.close")}</Button>
                </div>
              )}
              {/* A portal keeps the same React tree: texts, data and clicks work as in the panel. */}
              {feedWindow !== null &&
                createPortal(
                  <>
                    <div className={styles.popup}>
                      {stopped.shown && (
                        // Without the link: this small window cannot be taken to the login.
                        <AlertsStoppedNotice onDismiss={stopped.dismiss} />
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
      {stopped.shown &&
        createPortal(
          <div className={styles.stopped}>
            <AlertsStoppedNotice onDismiss={stopped.dismiss} withLogin />
          </div>,
          document.body,
        )}
    </AppShellTemplate>
  );
}
