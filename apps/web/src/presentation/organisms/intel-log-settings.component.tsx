import { useTranslation } from "react-i18next";
import { IntelLogStatus } from "../molecules/intel-log-status.component";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-settings.module.scss";

/** The log folder on the settings page: choosing it, and how reading it goes. */
export function IntelLogSettings() {
  const { t } = useTranslation();
  const { supported, folder, chooseFolder } = useIntelLogs();

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>{t("intelLogs.heading")}</h3>
      {supported ? (
        <>
          <p className={styles.help}>{t("intelLogs.help")}</p>
          <div className={styles.row}>
            <button type="button" className={styles.button} onClick={() => void chooseFolder()}>
              {t("intelLogs.choose")}
            </button>
            {folder !== null && <span>{t("intelLogs.folder", { name: folder.name })}</span>}
          </div>
          <IntelLogStatus detailed />
        </>
      ) : (
        <p className={styles.help}>{t("intelLogs.unsupported")}</p>
      )}
    </section>
  );
}
