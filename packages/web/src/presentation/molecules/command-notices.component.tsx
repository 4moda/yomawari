import { AUTH_ADD_PATH, AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { CommandNotice } from "../hooks/use-game-client.hook";
import { Notice } from "./notice.component";

/** How long a success stays. A failure stays until it is closed. */
export const DONE_NOTICE_MS = 5_000;

interface CommandNoticesProps {
  notices: readonly CommandNotice[];
  /** Several characters are logged in: a new login of one must keep the others. */
  several?: boolean;
  onDismiss: (serial: number) => void;
}

function CommandNoticeLine({
  notice,
  several,
  onDismiss,
}: {
  notice: CommandNotice;
  several: boolean;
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
    <Notice
      tone={done ? "ok" : "danger"}
      onDismiss={() => {
        onDismiss(serial);
      }}
    >
      {characterName === null ? what : t("command.of", { name: characterName, what })}
      {logInAgain && (
        <>
          {" "}
          <a href={several && outcome === "scopeMissing" ? AUTH_ADD_PATH : AUTH_LOGIN_PATH}>
            {t("location.logInAgain")}
          </a>
        </>
      )}
    </Notice>
  );
}

/** What came of the system menu's commands, one line per character. */
export function CommandNotices({ notices, several = false, onDismiss }: CommandNoticesProps) {
  return notices.map((notice) => (
    <CommandNoticeLine
      key={notice.serial}
      notice={notice}
      several={several}
      onDismiss={onDismiss}
    />
  ));
}
