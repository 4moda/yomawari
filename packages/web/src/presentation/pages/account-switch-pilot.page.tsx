import type { AuthSession } from "@yomawari/shared/auth";
import { REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import {
  UNIVERSE_FORMAT_VERSION,
  type UniverseFile,
  type UniverseSystem,
} from "@yomawari/shared/universe";
import type { LatestSnapshotSource } from "../../application/latest-snapshot.port";
import type { KillRecord } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { rosterAnsiblex } from "../../domain/roster-ansiblex.service";
import { jumpDistances } from "../../domain/jump-distance.service";
import type { AuthApi } from "../../application/auth-api.port";
import type { Auth } from "../hooks/use-auth.hook";
import { useOnlineRosterLocations } from "../hooks/use-online-roster-locations.hook";
import type { Pilot } from "../atoms/pilot-marker.component";
import { useFeedFilter } from "../hooks/use-feed-filter.hook";
import { usePilotLocation, type PilotLocation } from "../hooks/use-pilot-location.hook";
import { useUniverse, type UniverseState } from "../hooks/use-universe.hook";
import { SharedSettingsPreview } from "../molecules/shared-settings-preview.component";
import { AutoAnsiblexPreview } from "../organisms/auto-ansiblex-preview.component";
import type { AutoAnsiblexStatus } from "../hooks/use-auto-ansiblex.hook";
import { AnsiblexSettingsPanel } from "../organisms/ansiblex-settings.component";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";
import { AccountStatus } from "../molecules/account-status.component";
import { LocalLatestSnapshot } from "../organisms/local-latest-snapshot.component";
import { RosterLatestFeed } from "../organisms/roster-latest-feed.component";
import {
  RosterIntelPreview,
  type RosterIntelMirror,
} from "../organisms/roster-intel-preview.component";
import { ReportFeed } from "../organisms/report-feed.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./account-switch-pilot.module.scss";

const PILOT_FEED_KEY = "yomawari.local-switch-preview.feed-filter";

/** Explicit local account preview; it never mounts the ordinary app data flow. */
export function AccountSwitchPilotPage({
  auth,
  session,
  generation,
  latestSnapshotSource,
  autoAnsiblex,
}: {
  readonly auth: Auth;
  readonly session: AuthSession;
  readonly generation: number;
  readonly latestSnapshotSource: LatestSnapshotSource | undefined;
  readonly autoAnsiblex?: AutoAnsiblexStatus | undefined;
}) {
  const { t } = useTranslation();
  const [pendingFor, setPendingFor] = useState<number | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const pending = pendingFor === generation;
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [intelMirror, setIntelMirror] = useState<RosterIntelMirror | null>(null);
  const updateIntelMirror = useCallback((next: RosterIntelMirror | null) => {
    setIntelMirror((previous) =>
      previous?.ownerHidden === next?.ownerHidden &&
      previous?.rows.length === next?.rows.length &&
      previous?.rows.every((row, index) => {
        const item = next?.rows[index];
        return item?.eventId === row.eventId && item.text === row.text;
      })
        ? previous
        : next,
    );
  }, []);
  const me = auth.state.status === "ok" ? auth.state.value : null;
  const sharedSettings = me?.sharedSettingsAvailable === true;
  const characterAnsiblex = me?.characterAnsiblexAvailable === true;
  const staticUniverseMap = me?.staticUniverseMapAvailable === true;
  const latestSnapshot = me?.latestSnapshotAvailable === true;
  const onlineRoster = staticUniverseMap && me.onlineRosterLocationsAvailable === true;
  const browserIntel = onlineRoster && me.browserIntelAvailable === true;
  const rosterLocations = useOnlineRosterLocations(
    auth.rosterApi,
    onlineRoster && !uncertain && !auth.loggingOut,
    session.createdAt,
    session.expiresAt,
  );
  const onlineCharacterIds = useMemo(
    () => new Set(rosterLocations.map(({ characterId }) => characterId)),
    [rosterLocations],
  );
  const rosterPilots = useMemo(
    () =>
      onlineRoster
        ? rosterLocations.map(({ characterId, characterName, systemId }) => ({
            characterId,
            systemId,
            name: characterName ?? t("auth.unnamedCharacter", { id: characterId }),
          }))
        : undefined,
    [onlineRoster, rosterLocations, t],
  );
  const rosterBridges = useMemo(
    () => (onlineRoster && characterAnsiblex ? rosterAnsiblex(rosterLocations) : undefined),
    [onlineRoster, characterAnsiblex, rosterLocations],
  );
  const { location, selectionVerified, verifiedEpoch } = usePilotLocation(
    session,
    generation,
    pending || auth.loggingOut,
    auth.rosterApi,
    {
      sharedSettings,
      characterAnsiblex,
      staticUniverseMap,
      latestSnapshot,
      onlineRoster,
      browserIntel,
    },
  );
  return (
    <AppShellTemplate
      header={
        <>
          <h1>{t("auth.switchPilotTitle")}</h1>
          <AccountStatus
            state={auth.state}
            {...(auth.rosterApi ? { rosterApi: auth.rosterApi } : {})}
            switchPilot={{
              generation,
              onStarting: () => {
                setPendingFor(generation);
              },
              ...(onlineRoster && auth.verifyOnlineRosterSelection
                ? {
                    verifySelection: auth.verifyOnlineRosterSelection,
                    focusAfterSelection: pendingFor !== null && pendingFor < generation,
                    onUncertain: () => {
                      setUncertain(true);
                    },
                  }
                : {}),
            }}
            loggingOut={auth.loggingOut || pending}
            onLogOut={async () => {
              const ok = await auth.logOut();
              if (!ok) setLogoutFailed(true);
              return ok;
            }}
          />
        </>
      }
    >
      {logoutFailed && <p role="alert">{t("auth.logoutFailed")}</p>}
      {staticUniverseMap ? (
        <StaticUniversePreview
          intelMirror={browserIntel && !uncertain && !auth.loggingOut ? intelMirror : null}
          session={session}
          generation={generation}
          rosterPilots={rosterPilots}
          rosterBridges={rosterBridges}
          characterFeedApi={onlineRoster && latestSnapshot ? auth.rosterApi : undefined}
          feedSuspended={pending || uncertain}
          feedLoggingOut={auth.loggingOut}
          suspendFollow={uncertain || auth.loggingOut}
          location={location}
          snapshotSource={latestSnapshot ? latestSnapshotSource : undefined}
          verifiedEpoch={verifiedEpoch}
        />
      ) : (
        <SyntheticMapAndFeed session={session} location={location} />
      )}
      {browserIntel && auth.rosterApi && (
        <RosterIntelPreview
          session={session}
          suspended={uncertain || auth.loggingOut}
          api={auth.rosterApi}
          onlineCharacterIds={onlineCharacterIds}
          onMirror={updateIntelMirror}
        />
      )}
      {selectionVerified && sharedSettings && (
        <SharedSettingsPreview
          key={`settings:${String(generation)}`}
          characterId={session.characterId}
        />
      )}
      {autoAnsiblex === undefined ? (
        selectionVerified &&
        characterAnsiblex && (
          <PilotAnsiblex key={`ansiblex:${String(generation)}`} characterId={session.characterId} />
        )
      ) : (
        <AutoAnsiblexPreview status={autoAnsiblex} />
      )}
    </AppShellTemplate>
  );
}

interface PreviewLocationProps {
  readonly session: AuthSession;
  readonly location: PilotLocation;
}

function StaticUniversePreview({
  intelMirror,
  session,
  location,
  snapshotSource,
  verifiedEpoch,
  rosterPilots,
  rosterBridges,
  characterFeedApi,
  generation,
  feedSuspended,
  feedLoggingOut,
  suspendFollow,
}: PreviewLocationProps & {
  readonly intelMirror: RosterIntelMirror | null;
  readonly snapshotSource: LatestSnapshotSource | undefined;
  readonly verifiedEpoch: number | null;
  readonly characterFeedApi: AuthApi | undefined;
  readonly rosterPilots: readonly Pilot[] | undefined;
  readonly rosterBridges: ReturnType<typeof rosterAnsiblex> | undefined;
  readonly generation: number;
  readonly feedSuspended: boolean;
  readonly feedLoggingOut: boolean;
  readonly suspendFollow: boolean;
}) {
  const { t } = useTranslation();
  const universe = useUniverse();
  const [picked, setPicked] = useState<number | null>(null);
  const system =
    universe.status === "ok" && location.kind === "located"
      ? universe.value.systems.find(({ id }) => id === location.systemId)
      : undefined;
  const known = system !== undefined && location.kind === "located" ? location : null;
  const systemId = known?.systemId ?? null;
  const centreOn = useMemo(
    () => (systemId === null || rosterPilots !== undefined ? null : { id: systemId }),
    [systemId, rosterPilots],
  );
  const [choosingFollow, setChoosingFollow] = useState(false);
  const [follow, setFollow] = useState<Pilot | null>(null);
  const chooserId = useId();
  const followButton = useRef<HTMLButtonElement>(null);
  const followMode = rosterPilots !== undefined;
  const eligible =
    universe.status === "ok"
      ? (rosterPilots ?? []).filter((pilot) =>
          universe.value.systems.some(({ id }) => id === pilot.systemId),
        )
      : [];
  const followingPilot =
    follow === null || suspendFollow
      ? null
      : (eligible.find(({ characterId }) => characterId === follow.characterId) ?? null);
  if (follow !== null && (!followMode || suspendFollow)) setFollow(null);
  if (choosingFollow && (!followMode || suspendFollow)) setChoosingFollow(false);
  if (followingPilot !== null && followingPilot.systemId !== follow?.systemId) {
    setFollow(followingPilot);
    setPicked(followingPilot.systemId);
  }
  const pickedName =
    universe.status === "ok"
      ? universe.value.systems.find(({ id }) => picked === id)?.name
      : undefined;

  function chooseFollow(pilot: Pilot) {
    setFollow(pilot);
    setPicked(pilot.systemId);
    setChoosingFollow(false);
    followButton.current?.focus();
  }

  return (
    <>
      <PreviewLocationStatus
        waiting={location.kind === "waiting" || (known === null && universe.status === "loading")}
        label={
          system === undefined ? null : t("auth.switchStaticMapLocation", { name: system.name })
        }
      />
      <p>
        {t(
          snapshotSource === undefined
            ? "auth.switchStaticMapOnly"
            : "auth.switchStaticMapWithSnapshot",
        )}
      </p>
      {followMode && (
        <div>
          <button
            ref={followButton}
            type="button"
            aria-expanded={choosingFollow}
            aria-controls={chooserId}
            disabled={follow === null && eligible.length === 0 && !choosingFollow}
            onClick={() => {
              if (follow !== null) setFollow(null);
              else if (choosingFollow) setChoosingFollow(false);
              else if (eligible.length === 1 && eligible[0]) chooseFollow(eligible[0]);
              else setChoosingFollow(true);
            }}
          >
            {t(follow === null ? "auth.rosterMapFollow" : "auth.rosterMapStopFollow")}
          </button>
          <div
            id={chooserId}
            hidden={!choosingFollow}
            role="group"
            aria-label={t("auth.rosterMapChooseFollow")}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setChoosingFollow(false);
                followButton.current?.focus();
              }
            }}
          >
            {eligible.map((pilot) => (
              <button
                key={pilot.characterId}
                type="button"
                onClick={() => {
                  chooseFollow(pilot);
                }}
              >
                {pilot.name}
              </button>
            ))}
          </div>
          {follow !== null ? (
            <p role="status">
              {t(
                followingPilot === null ? "auth.rosterMapFollowPaused" : "auth.rosterMapFollowing",
                { name: follow.name },
              )}
            </p>
          ) : eligible.length === 0 ? (
            <p>{t("auth.rosterMapFollowUnavailable")}</p>
          ) : null}
        </div>
      )}
      <div className={styles.map}>
        <PreviewMap
          universe={universe}
          session={session}
          known={known}
          picked={picked}
          onPick={setPicked}
          centreOn={centreOn}
          {...(followMode
            ? {
                followSystemId: followingPilot?.systemId ?? null,
                onStopFollowing: () => {
                  setFollow(null);
                },
              }
            : {})}
          rosterPilots={rosterPilots}
          rosterBridges={rosterBridges}
        />
      </div>
      {followMode && pickedName !== undefined && (
        <p>{t("auth.rosterMapSelectedSystem", { system: pickedName })}</p>
      )}
      {snapshotSource !== undefined &&
        (characterFeedApi?.roster
          ? !feedLoggingOut && (
              <RosterLatestFeed
                api={characterFeedApi}
                intelMirror={intelMirror}
                session={session}
                generation={generation}
                suspended={feedSuspended}
                source={snapshotSource}
                universe={universe.status === "ok" ? universe.value : null}
                onlineLocations={verifiedEpoch !== null ? (rosterPilots ?? []) : []}
              />
            )
          : verifiedEpoch !== null && (
              <LocalLatestSnapshot
                key={`${String(generation)}:${String(verifiedEpoch)}`}
                source={snapshotSource}
                universe={universe.status === "ok" ? universe.value : null}
                playerSystemId={systemId}
              />
            ))}
    </>
  );
}

