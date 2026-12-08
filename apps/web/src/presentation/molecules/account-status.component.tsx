import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthState } from "../hooks/use-auth.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import styles from "./account-status.module.scss";

/** CCP's image server: the character's portrait, 32 pixels square (the header's line height). */
function portraitUrl(characterId: number): string {
  return `https://images.evetech.net/characters/${String(characterId)}/portrait?size=32`;
}

interface AccountStatusProps {
  state: AuthState;
  /** While true, the log out button is disabled. */
  loggingOut: boolean;
  /** Resolves to whether the session ended. */
  onLogOut: () => Promise<boolean>;
}

/**
 * The right end of the header: the login link, or the logged-in character with a log out button.
 * Empty while loading, after a failure, and when the server has no login: the box keeps its
 * height in every state, so the header does not move. After a log out the focus goes to the
 * login link (or back to the button when it failed), not lost with the removed button.
 */
export function AccountStatus({ state, loggingOut, onLogOut }: AccountStatusProps) {
  const { t } = useTranslation();
  const me = state.status === "ok" ? state.value : null;
  const link = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // A new object for each log out, so the effect runs after the render that shows the result.
  const [focusTo, setFocusTo] = useState<{ target: "link" | "button" } | null>(null);

  useEffect(() => {
    if (focusTo === null) return;
    (focusTo.target === "link" ? link.current : button.current)?.focus();
  }, [focusTo]);

  return (
    <div className={styles.account}>
      {me?.character != null ? (
        <>
          {/* The name stands next to it, so the picture itself says nothing more. */}
          <img
            className={styles.portrait}
            src={portraitUrl(me.character.id)}
            alt=""
            width={32}
            height={32}
          />
          <span className={styles.name}>{me.character.name}</span>
          <a className={styles.button} href={PAGE_HASH.settings}>
            {t("auth.settings")}
          </a>
          <button
            ref={button}
            type="button"
            className={styles.button}
            disabled={loggingOut}
            onClick={() => {
              void onLogOut().then((ok) => {
                setFocusTo({ target: ok ? "link" : "button" });
              });
            }}
          >
            {t("auth.logOut")}
          </button>
        </>
      ) : (
        me?.loginAvailable === true && (
          // A plain link: the server answers with a redirect to CCP's login page.
          <a ref={link} className={styles.button} href={AUTH_LOGIN_PATH}>
            {t("auth.logIn")}
          </a>
        )
      )}
    </div>
  );
}
