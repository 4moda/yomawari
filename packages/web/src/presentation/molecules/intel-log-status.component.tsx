import { useTranslation } from "react-i18next";
import { Button } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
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
        <Button
          // The header has no main action of its own.
          variant={detailed ? "primary" : "normal"}
          title={detailed ? undefined : t("intelLogs.resumeHint")}
          onClick={() => void allowReading()}
        >
          {t("intelLogs.resume")}
        </Button>
        {detailed && (
          <Text as="span" tone="muted">
            {t("intelLogs.resumeHint")}
          </Text>
        )}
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
          <Text as="span">
            {watching.length === 0
              ? t("intelLogs.watchingNone")
              : t("intelLogs.watching", { channels: watching.join(", ") })}
          </Text>
          <Text as="span">{t("intelLogs.sent", { count: sent })}</Text>
        </>
      )}
      {problem !== null && (
        <Text as="span" role="status" tone="danger">
          {t(`intelLogs.problem.${problem}`)}
        </Text>
      )}
    </div>
  );
}