function SyntheticMapAndFeed({ session, location }: PreviewLocationProps) {
  const { t } = useTranslation();
  const [reports] = useState(() => pilotReports(Date.now()));
  const [picked, setPicked] = useState<number | null>(null);
  const [filter, changeFilter] = useFeedFilter(PILOT_FEED_KEY);
  const known =
    location.kind === "located" && PILOT_SYSTEMS.has(location.systemId) ? location : null;
  const systemId = known?.systemId ?? null;
  const distances = useMemo(
    () => (systemId === null ? null : jumpDistances(PILOT_UNIVERSE.stargates, systemId)),
    [systemId],
  );

  return (
    <>
      <PreviewLocationStatus
        waiting={location.kind === "waiting"}
        label={known === null ? null : t("auth.switchLocation", { id: known.systemId })}
      />
      <p>{t("auth.switchSyntheticReports")}</p>
      <div className={styles.preview}>
        <div className={styles.map}>
          <PreviewMap
            universe={{ status: "ok", value: PILOT_UNIVERSE }}
            session={session}
            known={known}
            picked={picked}
            onPick={setPicked}
            centreOn={null}
          />
        </div>
        <div className={styles.feed}>
          <ReportFeed
            reports={reports}
            systems={PILOT_SYSTEMS}
            distances={location.kind === "waiting" ? undefined : distances}
            explainPersonalization={false}
            filter={filter}
            onFilterChange={changeFilter}
            onOpen={setPicked}
          />
        </div>
      </div>
    </>
  );
}

