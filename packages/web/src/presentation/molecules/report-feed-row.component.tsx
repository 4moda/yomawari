import type { UniverseSystem } from "@yomawari/shared/universe";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { FeedEntry } from "../../domain/report-feed.service";
import type { IntelHullEstimator } from "../../application/intel-hull-evidence.usecase";
import { Age } from "../atoms/age.component";
import { SecurityBadge } from "../atoms/security-badge.component";
import { ReportEntries } from "./report-entries.component";
import styles from "./report-feed-row.module.scss";

/** How many kills a row shows. */
const ROW_KILLS = 3;

interface ReportFeedRowProps {
  entry: FeedEntry;
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;
  systemNames?: ReadonlyMap<number, { readonly name: string }> | undefined;
  estimateIntelHull?: IntelHullEstimator | undefined;
  /** New since the answer before: lit up for a moment. */
  fresh: boolean;
  onOpen: (systemId: number) => void;
}

/**
 * One system of the feed. The whole row is clickable, since a button cannot hold the lists itself:
 * the system's button is the keyboard's way, and its click reaches the row like any other.
 */
function Row({ entry, system, systemNames, estimateIntelHull, fresh, onOpen }: ReportFeedRowProps) {
  const { t } = useTranslation();
  const { systemId, kills, intel, jumps } = entry;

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
        <Age
          at={entry.at}
          className={styles.meta}
          format={(age) => (jumps === null ? age : t("feed.jumpsAge", { count: jumps, age }))}
        />
      </p>
      <ReportEntries
        intel={intel}
        kills={kills}
        limit={ROW_KILLS}
        expandable
        previousSystemNames={systemNames}
        historicalHull={
          estimateIntelHull === undefined ? undefined : { systemId, estimate: estimateIntelHull }
        }
      />
    </li>
  );
}

/**
 * Memoized: a feed has hundreds of pilots, and most rows say the same after the next answer. The
 * kills are compared one by one, not the entry, which each filtering makes anew.
 */
export const ReportFeedRow = memo(Row, (before, after) => {
  const [a, b] = [before.entry, after.entry];
  return (
    a.systemId === b.systemId &&
    a.at === b.at &&
    a.jumps === b.jumps &&
    a.intel === b.intel &&
    a.kills.length === b.kills.length &&
    a.kills.every((kill, i) => kill === b.kills[i]) &&
    before.system === after.system &&
    before.systemNames === after.systemNames &&
    before.estimateIntelHull === after.estimateIntelHull &&
    before.fresh === after.fresh &&
    before.onOpen === after.onOpen
  );
});
