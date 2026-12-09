import type { LocalPilotDto } from "@yomawari/shared/local";
import { useTranslation } from "react-i18next";
import styles from "./local-pilot-table.module.scss";

interface LocalPilotTableProps {
  readonly pilots: readonly LocalPilotDto[];
}

/**
 * Displays assessed local pilots with their standing relation, threat classification, combat
 * record (kills / losses, plus recent 72h kills when present), and localized threat reasons.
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
            <th scope="col">{t("local.table.relation")}</th>
            <th scope="col">{t("local.table.classification")}</th>
            <th scope="col">{t("local.table.record")}</th>
            <th scope="col">{t("local.table.reasons")}</th>
          </tr>
        </thead>
        <tbody>
          {pilots.map((pilot) => {
            const hasRecord = pilot.kills !== null && pilot.losses !== null;
            const recent = pilot.recentKillCount72h ?? 0;
            return (
              <tr key={pilot.name}>
                <th scope="row" className={styles.name}>
                  {pilot.name}
                </th>
                <td>
                  <span
                    className={`${styles.badge ?? ""} ${styles[`rel-${pilot.relation}`] ?? ""}`}
                  >
                    {t(`local.relation.${pilot.relation}`)}
                  </span>
                </td>
                <td>
                  <span
                    className={`${styles.badge ?? ""} ${styles[`class-${pilot.classification}`] ?? ""}`}
                  >
                    {t(`local.classification.${pilot.classification}`)}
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
                <td className={styles.reasons}>
                  {pilot.reasons.length > 0
                    ? pilot.reasons.map((reason) => t(`local.threatReason.${reason}`)).join(", ")
                    : t("local.table.none")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
