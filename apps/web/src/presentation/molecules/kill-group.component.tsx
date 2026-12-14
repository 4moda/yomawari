import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  listedAttackers,
  reportRows,
  shipKey,
  unlisted,
  type ReportRow,
} from "../../domain/report-rows.service";
import type { KillRecord } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { PilotName } from "../atoms/pilot-name.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { ParticipantRow } from "./participant-row.component";
import { VictimRow } from "./victim-row.component";
import styles from "./kill-group.module.scss";

interface KillGroupProps {
  /** Kills by the very same attackers, the newest first. */
  kills: readonly KillRecord[];
  /** A line of friends can be opened (the feed; the map's hover card takes no clicks). */
  expandable?: boolean;
}

/**
 * A headline for each victim, then once who did it: a row each, or, when they are all friends
 * (no threat), one line that opens to the rows.
 */
export function KillGroup({ kills, expandable = false }: KillGroupProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const attackers = kills[0]?.attackers;
  if (!attackers) return null;
  const { count, friendlyCount } = attackers;
  const allFriends = count > 0 && friendlyCount >= count;
  const rows = reportRows({ ...attackers, pilots: listedAttackers(attackers) });
  const pilots = rows.filter((row) => row.kind === "pilot");
  const rest = rows.flatMap((row: ReportRow) =>
    row.kind === "ship"
      ? [
          t("report.shipCount", {
            ship: row.ship.shipName ?? t("report.unknownShip"),
            count: row.count,
          }),
        ]
      : [],
  );
  const more = unlisted(attackers, pilots, false);
  const hiddenFriends = friendlyCount - pilots.filter(({ pilot }) => pilot.friendly).length;
  const moreText = [
    t("report.moreAttackers", { count: more, ships: rest.join(", ") }),
    ...(hiddenFriends > 0 ? [t("report.moreFriends", { count: hiddenFriends })] : []),
  ].join(" · ");

  // A ticker only when it is known to be everyone's: not all of a large group are listed.
  const first = attackers.pilots[0];
  const shared =
    first?.ticker &&
    attackers.pilots.length === count &&
    attackers.pilots.every((pilot) => pilot.ticker === first.ticker)
      ? first
      : null;
  const friends = (
    <>
      <span className={styles.lead}>{t("report.by")}</span>
      <span className={styles.summary}>
        <span className={styles.icons}>
          {attackers.ships.map((ship) => {
            const name = t("report.shipCount", {
              ship: ship.shipName ?? t("report.unknownShip"),
              count: ship.count,
            });
            return (
              <span key={String(shipKey(ship))} role="img" aria-label={name} title={name}>
                <ShipClassIcon shipClass={shipClass(ship.shipGroupId, ship.shipTypeId)} />
                {ship.count > 1 && `×${String(ship.count)}`}
              </span>
            );
          })}
        </span>
        <span className={styles["friend-word"]}>{t("report.friends", { count })}</span>
        {shared && (
          // The alliance they share, else the corporation: the others' corporations may differ.
          <PilotName
            name={null}
            who={
              shared.allianceName
                ? { ticker: shared.ticker ?? null, allianceName: shared.allianceName }
                : { ticker: shared.ticker ?? null, corporationName: shared.corporationName }
            }
            linked={false}
          />
        )}
      </span>
    </>
  );

  return (
    <li className={styles.group}>
      <ul className={styles.list}>
        {kills.map((kill) => (
          <VictimRow key={kill.killmailId} kill={kill} />
        ))}
      </ul>
      {allFriends &&
        (expandable ? (
          <button
            type="button"
            className={styles.friends}
            aria-expanded={open}
            // Not the card's click, which goes to the map.
            onClick={(event) => {
              event.stopPropagation();
              setOpen(!open);
            }}
          >
            {friends}
          </button>
        ) : (
          <p className={styles.friends}>{friends}</p>
        ))}
      {(!allFriends || open) && (
        <>
          <ul className={styles.list}>
            {pilots.map(({ pilot }, i) => (
              <ParticipantRow
                key={String(pilot.characterId ?? i)}
                pilot={pilot}
                ship={pilot}
                lead={i === 0 && !allFriends ? t("report.by") : null}
                // A friend among them must not read as an enemy: the word as well as the colour.
                label={
                  pilot.friendly ? (
                    <span className={styles["friend-word"]}>{t("report.friend")}</span>
                  ) : null
                }
                className={`${styles.attacker ?? ""} ${pilot.friendly ? (styles["friend-attacker"] ?? "") : ""}`}
              />
            ))}
          </ul>
          {more > 0 && (
            <p className={styles.note} title={moreText}>
              {moreText}
            </p>
          )}
        </>
      )}
      {count === 0 && <p className={styles.note}>{t("report.byNpcs")}</p>}
    </li>
  );
}
