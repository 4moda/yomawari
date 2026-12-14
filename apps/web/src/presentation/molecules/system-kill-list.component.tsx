import type { SystemKillDto } from "@yomawari/shared/activity";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { KillLabel } from "../atoms/kill-label.component";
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

/** "5 min. ago", "3 hr. ago" or "2 days ago": whole units, rounded down. */
function timeAgo(language: string, elapsedMs: number): string {
  const format = new Intl.RelativeTimeFormat(language, { style: "short" });
  const ms = Math.max(0, elapsedMs);
  if (ms < HOUR_MS) return format.format(-Math.floor(ms / MINUTE_MS), "minute");
  if (ms < DAY_MS) return format.format(-Math.floor(ms / HOUR_MS), "hour");
  return format.format(-Math.floor(ms / DAY_MS), "day");
}

/**
 * Killmails, one block each: the ship (a link to zKillboard), its value, the victim (after the
 * kill's label) and when.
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
  const isk = new Intl.NumberFormat(i18n.language, {
    notation: "compact",
    maximumFractionDigits: 1,
  });

  return (
    <ul className={styles.list}>
      {kills.map((kill) => {
        const ship = kill.victimShipName ?? t("system.kills.unknownShip");
        const pilot = kill.victimName;
        const group = kill.victimAllianceName ?? kill.victimCorporationName;
        const victim =
          pilot !== null && group !== null
            ? t("system.kills.victim", { pilot, group })
            : (pilot ?? group);
        const occurredAt = new Date(kill.occurredAt);
        return (
          <li key={kill.killmailId} className={styles.kill}>
            <div className={styles.first}>
              <a
                className={styles.ship}
                href={`https://zkillboard.com/kill/${String(kill.killmailId)}/`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("system.kills.link", { ship })}
              >
                {ship}
              </a>
              <span className={styles.value}>
                {t("system.kills.isk", { value: isk.format(kill.totalValue) })}
              </span>
            </div>
            <div className={styles.line}>
              <KillLabel standing={kill.victimStanding} />
              <span className={styles.victim}>{victim}</span>
            </div>
            <div className={styles.details}>
              <time dateTime={kill.occurredAt}>
                {t("system.kills.time", {
                  ago: timeAgo(i18n.language, now - occurredAt.getTime()),
                  time: eveTime.format(occurredAt),
                })}
              </time>
              <span>{t("system.kills.attackers", { count: kill.attackerCount })}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
