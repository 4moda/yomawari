import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useTranslation } from "react-i18next";
import { Notice } from "./notice.component";

interface AlertsStoppedNoticeProps {
  readonly onDismiss: () => void;
  /** With the link to log in again. */
  readonly withLogin?: boolean;
}

/** Says that no more enemy alerts will come because the login ended. Where it stands is the caller's. */
export function AlertsStoppedNotice({ onDismiss, withLogin = false }: AlertsStoppedNoticeProps) {
  const { t } = useTranslation();

  return (
    <Notice tone="danger" strong onDismiss={onDismiss}>
      {t("alert.sessionEnded")}{" "}
      {withLogin && <a href={AUTH_LOGIN_PATH}>{t("location.logInAgain")}</a>}
    </Notice>
  );
}
