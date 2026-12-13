import type { UniverseSystem } from "@yomawari/shared/universe";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { ageMinutes, newestAt, type Report, sameAges } from "../../domain/report.value";
import { SecurityBadge } from "../atoms/security-badge.component";
import { ReportSides } from "./report-sides.component";
import styles from "./report-feed-row.module.scss";

interface ReportFeedRowProps {
  report: Report;
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;
  /** Jumps through gates from where the character is; null when that is not known. */
  jumps: number | null;
  now: number;
  /** New since the answer before: lit up for a moment. */
  fresh: boolean;
  onOpen: (systemId: number) => void;
}

/**
 * One report of the feed. The whole row is clickable, since a button cannot hold the lists itself:
 * the system's button is the keyboard's way, and its click reaches the row like any other.
 */
function Row({ report, system, jumps, now, fresh, onOpen }: ReportFeedRowProps) {
  const { t } = useTranslation();
  const age = t("report.age", { count: ageMinutes(newestAt(report), now) });

  return (
    <li
      className={`${styles.row ?? ""} ${fresh ? (styles.fresh ?? "") : ""}`}
      {...(fresh && { "data-fresh": true })}
      onClick={() => {
        onOpen(report.systemId);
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
        <span className={styles.meta}>
          {jumps === null ? age : t("feed.jumpsAge", { count: jumps, age })}
        </span>
      </p>
      <ReportSides report={report} now={now} flow />
    </li>
  );
}

/**
 * Memoized: a feed has hundreds of pilots, and most rows say the same after the next answer. The
 * sides are compared, not the report, which a filter of one kind makes anew.
 */
export const ReportFeedRow = memo(Row, (before, after) => {
  return (
    before.report.systemId === after.report.systemId &&
    before.report.enemies === after.report.enemies &&
    before.report.losses === after.report.losses &&
    before.report.intel === after.report.intel &&
    before.system === after.system &&
    before.jumps === after.jumps &&
    before.fresh === after.fresh &&
    before.onOpen === after.onOpen &&
    sameAges(after.report, before.now, after.now)
  );
});
