import type { IntelNoteDto } from "@yomawari/shared/intel";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { IntelHullEstimator } from "../../application/intel-hull-evidence.usecase";
import {
  enemiesAbove,
  namedInKills,
  reportRows,
  shipKey,
  unlisted,
} from "../../domain/report-rows.service";
import type { IntelSighting, KillRecord, Sighting } from "../../domain/report.value";
import { Age } from "../atoms/age.component";
import { Tag } from "../atoms/tag.component";
import { TextButton } from "../atoms/text-button.component";
import { Text } from "../atoms/text.component";
import { AttackerList } from "./attacker-list.component";
import { KillLine } from "./kill-line.component";
import { ParticipantRow } from "./participant-row.component";
import styles from "./report-entries.module.scss";

/** How many of intel's pilots and ships a short list shows. */
const SHORT_ROWS = 3;

const NO_SHIP = { shipTypeId: null, shipGroupId: null, shipName: null };

const NOTES = {
  gate: "report.note.gate",
  camp: "report.note.camp",
  bubble: "report.note.bubble",
  cyno: "report.note.cyno",
  spike: "report.note.spike",
  ess: "report.note.ess",
  docked: "report.note.docked",
  dscan: "report.note.dscan",
} as const satisfies Record<IntelNoteDto, unknown>;

interface ReportEntriesProps {
  intel: IntelSighting | null | undefined;
  /** The enemies last seen there by killmails, each once. */
  enemies: Sighting | null | undefined;
  /** The newest first. */
  kills: readonly KillRecord[];
  /** The most kills shown; the rest are counted. */
  limit: number;
  /** The name of the system behind intel's `gateSystemId`, when known. */
  gateName?: string | undefined;
  /** Buttons show what is left out: kills past the limit, a line of friends (the feed). */
  expandable?: boolean;
  /** The normal Feed already holds this map; omit for views that don't show previous hulls. */
  previousSystemNames?: ReadonlyMap<number, { readonly name: string }> | undefined;
  historicalHull?: { readonly systemId: number; readonly estimate: IntelHullEstimator } | undefined;
}

/**
 * What is known of one system: its enemies, each once, with a line for each kill below them, and
 * what intel said, which is a sighting and not a kill; the newer first, all in the same rows. A pilot whom a kill names has no intel row. The items
 * are siblings, laid out by the parent.
 */
