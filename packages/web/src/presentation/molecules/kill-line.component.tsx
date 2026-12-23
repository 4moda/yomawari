import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { KillRecord } from "../../domain/report.value";
import { TextButton } from "../atoms/text-button.component";
import { Text } from "../atoms/text.component";
import { AttackerList } from "./attacker-list.component";
import { VictimRow } from "./victim-row.component";

interface KillLineProps {
  kill: KillRecord;
  /** The friends who did it can be listed (the feed; the map's hover card takes no clicks). */
  expandable?: boolean;
}

/**
 * One kill, below the enemies of its system. Of who did it, it tells only what those do not: that
 * NPCs did it, or how many friends, which opens to their rows when they did it alone.
 */
export function KillLine({ kill, expandable = false }: KillLineProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { count, friendlyCount } = kill.attackers;
  const allFriends = count > 0 && friendlyCount >= count;

  const by = () => {
    if (count === 0) {
      return (
        <Text as="span" size="small" tone="muted">
          {t("report.byNpcs")}
        </Text>
      );
    }
    if (friendlyCount === 0) return null;
    const text = (
      <Text as="span" size="small" tone={allFriends ? "friend" : "muted"}>
        {t(allFriends ? "report.byFriends" : "report.withFriends", { count: friendlyCount })}
      </Text>
    );
    if (!allFriends || !expandable) return text;
    const Chevron = open ? ChevronDown : ChevronRight;
    return (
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
    );
  };

  return (
    <li>
      <VictimRow kill={kill} by={by()} />
      {allFriends && open && <AttackerList attackers={kill.attackers} />}
    </li>
  );
}
