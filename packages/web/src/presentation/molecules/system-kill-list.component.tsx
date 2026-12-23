import type { SystemKillDto } from "@yomawari/shared/activity";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import { shipClass } from "../../domain/ship-class.service";
import { KillLabel } from "../atoms/kill-label.component";
import { PilotName } from "../atoms/pilot-name.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { Text } from "../atoms/text.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import { KillAttackers, type AttackersCardState } from "./kill-attackers.component";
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
/** The pictures are drawn 24 px square; more than twice that stays sharp on a dense screen. */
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

const COLUMNS = ["result", "ship", "pilot", "value", "age", "attackers"] as const;

/**
 * Killmails in columns: the kill's label (a link to the killmail), the lost ship and its pilot with
 * their pictures, what it was worth, its age, and who did it. Pictures and names link to zKillboard.
 */
export function SystemKillList({ kills, observedAt }: SystemKillListProps) {
  const { t, i18n } = useTranslation();
  const now = Date.parse(observedAt) + useTimeOnScreen(observedAt);
  // One card at a time; that of a kill no longer listed does not count.
  const [opened, setOpened] = useState<{ id: number; card: AttackersCardState } | null>(null);
  const card = kills.some(({ killmailId }) => killmailId === opened?.id) ? opened : null;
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
    <Text as="div" size="medium">
      {/* The box whose width decides what there is room for. */}
      <div className={styles.box}>
        {/* For the eye: in a row, each link and button says itself what it is. */}
        <div className={styles.head} aria-hidden="true">
          {COLUMNS.map((column) => (
            <span key={column} className={styles[column]}>
              <Text as="span" size="small" tone="muted">
                {t(`system.kills.columns.${column}`)}
              </Text>
            </span>
          ))}
        </div>
        <ul className={styles.list} aria-label={t("system.kills.heading")}>
          {kills.map(({ killmailId, victim, pod, attackers, ...kill }) => {
            const ship = victim.shipName ?? t("report.unknownShip");
            // A structure or a deployable has no pilot.
            const noName = t(
              victim.characterId === null ? "report.noPilot" : "report.unknownPilot",
            );
            // As new as the last loss: the pod's, if that went too.
            const lostAt = pod?.occurredAt ?? kill.occurredAt;
            const occurredAt = new Date(lostAt);
            return (
              <li key={killmailId} className={styles.row}>
                <ZkillLink
                  kind="kill"
                  id={killmailId}
                  label={t(victim.standing === "friendly" ? "report.lossLink" : "report.killLink", {
                    pilot: victim.name ?? ship,
                  })}
                >
                  <KillLabel standing={victim.standing} />
                </ZkillLink>
                <span className={styles.ship}>
                  <ZkillLink kind="kill" id={killmailId} className={styles.picture} mouseOnly>
                    <ReportImage
                      src={
                        victim.shipTypeId === null ? null : shipImageUrl(victim.shipTypeId, PICTURE)
                      }
                      label={victim.shipName ?? "?"}
                      alt=""
                      title={ship}
                    />
                  </ZkillLink>
                  {/* The pilot's link for keys and readers: a narrow list has no room for the name. */}
                  <ZkillLink
                    kind="character"
                    id={victim.characterId}
                    name={victim.name ?? ""}
                    className={styles.picture}
                  >
                    <ReportImage
                      src={
                        victim.characterId === null
                          ? null
                          : characterPortraitUrl(victim.characterId, PICTURE)
                      }
                      label={victim.name ?? "?"}
                      alt=""
                      {...(victim.name !== null && { title: victim.name })}
                    />
                  </ZkillLink>
                  <span className={styles.picture}>
                    <ShipClassIcon shipClass={shipClass(victim.shipGroupId, victim.shipTypeId)} />
                  </span>
                  <ZkillLink
                    kind="ship"
                    id={victim.shipTypeId}
                    name={ship}
                    title={ship}
                    prominent
                    className={styles["ship-name"]}
                  >
                    {ship}
                  </ZkillLink>
                  {pod && <PodMarker pod={pod} />}
                </span>
                <PilotName
                  name={victim.name}
                  characterId={victim.characterId}
                  fallback={noName}
                  who={victim}
                  title={victim.name ?? undefined}
                  className={styles.pilot}
                  nameClassName={styles["pilot-name"]}
                  nameMouseOnly
                />
                <span className={styles.value}>{isk.format(kill.totalValue)}</span>
                <span className={styles.age}>
                  <Text as="span" size="medium" tone="muted">
                    <time
                      dateTime={lostAt}
                      title={t("system.kills.time", { time: eveTime.format(occurredAt) })}
                    >
                      {age(i18n.language, now - occurredAt.getTime())}
                    </time>
                  </Text>
                </span>
                <span className={styles.attackers}>
                  <KillAttackers
                    attackers={attackers}
                    card={card?.id === killmailId ? card.card : "closed"}
                    canPeek={card?.card !== "pinned"}
                    onCardChange={(next) => {
                      // The browser tells of a close late: another card may be open by then.
                      setOpened((now) =>
                        next !== "closed"
                          ? { id: killmailId, card: next }
                          : now?.id === killmailId
                            ? null
                            : now,
                      );
                    }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Text>
  );
}
