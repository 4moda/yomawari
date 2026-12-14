import { useTranslation } from "react-i18next";
import { reportRows, unlisted, type ReportRow } from "../../domain/report-rows.service";
import { ageMinutes, type KillRecord } from "../../domain/report.value";
import { KillLabel } from "../atoms/kill-label.component";
import { ParticipantRow } from "./participant-row.component";
import styles from "./kill-group.module.scss";

/** How many of those who did it a short list names; the rest are summed up by ship. */
const SHORT_ATTACKERS = 2;

interface KillGroupProps {
  /** Kills by the very same attackers, the newest first. */
  kills: readonly KillRecord[];
  /** The time ages are counted to. */
  now: number;
  /** Every one who did it that is listed (the panel), rather than two. */
  detailed?: boolean;
}

/** A line for each victim, marked as destroyed and labelled, then once who did it. */
export function KillGroup({ kills, now, detailed = false }: KillGroupProps) {
  const { t } = useTranslation();
  const attackers = kills[0]?.attackers;
  if (!attackers) return null;
  const shown = attackers.pilots.slice(0, detailed ? undefined : SHORT_ATTACKERS);
  const rows = reportRows({ ...attackers, pilots: shown }, false);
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
  const moreText = t("report.moreAttackers", { count: more, ships: rest.join(", ") });

  return (
    <li className={styles.group}>
      <ul className={styles.list}>
        {kills.map(({ killmailId, victim, at }) => (
          <ParticipantRow
            key={killmailId}
            pilot={victim}
            ship={victim}
            label={<KillLabel standing={victim.standing} />}
            tail={t("report.age", { count: ageMinutes(at, now) })}
            link
            className={`${styles.victim ?? ""} ${styles[victim.standing] ?? ""}`}
          />
        ))}
        {pilots.map(({ pilot }, i) => (
          <ParticipantRow
            key={`by:${String(pilot.characterId ?? i)}`}
            pilot={pilot}
            ship={pilot}
            lead={i === 0 ? t("report.by") : null}
            className={styles.attacker}
          />
        ))}
      </ul>
      {attackers.count === 0 && <p className={styles.note}>{t("report.byNpcs")}</p>}
      {more > 0 && (
        <p className={styles.note} title={moreText}>
          {moreText}
        </p>
      )}
    </li>
  );
}
