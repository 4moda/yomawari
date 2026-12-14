import { useTranslation } from "react-i18next";
import type { KillRecord, Report } from "../../domain/report.value";
import { ReportEntries } from "./report-entries.component";
import styles from "./report-details.module.scss";

/** How many kills the hover card shows. */
const CARD_KILLS = 2;

interface ReportDetailsProps {
  /** Undefined when nothing was reported in the system. */
  report: Report | undefined;
  /** The system's kills, the newest first. */
  kills: readonly KillRecord[];
  /** Whether having no report means that nothing was reported (`Reports.complete`). */
  complete: boolean;
  /** How long a report stays, in minutes. */
  minutes: number;
  /** The time ages are counted to. */
  now: number;
  /** Every kill and intel pilot (the panel), or a few lines (the hover card). */
  detailed?: boolean;
}

/**
 * The facts of one system: its kills and what intel said, and where they come from.
 * With neither it says so (or that the reports are not all in yet), and that this does not mean
 * safe.
 */
export function ReportDetails({
  report,
  kills,
  complete,
  minutes,
  now,
  detailed = false,
}: ReportDetailsProps) {
  const { t } = useTranslation();

  if (report === undefined && kills.length === 0) {
    return (
      <div className={styles.details}>
        <p className={styles.line}>
          {t(complete ? "report.none" : "report.incomplete", { minutes })}
        </p>
        <p className={styles.note}>{t("report.notSafe")}</p>
      </div>
    );
  }
  const sources = [
    ...(kills.length > 0 || report?.enemies || report?.losses ? ["zKillboard"] : []),
    ...(report?.intel ? [t("report.intelSource")] : []),
  ];
  return (
    <div className={styles.details}>
      <ReportEntries
        intel={report?.intel}
        kills={kills}
        now={now}
        limit={detailed ? kills.length : CARD_KILLS}
        detailed={detailed}
      />
      <p className={styles.note}>{t("report.source", { source: sources.join(", ") })}</p>
    </div>
  );
}
