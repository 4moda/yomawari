import { useTranslation } from "react-i18next";
import styles from "./dismissible-notice.module.scss";

interface DismissibleNoticeProps {
  message: string;
  onDismiss: () => void;
}

/** A short message over the top right of the page, below the header, with a close button. */
export function DismissibleNotice({ message, onDismiss }: DismissibleNoticeProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.notice} role="alert">
      <span>{message}</span>
      <button
        type="button"
        className={styles.close}
        aria-label={t("notice.dismiss")}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}
