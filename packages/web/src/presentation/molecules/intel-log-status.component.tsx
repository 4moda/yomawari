import { useTranslation } from "react-i18next";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-status.module.scss";

/**
 * How reading the intel logs goes, without any message text: the button to allow reading again,
 * what went wrong, and, only if `detailed`, what is watched and sent. Nothing while no folder is
 * chosen.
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
        <button
          type="button"
          className={styles.button}
          title={detailed ? undefined : t("intelLogs.resumeHint")}
          onClick={() => void allowReading()}
        >
          {t("intelLogs.resume")}
        </button>
        {detailed && <span className={styles.hint}>{t("intelLogs.resumeHint")}</span>}
      </div>
    );
  }
  if (report === null) return null;
  const { watching, sent, problem } = report;
  if (!detailed && problem === null) return null;
  return (
    <div className={styles.status}>
      {detailed && (
        <>
          <span>
            {watching.length === 0
              ? t("intelLogs.watchingNone")
              : t("intelLogs.watching", { channels: watching.join(", ") })}
          </span>
          <span>{t("intelLogs.sent", { count: sent })}</span>
        </>
      )}
      {problem !== null && (
        <span role="status" className={styles.problem}>
          {t(`intelLogs.problem.${problem}`)}
        </span>
      )}
    </div>
  );
}
