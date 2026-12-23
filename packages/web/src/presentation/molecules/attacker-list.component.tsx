import { useTranslation } from "react-i18next";
import {
  type Attackers,
  enemyAttackers,
  reportRows,
  unlisted,
} from "../../domain/report-rows.service";
import { Text } from "../atoms/text.component";
import styles from "./attacker-list.module.scss";
import { ParticipantRow } from "./participant-row.component";

interface AttackerListProps {
  attackers: Attackers;
  /** A row for each one known, and the rest never cut short; otherwise three rows and one line. */
  full?: boolean;
}

/**
 * Who did a kill: a row for each enemy, then the rest by ship in one line, which only counts the
 * friends among them. The friends have the rows when they did it alone.
 */
export function AttackerList({ attackers, full = false }: AttackerListProps) {
  const { t } = useTranslation();
  const { count, friendlyCount, pilots } = attackers;
  const byFriends = count > 0 && friendlyCount >= count;
  const side = byFriends ? attackers : enemyAttackers(attackers, full ? pilots.length : undefined);
  if (side === null) return null;

  const rows = reportRows(side);
  const listed = rows.filter((row) => row.kind === "pilot");
  const more = unlisted(side, listed, false);
  const ships = rows
    .filter((row) => row.kind === "ship")
    .map(({ ship, count }) =>
      t("report.shipCount", { ship: ship.shipName ?? t("report.unknownShip"), count }),
    );
  const summary = [
    ...(more > 0 ? [t("report.moreAttackers", { count: more, ships: ships.join(", ") })] : []),
    ...(friendlyCount > 0 && !byFriends ? [t("report.withFriends", { count: friendlyCount })] : []),
  ].join(" · ");

  return (
    <>
      <ul className={styles.list}>
        {listed.map(({ pilot }, i) => (
          <ParticipantRow
            key={String(pilot.characterId ?? i)}
            tone={byFriends ? "friend" : "enemy"}
            pilot={pilot}
            ship={pilot}
            // The word as well as the colour: a friend must not read as an enemy.
            label={
              byFriends && (
                <Text as="span" size="small" tone="friend">
                  {t("report.friend")}
                </Text>
              )
            }
          />
        ))}
      </ul>
      {summary !== "" && (
        <div className={styles.note}>
          <Text as="span" size="small" tone="muted" oneLine={!full} title={summary}>
            {summary}
          </Text>
        </div>
      )}
    </>
  );
}
