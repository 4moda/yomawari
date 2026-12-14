import type { LocalGangMatchDto } from "@yomawari/shared/local";
import { useTranslation } from "react-i18next";
import styles from "./local-gang-alerts.module.scss";

interface LocalGangAlertsProps {
  readonly gangs: readonly LocalGangMatchDto[];
}

/**
 * Prominent danger alert cards shown on the Capsuleers page when one or more pilots in local match an
 * active roaming gang. Displays matched count vs total gang size, last seen system, capabilities,
 * and confidence percentage.
 */
export function LocalGangAlerts({ gangs }: LocalGangAlertsProps) {
  const { t } = useTranslation();

  if (gangs.length === 0) return null;

  return (
    <section className={styles.section} aria-label={t("local.gangs.heading")}>
      <h3 className={styles.heading}>{t("local.gangs.heading")}</h3>
      <ul className={styles.list}>
        {gangs.map((gang) => {
          const percent = Math.round(gang.confidence * 100);
          const system = gang.lastSystemName ?? t("local.gangs.unknownSystem");
          return (
            <li key={gang.gangId} className={styles.card}>
              <div className={styles.header}>
                <span className={styles.count}>
                  {t("local.gangs.matchedSummary", {
                    matched: gang.matchedNames.length,
                    total: gang.memberCount,
                  })}
                </span>
                <span className={styles.meta}>
                  {t(
                    gang.lastSource === "intel"
                      ? "local.gangs.lastSeenIntel"
                      : "local.gangs.lastSeen",
                    { system },
                  )}
                </span>
                <span className={styles.confidence}>
                  {t("local.gangs.confidence", { percent })}
                </span>
              </div>
              <p className={styles.pilots}>
                {t("local.gangs.pilotsLabel", { names: gang.matchedNames.join(", ") })}
              </p>
              {gang.capabilities.length > 0 && (
                <ul className={styles.capabilities}>
                  {gang.capabilities.map((capability) => (
                    <li key={capability} className={styles.badge}>
                      {t(`local.gangs.capability.${capability}`)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
