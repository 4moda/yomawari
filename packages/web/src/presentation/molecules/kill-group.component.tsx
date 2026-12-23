import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { KillRecord } from "../../domain/report.value";
import { TextButton } from "../atoms/text-button.component";
import { Text } from "../atoms/text.component";
import { AttackerList } from "./attacker-list.component";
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
      {!allFriends && <AttackerList attackers={attackers} />}
      <ul className={styles.list}>
        {kills.map((kill) => (
          <VictimRow key={kill.killmailId} kill={kill} by={kills.length === 1 && by} />
        ))}
      </ul>
      {/* Said once below several kills. */}
      {kills.length > 1 && by && <div className={styles.note}>{by}</div>}
      {allFriends && open && <AttackerList attackers={attackers} />}
    </li>
  );
}
