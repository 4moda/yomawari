import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../atoms/icon-button.component";
import { Text } from "../atoms/text.component";
import styles from "./notice.module.scss";

interface NoticeProps {
  /** `danger` interrupts a screen reader. */
  readonly tone: "danger" | "ok";
  /** For what must not be missed. */
  readonly strong?: boolean;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}

/** A short message with a close button. Where it stands is up to the element around it. */
export function Notice({ tone, strong = false, onDismiss, children }: NoticeProps) {
  const { t } = useTranslation();

  return (
    <div
      className={`${styles.notice ?? ""} ${styles[tone] ?? ""}`}
      role={tone === "ok" ? "status" : "alert"}
    >
      <Text as="span" strong={strong}>
        {children}
      </Text>
      <IconButton label={t("notice.dismiss")} title={t("notice.dismiss")} onClick={onDismiss}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
