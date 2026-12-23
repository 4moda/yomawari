import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
import { useIntelLogs } from "../providers/intel-logs.provider";
import { SettingsBubble } from "./settings-bubble.component";

/**
 * Offers to read the log folder again, for which the browser wants a click, often after each
 * restart. A bubble and not only the mark on the icon: until then no intel is read at all.
 */
export function IntelResumeBubble() {
  const { t } = useTranslation();
  const { allowReading } = useIntelLogs();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <SettingsBubble
      tone="warning"
      title={t("intelLogs.stopped")}
      onDismiss={() => {
        setDismissed(true);
      }}
    >
      <Text size="medium" tone="muted">
        {t("intelLogs.resumeHint")}
      </Text>
      <Button variant="primary" onClick={() => void allowReading()}>
        {t("intelLogs.resumeShort")}
      </Button>
    </SettingsBubble>
  );
}
