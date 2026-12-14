import type { SystemKillDto } from "@yomawari/shared/activity";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { KillLabel } from "../atoms/kill-label.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ZkillLink } from "../atoms/zkill-link.component";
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

const COLUMNS = [
  ["age", "age"],
  ["ship", undefined],
  ["victim", undefined],
  ["group", "group"],
  ["attackers", "count"],
  ["value", "value"],
] as const;

/**
 * Killmails, one line each: age, ship (with the pod if that went too), the kill's label (a link to
 * the killmail) and the victim, attackers and value. Names link to their zKillboard pages.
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
    // The box whose width decides which columns there is room for.
    <div className={styles.box}>
      <table className={styles.table} aria-label={t("system.kills.heading")}>
        <thead>
          <tr>
            {COLUMNS.map(([column, size]) => (
              <th key={column} scope="col" className={size && styles[size]}>
                {t(`system.kills.columns.${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kills.map((kill) => {
            const ship = kill.victimShipName ?? t("system.kills.unknownShip");
            const groups = [
              ["corporation", kill.victimCorporationId, kill.victimCorporationName] as const,
              ["alliance", kill.victimAllianceId, kill.victimAllianceName] as const,
            ].filter(([, , name]) => name !== null);
            const group = groups.map(([, , name]) => name).join(" · ");
            // As new as the last loss: the pod's, if that went too.
            const lostAt = kill.pod?.occurredAt ?? kill.occurredAt;
            const occurredAt = new Date(lostAt);
            return (
              <tr key={kill.killmailId}>
                <td>
                  <time
                    dateTime={lostAt}
                    title={t("system.kills.time", { time: eveTime.format(occurredAt) })}
                  >
                    {age(i18n.language, now - occurredAt.getTime())}
                  </time>
                </td>
                <td>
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
                </td>
                <td title={kill.victimName ?? undefined}>
                  <ZkillLink
                    kind="kill"
                    id={kill.killmailId}
                    label={t(
                      kill.victimStanding === "friendly" ? "report.lossLink" : "report.killLink",
                      { pilot: kill.victimName ?? ship },
                    )}
                  >
                    <KillLabel standing={kill.victimStanding} />
                  </ZkillLink>{" "}
                  {kill.victimName !== null && (
                    <ZkillLink kind="character" id={kill.victimCharacterId} name={kill.victimName}>
                      {kill.victimName}
                    </ZkillLink>
                  )}
                </td>
                <td className={styles.group} title={group || undefined}>
                  {groups.map(([kind, id, name], i) => (
                    <Fragment key={kind}>
                      {i > 0 && " · "}
                      <ZkillLink kind={kind} id={id} name={name ?? ""}>
                        {name}
                      </ZkillLink>
                    </Fragment>
                  ))}
                </td>
                <td className={styles.count}>{number.format(kill.attackerCount)}</td>
                <td className={styles.value}>{isk.format(kill.totalValue)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
