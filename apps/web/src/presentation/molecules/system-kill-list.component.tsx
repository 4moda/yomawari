import type { SystemKillDto } from "@yomawari/shared/activity";
import { useTranslation } from "react-i18next";
import styles from "./system-kill-list.module.scss";

interface SystemKillListProps {
  kills: readonly SystemKillDto[];
  /** When the list was loaded (ISO 8601): "5 minutes ago" counts from here. */
  observedAt: string;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "5 min. ago", "3 hr. ago" or "2 days ago": whole units, rounded down. */
function timeAgo(language: string, elapsedMs: number): string {
  const format = new Intl.RelativeTimeFormat(language, { style: "short" });
  const ms = Math.max(0, elapsedMs);
  if (ms < HOUR_MS) return format.format(-Math.floor(ms / MINUTE_MS), "minute");
  if (ms < DAY_MS) return format.format(-Math.floor(ms / HOUR_MS), "hour");
  return format.format(-Math.floor(ms / DAY_MS), "day");
}

/** Killmails, one block each: the ship (a link to zKillboard), its value, the victim and when. */
export function SystemKillList({ kills, observedAt }: SystemKillListProps) {
  const { t, i18n } = useTranslation();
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
            {victim !== null && <div className={styles.victim}>{victim}</div>}
            <div className={styles.details}>
              <time dateTime={kill.occurredAt}>
                {t("system.kills.time", {
                  ago: timeAgo(i18n.language, Date.parse(observedAt) - occurredAt.getTime()),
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
