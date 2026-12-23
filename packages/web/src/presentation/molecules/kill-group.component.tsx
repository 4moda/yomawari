import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { enemyAttackers, reportRows, unlisted } from "../../domain/report-rows.service";
import type { KillRecord, Sighting } from "../../domain/report.value";
import { TextButton } from "../atoms/text-button.component";
import { Text } from "../atoms/text.component";
import { ParticipantRow } from "./participant-row.component";
import { VictimRow } from "./victim-row.component";
import styles from "./kill-group.module.scss";

interface KillGroupProps {
  /** Kills by the very same attackers, the newest first. */
  kills: readonly KillRecord[];
  /** The friends who did it can be listed (the feed; the map's hover card takes no clicks). */
  expandable?: boolean;
}

/**
 * The enemies who did it, a row each, then a line for each kill. Friends are no threat: among the
 * enemies only their number is told, and when they did it alone the line says so and opens to them.
 */
export function KillGroup({ kills, expandable = false }: KillGroupProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const attackers = kills[0]?.attackers;
  if (!attackers) return null;
  const { count, friendlyCount } = attackers;
  const allFriends = count > 0 && friendlyCount >= count;
  const enemies = enemyAttackers(attackers);

  /** A row for each of the side's pilots, then the rest by ship in one line, with `also`. */
  const listOf = (side: Sighting, tone: "enemy" | "friend", also: readonly string[] = []) => {
    const rows = reportRows(side);
    const pilots = rows.filter((row) => row.kind === "pilot");
    const more = unlisted(side, pilots, false);
    const rest = rows.flatMap((row) =>
      row.kind === "ship"
        ? [
            t("report.shipCount", {
              ship: row.ship.shipName ?? t("report.unknownShip"),
              count: row.count,
            }),
          ]
        : [],
    );
    const summary = [
      ...(more > 0 ? [t("report.moreAttackers", { count: more, ships: rest.join(", ") })] : []),
      ...also,
    ].join(" · ");
    return (
      <>
        <ul className={styles.list}>
          {pilots.map(({ pilot }, i) => (
            <ParticipantRow
              key={String(pilot.characterId ?? i)}
              tone={tone}
              pilot={pilot}
              ship={pilot}
              // The word as well as the colour: a friend must not read as an enemy.
              label={
                tone === "friend" && (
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
            <Text as="span" size="small" tone="muted" oneLine title={summary}>
              {summary}
            </Text>
          </div>
        )}
      </>
    );
  };

  const byFriends = () => {
    const text = (
      <Text as="span" size="small" tone="friend">
        {t("report.byFriends", { count })}
      </Text>
    );
    const Chevron = open ? ChevronDown : ChevronRight;
    return expandable ? (
      <TextButton
        aria-expanded={open}
        // Not the row's click, which goes to the map.
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        {text}
        <Chevron size={14} aria-hidden="true" />
      </TextButton>
    ) : (
      text
    );
  };
  const by = allFriends ? (
    byFriends()
  ) : count === 0 ? (
    <Text as="span" size="small" tone="muted">
      {t("report.byNpcs")}
    </Text>
  ) : null;

  return (
    <li className={styles.group}>
      {enemies &&
        listOf(
          enemies,
          "enemy",
          friendlyCount > 0 ? [t("report.withFriends", { count: friendlyCount })] : [],
        )}
      <ul className={styles.list}>
        {kills.map((kill) => (
          <VictimRow key={kill.killmailId} kill={kill} by={kills.length === 1 && by} />
        ))}
      </ul>
      {/* Said once below several kills. */}
      {kills.length > 1 && by && <div className={styles.note}>{by}</div>}
      {allFriends && open && listOf(attackers, "friend")}
    </li>
  );
}
