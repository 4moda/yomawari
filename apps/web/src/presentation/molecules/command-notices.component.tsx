import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { CommandNotice } from "../hooks/use-game-client.hook";
import styles from "./command-notices.module.scss";

/** How long a success stays. A failure stays until it is closed. */
export const DONE_NOTICE_MS = 5_000;

interface CommandNoticesProps {
  notices: readonly CommandNotice[];
  onDismiss: (serial: number) => void;
}

function Notice({
  notice,
  onDismiss,
}: {
  notice: CommandNotice;
  onDismiss: CommandNoticesProps["onDismiss"];
}) {
  const { t } = useTranslation();
  const { serial, command, outcome, characterName, systemName } = notice;
  const done = outcome === "done";
  const logInAgain = outcome === "scopeMissing" || outcome === "loggedOut";

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => {
      onDismiss(serial);
    }, DONE_NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [done, serial, onDismiss]);

  const what = logInAgain
    ? t("command.logInNeeded")
    : outcome === "unknown"
      ? t("command.unknown")
      : t(`command.${command}.${done ? "done" : "failed"}`, { system: systemName });

  return (
    <div
      className={`${styles.notice ?? ""} ${done ? "" : (styles.failed ?? "")}`}
      role={done ? "status" : "alert"}
    >
      <span>
        {characterName === null ? what : t("command.of", { name: characterName, what })}
        {logInAgain && (
          <>
            {" "}
            <a href={AUTH_LOGIN_PATH}>{t("location.logInAgain")}</a>
          </>
        )}
      </span>
      <button
        type="button"
        className={styles.close}
        aria-label={t("notice.dismiss")}
        onClick={() => {
          onDismiss(serial);
        }}
      >
        ×
      </button>
    </div>
  );
}

/** What came of the system menu's commands, one line per character. */
export function CommandNotices({ notices, onDismiss }: CommandNoticesProps) {
  return notices.map((notice) => (
    <Notice key={notice.serial} notice={notice} onDismiss={onDismiss} />
  ));
}
