import { useState } from "react";
import { useTranslation } from "react-i18next";
import { reportRows, shipKey, unlisted } from "../../domain/report-rows.service";
import {
  ageMinutes,
  byAttackers,
  type IntelSighting,
  type KillRecord,
} from "../../domain/report.value";
import { KillGroup } from "./kill-group.component";
import { ParticipantRow } from "./participant-row.component";
import styles from "./report-entries.module.scss";

/** How many of intel's pilots and ships a short list shows. */
const SHORT_ROWS = 3;

const NO_SHIP = { shipTypeId: null, shipGroupId: null, shipName: null };

interface ReportEntriesProps {
  intel: IntelSighting | null | undefined;
  /** The newest first. */
  kills: readonly KillRecord[];
  /** The time ages are counted to. */
  now: number;
  /** The most kills shown; the rest are counted. */
  limit: number;
  /** Buttons show what is left out: kills past the limit, a line of friends (the feed). */
  expandable?: boolean;
}

/**
 * What is known of one system: its kills and what intel said, which is a sighting and not a kill,
 * the newer first, all in the same rows. The items are siblings, laid out by the parent.
 */
export function ReportEntries({
  intel,
  kills,
  now,
  limit,
  expandable = false,
}: ReportEntriesProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, kills.length - limit);

  const sighting = () => {
    if (!intel) return null;
    const rows = reportRows(intel).slice(0, SHORT_ROWS);
    const more = unlisted(intel, rows, true);
    const hint =
      intel.count === 0
        ? t("report.intelUnknownHint")
        : t("report.intelHint", { count: intel.count });
    const label = (
      <span className={styles.label} title={hint}>
        {t("report.intelTag")}
      </span>
    );
    const age = t("report.age", { count: ageMinutes(intel.at, now) });
    return (
      <div key="intel" className={styles.intel}>
        <ul className={styles.list} aria-label={hint}>
          {rows.map((row, i) => (
            <ParticipantRow
              key={row.kind === "pilot" ? (row.pilot.characterId ?? i) : String(shipKey(row.ship))}
              pilot={row.kind === "pilot" ? row.pilot : null}
              ship={row.kind === "pilot" ? row.pilot : row.ship}
              count={row.count}
              label={i === 0 ? label : null}
              tail={i === 0 ? age : null}
            />
          ))}
          {rows.length === 0 && (
            <ParticipantRow pilot={null} ship={NO_SHIP} label={label} tail={age} />
          )}
        </ul>
        {more > 0 && <p className={styles.note}>{t("report.more", { count: more })}</p>}
        {intel.count === 0 && <p className={styles.note}>{t("report.numberUnknown")}</p>}
        {intel.notVisible && <p className={styles.note}>{t("report.notVisible")}</p>}
      </div>
    );
  };
  const killList = () =>
    kills.length === 0 ? null : (
      <div key="kills" className={styles.kills}>
        <ul className={styles.list}>
          {byAttackers(expanded ? kills : kills.slice(0, limit)).map((group) => (
            // Keyed by the oldest, so that an opened line stays open when a newer kill joins.
            <KillGroup
              key={group.at(-1)?.killmailId}
              kills={group}
              now={now}
              expandable={expandable}
            />
          ))}
        </ul>
        {hidden > 0 &&
          (expandable ? (
            <button
              type="button"
              className={styles.more}
              aria-expanded={expanded}
              // Not the card's click, which goes to the map.
              onClick={(event) => {
                event.stopPropagation();
                setExpanded(!expanded);
              }}
            >
              {expanded ? t("report.fewerKills") : t("report.moreKills", { count: hidden })}
            </button>
          ) : (
            <p className={styles.note}>{t("report.moreKills", { count: hidden })}</p>
          ))}
      </div>
    );

  const newerIntel = !!intel && intel.at > (kills[0]?.at ?? 0);
  return <>{newerIntel ? [sighting(), killList()] : [killList(), sighting()]}</>;
}
