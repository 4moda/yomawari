import type { UniverseSystem } from "@yomawari/shared/universe";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type CardAnchor, placeCard } from "../../domain/hover-card-placement.service";
import type { KillRecord, Report } from "../../domain/report.value";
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
  /** The system's kills, the newest first. */
  kills: readonly KillRecord[];
  complete: boolean;
  /** How long a report stays, in minutes. */
  minutes: number;
  now: number;
  at: CardAnchor;
}

/**
 * What the map shows beside a system under the pointer or the keyboard focus. It measures itself
 * after each change and moves to where it fits (`placeCard`), before the browser paints.
 */
export function ReportCard({
  id,
  system,
  constellationName,
  regionName,
  jumps,
  report,
  kills,
  complete,
  minutes,
  now,
  at,
}: ReportCardProps) {
  const { t } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return;
    const { left, top } = placeCard(at, {
      width: element.offsetWidth,
      height: element.offsetHeight,
    });
    element.style.left = `${String(left)}px`;
    element.style.top = `${String(top)}px`;
  });

  return (
    <div ref={card} id={id} className={styles.card} role="tooltip">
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
      <ReportDetails
        report={report}
        kills={kills}
        complete={complete}
        minutes={minutes}
        now={now}
      />
    </div>
  );
}
