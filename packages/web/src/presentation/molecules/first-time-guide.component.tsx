import { useTranslation } from "react-i18next";
import { LinkButton } from "../atoms/button.component";
import { StepList } from "../atoms/step-list.component";
import { Text } from "../atoms/text.component";
import { useGuideClosed } from "../hooks/use-guide-closed.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useIntelLogs } from "../providers/intel-logs.provider";
import { SettingsBubble } from "./settings-bubble.component";

interface FirstTimeGuideProps {
  /** The saved intel channels. */
  readonly channels: readonly string[];
}

/** Leads a new user to the settings, until the log folder and a channel are set. */
export function FirstTimeGuide({ channels }: FirstTimeGuideProps) {
  const { t } = useTranslation();
  const { supported, folder, folderReady } = useIntelLogs();
  const [closed, close] = useGuideClosed();
  const steps = [
    { text: t("guide.folder"), done: folder !== null },
    { text: t("guide.channels"), done: channels.length > 0 },
  ];
  // The remembered folder takes a moment to come back: the guide must not flash meanwhile.
  if (closed || !folderReady || steps.every(({ done }) => done)) return null;

  return (
    <SettingsBubble tone="normal" title={t("guide.title")} onDismiss={close}>
      <Text size="medium" tone="muted">
        {supported ? t("guide.why") : t("guide.unsupported")}
      </Text>
      {supported && (
        <>
          <StepList steps={steps} />
          <Text size="small" tone="muted">
            {t("guide.logging")}
          </Text>
          <LinkButton variant="primary" href={PAGE_HASH.settings}>
            {t("guide.open")}
          </LinkButton>
        </>
      )}
    </SettingsBubble>
  );
}
