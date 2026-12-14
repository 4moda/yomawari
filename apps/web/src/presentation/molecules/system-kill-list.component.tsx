import type { SystemKillDto } from "@yomawari/shared/activity";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import { KillLabel } from "../atoms/kill-label.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ReportImage } from "../atoms/report-image.component";
import { AffiliationLink, ZkillLink } from "../atoms/zkill-link.component";
import styles from "./system-kill-list.module.scss";

interface SystemKillListProps {
  kills: readonly SystemKillDto[];
  /** When the server answered (ISO 8601): "5 minutes ago" counts from here, and goes on. */
  observedAt: string;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const AGE_UPDATE_MS = 30_000;
/** The pictures are drawn 32 px square; twice that stays sharp on a dense screen. */
const PICTURE = 64;

/**
 * How long the answer of `observedAt` has been on screen, updated every 30 seconds. Added to the
 * server's time, so a wrong clock on this computer does not matter.
 */
function useTimeOnScreen(observedAt: string): number {
  const [shown, setShown] = useState({ observedAt, ms: 0 });

  useEffect(() => {
    const since = Date.now();
    const timer = setInterval(() => {
      setShown({ observedAt, ms: Date.now() - since });
    }, AGE_UPDATE_MS);
    return () => {
      clearInterval(timer);
    };
  }, [observedAt]);

  return shown.observedAt === observedAt ? shown.ms : 0;
}

/** "5m", "3h" or "2d": whole units, rounded down, short enough for a column. */
function age(language: string, elapsedMs: number): string {
  const ms = Math.max(0, elapsedMs);
  const [unit, size] =
    ms < HOUR_MS
      ? (["minute", MINUTE_MS] as const)
      : ms < DAY_MS
        ? (["hour", HOUR_MS] as const)
        : (["day", DAY_MS] as const);
  return new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "narrow" }).format(
    Math.floor(ms / size),
  );
}

/**
 * Killmails, one line each, pictures first: the kill's label (a link to the killmail), the lost ship
 * and its pilot, their names (ship, the pod if that went too, ticker, pilot), the ship of the final
 * blow with the number of attackers, ISK and age. Pictures and names link to zKillboard.
 */
export function SystemKillList({ kills, observedAt }: SystemKillListProps) {
  const { t, i18n } = useTranslation();
  const now = Date.parse(observedAt) + useTimeOnScreen(observedAt);
  const eveTime = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
  const number = new Intl.NumberFormat(i18n.language);
  const isk = new Intl.NumberFormat(i18n.language, {
    notation: "compact",
    maximumFractionDigits: 1,
  });

  return (
    // The box whose width decides what there is room for.
    <div className={styles.box}>
      <ul className={styles.list} aria-label={t("system.kills.heading")}>
        {kills.map((kill) => {
          const ship = kill.victimShipName ?? t("system.kills.unknownShip");
          const pilot = kill.victimName;
          const attackerShip = kill.attackerShipName ?? t("system.kills.unknownShip");
          const attackers = t("system.kills.finalBlow", {
            ship: attackerShip,
            attackers: t("system.kills.attackers", { count: kill.attackerCount }),
          });
          const groups = [kill.victimCorporationName, kill.victimAllianceName].filter((n) => !!n);
          // As new as the last loss: the pod's, if that went too.
          const lostAt = kill.pod?.occurredAt ?? kill.occurredAt;
          const occurredAt = new Date(lostAt);
          return (
            <li key={kill.killmailId} className={styles.row}>
              <ZkillLink
                kind="kill"
                id={kill.killmailId}
                label={t(
                  kill.victimStanding === "friendly" ? "report.lossLink" : "report.killLink",
                  { pilot: pilot ?? ship },
                )}
              >
                <KillLabel standing={kill.victimStanding} />
              </ZkillLink>
              <ZkillLink kind="kill" id={kill.killmailId} className={styles.picture} mouseOnly>
                <ReportImage
                  src={
                    kill.victimShipTypeId === null
                      ? null
                      : shipImageUrl(kill.victimShipTypeId, PICTURE)
                  }
                  label={kill.victimShipName ?? "?"}
                  alt=""
                  title={ship}
                />
              </ZkillLink>
              {/* The pilot's link for keys and readers: a narrow list has no room for the name. */}
              <ZkillLink
                kind="character"
                id={kill.victimCharacterId}
                name={pilot ?? ""}
                className={styles.picture}
              >
                <ReportImage
                  src={
                    kill.victimCharacterId === null
                      ? null
                      : characterPortraitUrl(kill.victimCharacterId, PICTURE)
                  }
                  label={pilot ?? "?"}
                  alt=""
                  {...(pilot !== null && { title: pilot })}
                />
              </ZkillLink>
              <span className={styles.names}>
                <span className={styles["ship-cell"]}>
                  <ZkillLink
                    kind="ship"
                    id={kill.victimShipTypeId}
                    name={ship}
                    title={ship}
                    className={styles.ship}
                  >
                    {ship}
                  </ZkillLink>
                  {kill.pod && <PodMarker pod={kill.pod} />}
                </span>
                <span className={styles.group} title={groups.join(" · ") || undefined}>
                  <AffiliationLink
                    who={{
                      ticker: kill.victimTicker,
                      corporationId: kill.victimCorporationId,
                      corporationName: kill.victimCorporationName,
                      allianceId: kill.victimAllianceId,
                      allianceName: kill.victimAllianceName,
                    }}
                    className={styles.cut}
                  />
                </span>
                {pilot !== null && (
                  <ZkillLink
                    kind="character"
                    id={kill.victimCharacterId}
                    name={pilot}
                    title={pilot}
                    className={`${styles.cut ?? ""} ${styles.pilot ?? ""}`}
                    mouseOnly
                  >
                    {pilot}
                  </ZkillLink>
                )}
              </span>
              <span className={styles.attackers} title={attackers}>
                <span className={styles.picture}>
                  <ReportImage
                    src={
                      kill.attackerShipTypeId === null
                        ? null
                        : shipImageUrl(kill.attackerShipTypeId, PICTURE)
                    }
                    label={kill.attackerShipName ?? "?"}
                    alt={attackers}
                  />
                </span>
                <span aria-hidden="true">×{number.format(kill.attackerCount)}</span>
              </span>
              <span className={styles.value}>{isk.format(kill.totalValue)}</span>
              <time
                className={styles.age}
                dateTime={lostAt}
                title={t("system.kills.time", { time: eveTime.format(occurredAt) })}
              >
                {age(i18n.language, now - occurredAt.getTime())}
              </time>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
