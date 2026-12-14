import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useTranslation } from "react-i18next";
import type { AlertsStoppedReason } from "../hooks/use-alerts-stopped.hook";
import styles from "./alerts-stopped-notice.module.scss";

interface AlertsStoppedNoticeProps {
  readonly reason: AlertsStoppedReason;
  readonly onDismiss: () => void;
  /** With the link to log in again. */
  readonly withLogin?: boolean;
}

/** Says that no more enemy alerts will come, and why. Where it stands is the caller's. */
export function AlertsStoppedNotice({
  reason,
  onDismiss,
  withLogin = false,
}: AlertsStoppedNoticeProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.notice} role="alert">
      <span>
        {t(`alert.stopped.${reason}`)}{" "}
        {withLogin && (
          <a className={styles.link} href={AUTH_LOGIN_PATH}>
            {t("location.logInAgain")}
          </a>
        )}
      </span>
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
