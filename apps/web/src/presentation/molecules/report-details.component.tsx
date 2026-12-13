import { useTranslation } from "react-i18next";
import type { Report } from "../../domain/report.value";
import { ReportSides } from "./report-sides.component";
import styles from "./report-details.module.scss";

interface ReportDetailsProps {
  /** Undefined when nothing was reported in the system. */
  report: Report | undefined;
  /** Whether having no report means that nothing was reported (`Reports.complete`). */
  complete: boolean;
  /** How long a report stays, in minutes. */
  minutes: number;
  /** The time ages are counted to. */
  now: number;
  /**
   * Every known pilot with names and links, or a few lines (the hover card), which sums a fleet up
   * by ship. No screen asks for every pilot at present: the System dock leaves this list out (#119).
   */
  detailed?: boolean;
}

/**
 * The facts of one system's report: enemies seen, by killmails and by intel, then enemies' losses,
 * and where they come from.
 * Without a report it says so (or that the reports are not all in yet), and that this does not mean
 * safe.
 */
export function ReportDetails({
  report,
  complete,
  minutes,
  now,
  detailed = false,
}: ReportDetailsProps) {
  const { t } = useTranslation();

  if (report === undefined) {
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
    ...(report.enemies !== null || report.losses !== null ? ["zKillboard"] : []),
    ...(report.intel ? [t("report.intelSource")] : []),
  ];
  return (
    <div className={styles.details}>
      <ReportSides report={report} now={now} detailed={detailed} />
      <p className={styles.note}>{t("report.source", { source: sources.join(", ") })}</p>
    </div>
  );
}
