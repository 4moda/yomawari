import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, LinkButton } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-status.module.scss";

/**
 * How reading the intel logs goes, without any message text. In the header only a short warning
 * while something is wrong; `detailed` (in the settings) says what, and what is watched and sent.
 * Nothing while no folder is chosen.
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
  const resume = needsPermission || permissionRequired;
  const problem = report?.problem ?? null;
  if (!detailed) {
    if (resume) {
      return (
        <Button
          variant="warning"
          title={`${t("intelLogs.resume")}. ${t("intelLogs.resumeHint")}`}
          onClick={() => void allowReading()}
        >
          <TriangleAlert size={16} aria-hidden="true" />
          {t("intelLogs.resumeShort")}
        </Button>
      );
    }
    if (problem === null) return null;
    return (
      <span role="status">
        <LinkButton
          variant="warning"
          href={PAGE_HASH.settings}
          title={t(`intelLogs.problem.${problem}`)}
        >
          <TriangleAlert size={16} aria-hidden="true" />
          {t("intelLogs.problemShort")}
        </LinkButton>
      </span>
    );
  }
  if (resume) {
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
  const { watching, sent } = report;
  return (
    <div className={styles.status}>
      <Text as="span">
        {watching.length === 0
          ? t("intelLogs.watchingNone")
          : t("intelLogs.watching", { channels: watching.join(", ") })}
      </Text>
      <Text as="span">{t("intelLogs.sent", { count: sent })}</Text>
      {problem !== null && (
        <Text as="span" role="status" tone="danger">
          {t(`intelLogs.problem.${problem}`)}
        </Text>
      )}
    </div>
  );
}
