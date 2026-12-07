import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useTranslation } from "react-i18next";
import type { AuthState } from "../hooks/use-auth.hook";
import styles from "./account-status.module.scss";

/** CCP's image server: the character's portrait, 32 pixels square (the header's line height). */
function portraitUrl(characterId: number): string {
  return `https://images.evetech.net/characters/${String(characterId)}/portrait?size=32`;
}

interface AccountStatusProps {
  state: AuthState;
  onLogOut: () => void;
}

/**
 * The right end of the header: the login link, or the logged-in character with a log out button.
 * Empty while loading, after a failure, and when the server has no login: the box keeps its
 * height in every state, so the header does not move.
 */
export function AccountStatus({ state, onLogOut }: AccountStatusProps) {
  const { t } = useTranslation();
  const me = state.status === "ok" ? state.value : null;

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
          <button type="button" className={styles.button} onClick={onLogOut}>
            {t("auth.logOut")}
          </button>
        </>
      ) : (
        me?.loginAvailable === true && (
          // A plain link: the server answers with a redirect to CCP's login page.
          <a className={styles.button} href={AUTH_LOGIN_PATH}>
            {t("auth.logIn")}
          </a>
        )
      )}
    </div>
  );
}
