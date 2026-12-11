import type { LocalPilotDto } from "@yomawari/shared/local";
import { useTranslation } from "react-i18next";
import styles from "./local-pilot-table.module.scss";

interface LocalPilotTableProps {
  readonly pilots: readonly LocalPilotDto[];
}

/**
 * Displays assessed local pilots with their standing relation, threat classification and combat
 * record (kills / losses, plus recent 72h kills when present), and under each pilot the localized
 * threat reasons. Few columns, so it fits a narrow side panel.
 */
export function LocalPilotTable({ pilots }: LocalPilotTableProps) {
  const { t } = useTranslation();

  if (pilots.length === 0) {
    return <p className={styles.empty}>{t("local.table.empty")}</p>;
  }

  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t("local.table.pilot")}</th>
            <th scope="col">{t("local.table.assessment")}</th>
            <th scope="col">{t("local.table.record")}</th>
          </tr>
        </thead>
        {/* One body per pilot: its row, and its reasons across the whole width below. */}
        {pilots.map((pilot) => {
          const hasRecord = pilot.kills !== null && pilot.losses !== null;
          const recent = pilot.recentKillCount72h ?? 0;
          return (
            <tbody key={pilot.name}>
              <tr>
                <th scope="row" className={styles.name}>
                  {pilot.name}
                </th>
                <td>
                  <span className={styles.badges}>
                    <span
                      className={`${styles.badge ?? ""} ${styles[`rel-${pilot.relation}`] ?? ""}`}
                    >
                      {t(`local.relation.${pilot.relation}`)}
                    </span>
                    <span
                      className={`${styles.badge ?? ""} ${styles[`class-${pilot.classification}`] ?? ""}`}
                    >
                      {t(`local.classification.${pilot.classification}`)}
                    </span>
                  </span>
                </td>
                <td className={styles.record}>
                  {hasRecord
                    ? t("local.table.ratio", { kills: pilot.kills, losses: pilot.losses })
                    : t("local.table.none")}
                  {recent > 0 && (
                    <span className={styles.recent}>
                      {t("local.table.recentKills", { count: recent })}
                    </span>
                  )}
                </td>
              </tr>
              {pilot.reasons.length > 0 && (
                <tr>
                  <td colSpan={3} className={styles.reasons}>
                    {pilot.reasons.map((reason) => t(`local.threatReason.${reason}`)).join(", ")}
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