function PreviewLocationStatus({
  waiting,
  label,
}: {
  readonly waiting: boolean;
  readonly label: string | null;
}) {
  const { t } = useTranslation();
  return (
    <p role="status">
      {label !== null
        ? `${label} · ${t("auth.switchLocationSource")}`
        : waiting
          ? t("auth.switchLocationChecking")
          : t("auth.switchLocationUnavailable")}
    </p>
  );
}

function PreviewMap({
  universe,
  session,
  known,
  picked,
  onPick,
  centreOn,
  followSystemId,
  onStopFollowing,
  rosterPilots,
  rosterBridges,
}: {
  readonly universe: UniverseState;
  readonly session: AuthSession;
  readonly known: Extract<PilotLocation, { readonly kind: "located" }> | null;
  readonly picked: number | null;
  readonly onPick: (id: number) => void;
  readonly centreOn: { readonly id: number } | null;
  readonly followSystemId?: number | null;
  readonly onStopFollowing?: () => void;
  readonly rosterPilots?: readonly Pilot[] | undefined;
  readonly rosterBridges?: ReturnType<typeof rosterAnsiblex> | undefined;
}) {
  return (
    <UniverseMap
      universe={universe}
      persistView={false}
      {...(rosterBridges
        ? { jumpBridges: rosterBridges.bridges, rosterBridgeWarnings: rosterBridges.warnings }
        : {})}
      selected={picked}
      centreOn={centreOn}
      {...(followSystemId === undefined
        ? {}
        : {
            followSystemId,
            following: followSystemId !== null,
            onFollowingChange: (following: boolean) => {
              if (!following) onStopFollowing?.();
            },
          })}
      onPick={onPick}
      player={
        rosterPilots !== undefined || known === null
          ? { status: "unknown" }
          : {
              status: "located",
              source: "esi",
              systemId: known.systemId,
              observedAt: known.observedAt,
            }
      }
      pilots={
        rosterPilots ??
        (known === null
          ? []
          : [
              {
                characterId: session.characterId,
                name: session.characterName,
                systemId: known.systemId,
              },
            ])
      }
    />
  );
}