export function ReportEntries({
  intel,
  enemies: present,
  kills,
  limit,
  gateName,
  expandable = false,
  previousSystemNames,
  historicalHull,
}: ReportEntriesProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, kills.length - limit);
  const shownKills = expanded ? kills : kills.slice(0, limit);

  const enemies = enemiesAbove(present, kills);

  const sighting = () => {
    if (!intel) return null;
    // A killmail is surer than intel: a pilot whom a kill here names has no intel row, however
    // new. One whom the card does not name stays, or the name would be nowhere.
    const inKills = namedInKills(kills.length === 0 ? null : enemies, shownKills);
    const all = reportRows(intel);
    const told = all.filter(
      (row) =>
        row.kind === "pilot" &&
        row.pilot.characterId !== null &&
        inKills.has(row.pilot.characterId),
    );
    const left = all.filter((row) => !told.includes(row));
    // Every ship: intel does not say who flies which, so pilots must not push them out.
    const rows = [
      ...left.filter(({ kind }) => kind === "pilot").slice(0, SHORT_ROWS),
      ...left.filter(({ kind }) => kind === "ship"),
    ];
    const more = unlisted(intel, [...told, ...rows], true);
    // Everyone intel spoke of is in the kills.
    if (told.length > 0 && rows.length === 0 && more === 0) return null;
    const hint =
      intel.count === 0
        ? t("report.intelUnknownHint")
        : t("report.intelHint", { count: intel.count });
    // Said beside the first pilot, so that it takes no line of its own.
    // "No visual" first: it is the one that must not be cut off.
    const unseen = [
      ...(intel.notVisible ? [t("report.notVisible")] : []),
      ...(intel.count === 0 ? [t("report.numberUnknown")] : []),
    ];
    const note = unseen.join(" · ");
    // Cut short where the row is narrow: the title has all of it.
    const label =
      note === "" ? null : (
        <span className={styles.label}>
          <Text as="span" size="medium" oneLine title={note}>
            {note}
          </Text>
        </span>
      );
    const end = (
      <>
        <Text as="span" size="small" tone="intel" strong title={hint}>
          {t("report.intelTag")}
        </Text>
        <Text as="span" size="small" tone="muted">
          <Age at={intel.at} />
        </Text>
      </>
    );
    const { notes = [] } = intel;
    return (
      <div key="intel" className={styles.intel}>
        <ul className={styles.list} aria-label={hint}>
          {rows.map((row, i) => {
            const previous =
              previousSystemNames !== undefined &&
              row.kind === "pilot" &&
              row.pilot.characterId !== null
                ? intel.previousHulls?.[row.pilot.characterId]
                : undefined;
            const history =
              previous === undefined &&
              historicalHull !== undefined &&
              intel.hullOmittedAtUtc !== undefined &&
              row.kind === "pilot" &&
              row.pilot.characterId !== null &&
              row.pilot.shipTypeId === null &&
              row.pilot.shipGroupId === null &&
              row.pilot.shipName === null
                ? historicalHull.estimate({
                    systemId: historicalHull.systemId,
                    characterId: row.pilot.characterId,
                    sightedAt: Date.parse(intel.hullOmittedAtUtc),
                    reportedHull: row.pilot,
                  })
                : null;
            return (
              <ParticipantRow
                tone="intel"
                key={
                  row.kind === "pilot" ? (row.pilot.characterId ?? i) : String(shipKey(row.ship))
                }
                pilot={row.kind === "pilot" ? row.pilot : null}
                ship={row.kind === "pilot" ? row.pilot : row.ship}
                historicalHull={history ?? undefined}
                previousHull={
                  previous
                    ? {
                        ...previous,
                        systemName: previousSystemNames?.get(previous.systemId)?.name,
                      }
                    : undefined
                }
                count={row.count}
                label={i === 0 ? label : null}
                end={i === 0 ? end : null}
              />
            );
          })}
          {rows.length === 0 && (
            <ParticipantRow tone="intel" pilot={null} ship={NO_SHIP} label={label} end={end} />
          )}
        </ul>
        {(more > 0 || notes.length > 0) && (
          <div className={styles.tags}>
            {more > 0 && <Tag>{t("report.more", { count: more })}</Tag>}
            {notes.map((fact) => (
              <Tag key={fact}>
                {fact === "gate" && gateName !== undefined
                  ? t("report.note.gateTo", { system: gateName })
                  : t(NOTES[fact])}
              </Tag>
            ))}
          </div>
        )}
      </div>
    );
  };
  const killList = () =>
    kills.length === 0 ? null : (
      <div key="kills" className={styles.kills}>
        {enemies !== null && <AttackerList attackers={enemies} />}
        <ul className={styles.list}>
          {shownKills.map((kill) => (
            <KillLine key={kill.killmailId} kill={kill} expandable={expandable} />
          ))}
        </ul>
        {hidden > 0 && (
          <div className={styles.more}>
            {expandable ? (
              <TextButton
                aria-expanded={expanded}
                // Not the row's click, which goes to the map.
                onClick={(event) => {
                  event.stopPropagation();
                  setExpanded(!expanded);
                }}
              >
                <Text as="span" size="small" tone="accent">
                  {expanded ? t("report.fewerKills") : t("report.moreKills", { count: hidden })}
                </Text>
              </TextButton>
            ) : (
              <Text size="small" tone="muted">
                {t("report.moreKills", { count: hidden })}
              </Text>
            )}
          </div>
        )}
      </div>
    );

  const newerIntel = !!intel && intel.at > (kills[0]?.at ?? 0);
  return <>{newerIntel ? [sighting(), killList()] : [killList(), sighting()]}</>;
}
