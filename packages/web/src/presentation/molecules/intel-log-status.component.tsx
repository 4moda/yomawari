import { useTranslation } from "react-i18next";
import { Bubble } from "../atoms/bubble.component";
import { Button } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-status.module.scss";

/**
 * How reading the intel logs goes, in the settings and without any message text: what is watched
 * and sent, and what is wrong. Nothing while no folder is chosen.
 */
export function IntelLogStatus() {
  const { t } = useTranslation();
  const { folder, needsPermission, report, allowReading } = useIntelLogs();

  if (folder === null) return null;
  if (needsPermission) {
    return (
      <div className={styles.status}>
        <Button variant="primary" onClick={() => void allowReading()}>
          {t("intelLogs.resume")}
        </Button>
        <Text as="span" tone="muted">
          {t("intelLogs.resumeHint")}
        </Text>
      </div>
    );
  }
  if (report === null) return null;
  const { watching, sent, problem } = report;
  return (
    <>
      <div className={styles.status}>
        <Text as="span">
          {watching.length === 0
            ? t("intelLogs.watchingNone")
            : t("intelLogs.watching", { channels: watching.join(", ") })}
        </Text>
        <Text as="span">{t("intelLogs.sent", { count: sent })}</Text>
      </div>
      {/* That files cannot be read is said at the folder button, which mends it. */}
      {problem !== null && problem !== "read" && (
        <Bubble tone="warning">
          <Text size="medium">{t(`intelLogs.problem.${problem}`)}</Text>
        </Bubble>
      )}
    </>
  );
}