const ignorePilotSync = () => {};

function PilotAnsiblex({ characterId }: { readonly characterId: number }) {
  const api = useJumpBridgesApi();
  return (
    <AnsiblexSettingsPanel
      characterId={characterId}
      onSynced={ignorePilotSync}
      api={api}
      names={PILOT_SYSTEM_NAMES}
      reconcileOnFailure
    />
  );
}

const REGION = 1;
const CONSTELLATION = 1;
const ALPHA = 30000142; // Fake ESI returns this for Test Pilot.
const BRAVO = 30002187; // Fake ESI returns this for Second Pilot.
const NEAR_ALPHA = 30000143;
const RELAY = 30002188;
const NEAR_BRAVO = 30002189;

function system(id: number, name: string, x: number, y: number): UniverseSystem {
  return {
    id,
    name,
    regionId: REGION,
    constellationId: CONSTELLATION,
    securityStatus: 0.8,
    securityBand: "high",
    position: { x, y, z: 0 },
    position2D: { x, y },
    universeMap: { x, y },
  };
}

/** Disposable gate graph: A—Haven—Relay—B—Spur. B has two reports within one jump, A one. */
const PILOT_UNIVERSE: UniverseFile = {
  formatVersion: UNIVERSE_FORMAT_VERSION,
  sde: { buildNumber: 1, releaseDate: "2026-01-01T00:00:00.000Z" },
  universeMapBox: { width: 1000, height: 800 },
  regions: [{ id: REGION, name: "Preview region" }],
  constellations: [{ id: CONSTELLATION, regionId: REGION, name: "Preview constellation" }],
  systems: [
    system(ALPHA, "West Anchor", 346, 443),
    system(NEAR_ALPHA, "West Haven", 427, 385),
    system(BRAVO, "East Anchor", 602, 410),
    system(RELAY, "Central Relay", 514, 446),
    system(NEAR_BRAVO, "East Spur", 680, 365),
  ],
  stargates: [
    { from: ALPHA, to: NEAR_ALPHA },
    { from: NEAR_ALPHA, to: RELAY },
    { from: BRAVO, to: RELAY },
    { from: BRAVO, to: NEAR_BRAVO },
  ],
};
const PILOT_SYSTEMS = new Map(PILOT_UNIVERSE.systems.map((value) => [value.id, value]));

const PILOT_SYSTEM_NAMES = new Map(PILOT_UNIVERSE.systems.map(({ id, name }) => [id, name]));

function sample(id: number, systemId: number, at: number): KillRecord {
  return {
    killmailId: id,
    systemId,
    at,
    pod: null,
    victim: {
      characterId: null,
      name: "Sample contact",
      corporationId: null,
      corporationName: null,
      allianceId: null,
      allianceName: null,
      shipTypeId: null,
      shipGroupId: null,
      shipName: null,
      standing: "neutral",
      link: null,
      seenAt: at,
    },
    attackers: { at, count: 0, friendlyCount: 0, ships: [], pilots: [] },
  };
}

function pilotReports(now: number): Reports {
  return {
    minutes: REPORT_MINUTES_DEFAULT,
    reports: [],
    records: [
      sample(3, NEAR_BRAVO, now - 15_000),
      sample(2, NEAR_ALPHA, now - 30_000),
      sample(1, RELAY, now - 45_000),
    ],
    recordsTruncated: false,
    now,
    complete: true,
    contactsMissing: false,
    loaded: true,
    failed: false,
    blockedUntil: null,
    historyFrom: null,
    truncated: false,
    personalized: false,
  };
}
