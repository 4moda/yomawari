import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bubble } from "../atoms/bubble.component";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import styles from "./settings-bubble.module.scss";

interface SettingsBubbleProps {
  readonly tone: "normal" | "warning";
  readonly title: string;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}

/** A bubble with a close button, hanging from the header's settings icon (`AccountStatus`). */
export function SettingsBubble({ tone, title, onDismiss, children }: SettingsBubbleProps) {
  const { t } = useTranslation();
  return (
    <div className={styles.place}>
      <Bubble tone={tone} tail="end">
        <div className={styles.top}>
          <Heading as="h2" size="group">
            {title}
          </Heading>
          <IconButton label={t("notice.dismiss")} title={t("notice.dismiss")} onClick={onDismiss}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
        <div className={styles.content}>{children}</div>
      </Bubble>
    </div>
  );
}
