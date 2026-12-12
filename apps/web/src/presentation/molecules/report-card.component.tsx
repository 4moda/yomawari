import type { UniverseSystem } from "@yomawari/shared/universe";
import { useTranslation } from "react-i18next";
import type { CardPlacement } from "../../domain/hover-card-placement.service";
import type { Report } from "../../domain/report.value";
import { SecurityBadge } from "../atoms/security-badge.component";
import { ReportDetails } from "./report-details.component";
import styles from "./report-card.module.scss";

interface ReportCardProps {
  id: string;
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;
  constellationName: string | null;
  regionName: string | null;
  /** Jumps through gates from where the character is; null when that is not known. */
  jumps: number | null;
  report: Report | undefined;
  complete: boolean;
  now: number;
  place: CardPlacement;
}

/** What the map shows beside a system under the pointer or the keyboard focus. */
export function ReportCard({
  id,
  system,
  constellationName,
  regionName,
  jumps,
  report,
  complete,
  now,
  place,
}: ReportCardProps) {
  const { t } = useTranslation();

  return (
    <div id={id} className={styles.card} style={place} role="tooltip">
      <p className={styles.title}>
        {system.name}{" "}
        <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
      </p>
      {constellationName !== null && regionName !== null && (
        <p className={styles.where}>
          {t("system.location", { constellation: constellationName, region: regionName })}
        </p>
      )}
      {jumps !== null && <p className={styles.where}>{t("report.jumps", { count: jumps })}</p>}
      <ReportDetails report={report} complete={complete} now={now} />
    </div>
  );
}
