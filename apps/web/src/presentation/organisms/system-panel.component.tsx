import { REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import type { UniverseSystem } from "@yomawari/shared/universe";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { KillRecord, Report } from "../../domain/report.value";
import { SecurityBadge } from "../atoms/security-badge.component";
import { useSystemActivity } from "../hooks/use-system-activity.hook";
import { ReportDetails } from "../molecules/report-details.component";
import { SystemKillList } from "../molecules/system-kill-list.component";
import styles from "./system-panel.module.scss";

export type SelectedSystem = Pick<
  UniverseSystem,
  "id" | "name" | "securityStatus" | "securityBand"
> & {
  readonly regionName: string | null;
  readonly constellationName: string | null;
};

interface SystemPanelProps {
  /** The system selected on the map; null for none. */
  system: SelectedSystem | null;
  /** The map's report on that system; undefined for none. */
  report?: Report | undefined;
  /** That system's kills, the newest first. */
  killRecords?: readonly KillRecord[];
  /** The time the report's ages are counted to. */
  now?: number;
  /** How long a report stays, in minutes. */
  reportMinutes?: number;
  /** Whether no report really means none. */
  reportsComplete?: boolean;
}

/**
 * What is known about the system selected on the map: where it is, who was reported there, the last
 * hour's statistics and the latest killmails.
 */
export function SystemPanel({
  system,
  report,
  killRecords = [],
  now = 0,
  reportMinutes = REPORT_MINUTES_DEFAULT,
  reportsComplete = false,
}: SystemPanelProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      {/* Stays in sight while the kill list scrolls under it. */}
      <div className={styles.header}>
        <h2 id={headingId} className={styles.heading}>
          {t("system.heading")}
        </h2>
        {system !== null && (
          <p className={styles.name}>
            {system.name}{" "}
            <span title={t("system.security")}>
              <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
            </span>
          </p>
        )}
      </div>
      {system === null ? (
        <p className={styles.hint}>{t("system.none")}</p>
      ) : (
        <SystemDetails
          system={system}
          report={report}
          killRecords={killRecords}
          now={now}
          reportMinutes={reportMinutes}
          reportsComplete={reportsComplete}
        />
      )}
    </section>
  );
}

const STATS = [
  ["jumps", "shipJumps"],
  ["shipKills", "shipKills"],
  ["podKills", "podKills"],
  ["npcKills", "npcKills"],
] as const;

function SystemDetails({
  system,
  report,
  killRecords,
  now,
  reportMinutes,
  reportsComplete,
}: {
  system: SelectedSystem;
  report: Report | undefined;
  killRecords: readonly KillRecord[];
  now: number;
  reportMinutes: number;
  reportsComplete: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { stats, kills } = useSystemActivity(system.id);
  const number = new Intl.NumberFormat(i18n.language);

  return (
    <>
      {system.regionName !== null && system.constellationName !== null && (
        <p className={styles.hint}>
          {t("system.location", {
            constellation: system.constellationName,
            region: system.regionName,
          })}
        </p>
      )}

      <h3 className={styles.heading}>{t("report.heading", { minutes: reportMinutes })}</h3>
      <ReportDetails
        report={report}
        kills={killRecords}
        complete={reportsComplete}
        minutes={reportMinutes}
        now={now}
        detailed
      />

      <h3 className={styles.heading}>{t("system.stats.heading")}</h3>
      {stats.status === "ok" ? (
        <dl className={styles.stats}>
          {STATS.map(([label, field]) => (
            <div key={field}>
              <dt>{t(`system.stats.${label}`)}</dt>
              <dd>{number.format(stats.value[field])}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={styles.hint} role={stats.status === "failed" ? "alert" : undefined}>
          {t(`system.stats.${stats.status}`)}
        </p>
      )}

      <h3 className={styles.heading}>{t("system.kills.heading")}</h3>
      {kills.status !== "ok" ? (
        <p className={styles.hint} role={kills.status === "failed" ? "alert" : undefined}>
          {t(`system.kills.${kills.status}`)}
        </p>
      ) : (
        <>
          {/* Above the list: an old or incomplete list must not read as a quiet system. */}
          {kills.stale === true && (
            <p className={styles.hint} role="alert">
              {t("system.kills.stale")}
            </p>
          )}
          {kills.value.missing !== null && (
            <p className={styles.hint} role="status">
              {t(`system.kills.missing.${kills.value.missing}`)}
            </p>
          )}
          {kills.value.kills.length === 0 ? (
            <p className={styles.hint}>{t("system.kills.empty")}</p>
          ) : (
            <SystemKillList kills={kills.value.kills} observedAt={kills.value.observedAt} />
          )}
        </>
      )}
    </>
  );
}
