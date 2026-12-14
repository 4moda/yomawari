import type { UniverseSystem } from "@yomawari/shared/universe";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { FeedEntry } from "../../domain/report-feed.service";
import { ageMinutes } from "../../domain/report.value";
import { SecurityBadge } from "../atoms/security-badge.component";
import { ReportEntries } from "./report-entries.component";
import styles from "./report-feed-row.module.scss";

/** How many kills a row shows. */
const ROW_KILLS = 3;

interface ReportFeedRowProps {
  entry: FeedEntry;
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;
  now: number;
  /** New since the answer before: lit up for a moment. */
  fresh: boolean;
  onOpen: (systemId: number) => void;
}

/**
 * One system of the feed. The whole row is clickable, since a button cannot hold the lists itself:
 * the system's button is the keyboard's way, and its click reaches the row like any other.
 */
function Row({ entry, system, now, fresh, onOpen }: ReportFeedRowProps) {
  const { t } = useTranslation();
  const { systemId, kills, intel, jumps } = entry;
  const age = t("report.age", { count: ageMinutes(entry.at, now) });

  return (
    <li
      className={`${styles.row ?? ""} ${fresh ? (styles.fresh ?? "") : ""}`}
      {...(fresh && { "data-fresh": true })}
      onClick={() => {
        onOpen(systemId);
      }}
    >
      <p className={styles.head}>
        <button
          type="button"
          className={styles.open}
          aria-label={t("feed.open", { system: system.name })}
        >
          {system.name}
        </button>
        <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
        {kills.length > 0 && <span className={styles.source}>{t("feed.kind.zkillboard")}</span>}
        {intel && <span className={styles.source}>{t("feed.kind.intel")}</span>}
        <span className={styles.meta}>
          {jumps === null ? age : t("feed.jumpsAge", { count: jumps, age })}
        </span>
      </p>
      <ReportEntries intel={intel} kills={kills} now={now} limit={ROW_KILLS} expandable />
    </li>
  );
}

/**
 * Memoized: a feed has hundreds of pilots, and most rows say the same after the next answer. The
 * kills are compared one by one, not the entry, which each filtering makes anew.
 */
export const ReportFeedRow = memo(Row, (before, after) => {
  const [a, b] = [before.entry, after.entry];
  const ages = (now: number) => [a.intel, ...a.kills].map((s) => s && ageMinutes(s.at, now));
  return (
    a.systemId === b.systemId &&
    a.jumps === b.jumps &&
    a.intel === b.intel &&
    a.kills.length === b.kills.length &&
    a.kills.every((kill, i) => kill === b.kills[i]) &&
    before.system === after.system &&
    before.fresh === after.fresh &&
    before.onOpen === after.onOpen &&
    ages(before.now).join() === ages(after.now).join()
  );
});
