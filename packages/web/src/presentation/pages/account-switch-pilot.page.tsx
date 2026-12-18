import type { AuthSession } from "@yomawari/shared/auth";
import { REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import {
  UNIVERSE_FORMAT_VERSION,
  type UniverseFile,
  type UniverseSystem,
} from "@yomawari/shared/universe";
import type { KillRecord } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { jumpDistances } from "../../domain/jump-distance.service";
import type { Auth } from "../hooks/use-auth.hook";
import { useFeedFilter } from "../hooks/use-feed-filter.hook";
import { usePilotLocation } from "../hooks/use-pilot-location.hook";
import { SharedSettingsPreview } from "../molecules/shared-settings-preview.component";
import { AnsiblexSettingsPanel } from "../organisms/ansiblex-settings.component";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";
import { AccountStatus } from "../molecules/account-status.component";
import { ReportFeed } from "../organisms/report-feed.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./account-switch-pilot.module.scss";

const PILOT_FEED_KEY = "yomawari.local-switch-preview.feed-filter";

/** An opt-in local proof: only presentational map and Feed, no live app data flow. */
export function AccountSwitchPilotPage({
  auth,
  session,
  generation,
}: {
  readonly auth: Auth;
  readonly session: AuthSession;
  readonly generation: number;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [reports] = useState(() => pilotReports(Date.now()));
  const [picked, setPicked] = useState<number | null>(null);
  const [filter, changeFilter] = useFeedFilter(PILOT_FEED_KEY);
  const me = auth.state.status === "ok" ? auth.state.value : null;
  const sharedSettings = me?.sharedSettingsAvailable === true;
  const characterAnsiblex = me?.characterAnsiblexAvailable === true;
  const { location, selectionVerified } = usePilotLocation(
    session,
    generation,
    pending || auth.loggingOut,
    auth.rosterApi,
    { sharedSettings, characterAnsiblex },
  );
  const known =
    location.kind === "located" && PILOT_SYSTEMS.has(location.systemId) ? location : null;
  const systemId = known?.systemId ?? null;
  const distances = useMemo(
    () => (systemId === null ? null : jumpDistances(PILOT_UNIVERSE.stargates, systemId)),
    [systemId],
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
                setPending(true);
              },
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
      <p role="status">
        {known !== null
          ? `${t("auth.switchLocation", { id: known.systemId })} · ${t("auth.switchLocationSource")}`
          : location.kind === "waiting"
            ? t("auth.switchLocationChecking")
            : t("auth.switchLocationUnavailable")}
      </p>
      <p>{t("auth.switchSyntheticReports")}</p>
      <div className={styles.preview}>
        <div className={styles.map}>
          <UniverseMap
            universe={{ status: "ok", value: PILOT_UNIVERSE }}
            persistView={false}
            selected={picked}
            centreOn={null}
            onPick={setPicked}
            player={
              known === null
                ? { status: "unknown" }
                : {
                    status: "located",
                    source: "esi",
                    systemId: known.systemId,
                    observedAt: known.observedAt,
                  }
            }
            pilots={
              known === null
                ? []
                : [
                    {
                      characterId: session.characterId,
                      name: session.characterName,
                      systemId: known.systemId,
                    },
                  ]
            }
          />
        </div>
        <div className={styles.feed}>
          <ReportFeed
            reports={reports}
            systems={PILOT_SYSTEMS}
            distances={distances}
            explainPersonalization={false}
            filter={filter}
            onFilterChange={changeFilter}
            onOpen={setPicked}
          />
        </div>
      </div>
      {selectionVerified && sharedSettings && (
        <SharedSettingsPreview characterId={session.characterId} />
      )}
      {selectionVerified && characterAnsiblex && (
        <PilotAnsiblex characterId={session.characterId} />
      )}
    </AppShellTemplate>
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
