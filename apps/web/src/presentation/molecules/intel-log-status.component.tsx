import { useTranslation } from "react-i18next";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-status.module.scss";

/**
 * How reading the intel logs goes, without any message text: the button to allow reading again,
 * or what is watched and sent. Nothing while no folder is chosen. `detailed` names the channels.
 */
export function IntelLogStatus({
  detailed = false,
  permissionRequired = false,
}: {
  readonly detailed?: boolean;
  readonly permissionRequired?: boolean;
}) {
  const { t } = useTranslation();
  const { folder, needsPermission, report, allowReading } = useIntelLogs();

  if (folder === null) return null;
  if (needsPermission || permissionRequired) {
    return (
      <div className={styles.status}>
        <button type="button" className={styles.button} onClick={() => void allowReading()}>
          {t("intelLogs.resume")}
        </button>
        <span className={styles.hint}>{t("intelLogs.resumeHint")}</span>
      </div>
    );
  }
  if (report === null) return null;
  const { watching, sent, problem } = report;
  return (
    <div className={styles.status}>
      <span title={watching.join(", ")}>
        {watching.length === 0
          ? t("intelLogs.watchingNone")
          : detailed
            ? t("intelLogs.watchingNames", { channels: watching.join(", ") })
            : t("intelLogs.watching", { count: watching.length })}
      </span>
      <span>{t("intelLogs.sent", { count: sent })}</span>
      {problem !== null && (
        <span role="status" className={styles.problem}>
          {t(`intelLogs.problem.${problem}`)}
        </span>
      )}
    </div>
  );
}
