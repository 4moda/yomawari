import { useTranslation } from "react-i18next";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { IntelLogStatus } from "../molecules/intel-log-status.component";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./intel-log-settings.module.scss";

/** The log folder on the settings page: choosing it, and how reading it goes. */
export function IntelLogSettings() {
  const { t } = useTranslation();
  const { supported, folder, chooseFolder } = useIntelLogs();

  return (
    <section className={styles.section}>
      <Heading as="h3" size="group">
        {t("intelLogs.heading")}
      </Heading>
      {supported ? (
        <>
          <Text size="medium" tone="muted">
            {t("intelLogs.help")}
          </Text>
          <div className={styles.row}>
            <Button onClick={() => void chooseFolder()}>{t("intelLogs.choose")}</Button>
            {folder !== null && (
              <Text as="span">{t("intelLogs.folder", { name: folder.name })}</Text>
            )}
          </div>
          <IntelLogStatus detailed />
        </>
      ) : (
        <Text size="medium" tone="muted">
          {t("intelLogs.unsupported")}
        </Text>
      )}
    </section>
  );
}
