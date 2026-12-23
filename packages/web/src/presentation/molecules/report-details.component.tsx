import { useTranslation } from "react-i18next";
import type { KillRecord, Report } from "../../domain/report.value";
import { Text } from "../atoms/text.component";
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
  /** The name of the system behind intel's `gateSystemId`, when known. */
  gateName?: string | undefined;
}

/**
 * The facts of one system: its kills and what intel said. With neither it says so (or that the reports are not all in yet), and that this does not mean
 * safe.
 */
export function ReportDetails({ report, kills, complete, minutes, gateName }: ReportDetailsProps) {
  const { t } = useTranslation();

  if (report === undefined && kills.length === 0) {
    return (
      <div className={styles.details}>
        <Text size="medium">{t(complete ? "report.none" : "report.incomplete", { minutes })}</Text>
        <Text size="small" tone="muted">
          {t("report.notSafe")}
        </Text>
      </div>
    );
  }
  return (
    <div className={styles.details}>
      <ReportEntries
        intel={report?.intel}
        enemies={report?.enemies}
        kills={kills}
        limit={CARD_KILLS}
        gateName={gateName}
      />
    </div>
  );
}
