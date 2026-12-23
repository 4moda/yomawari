import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { LogIn, LogOut, Settings } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import { LinkButton } from "../atoms/button.component";
import { IconLink } from "../atoms/icon-button.component";
import { ItemButton, ItemLink } from "../atoms/item-button.component";
import { Text } from "../atoms/text.component";
import { WarningBadge } from "../atoms/warning-badge.component";
import { sessionKey, type AuthState } from "../hooks/use-auth.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { AccountMenu, CharacterEntry } from "./account-menu.component";
import menu from "./account-menu.module.scss";
import { AccountRoster, type SwitchPilot } from "./account-roster.component";
import styles from "./account-status.module.scss";

interface AccountStatusProps {
  state: AuthState;
  rosterApi?: AuthApi;
  switchPilot?: SwitchPilot;
  /** While true, the log out button is disabled. */
  loggingOut: boolean;
  /** Resolves to whether the session ended. */
  onLogOut: () => Promise<boolean>;
  /** What a new login puts right: marks the portrait, and the menu offers the login. */
  loginWarning?: string | null;
  /** What the settings put right: marks their icon. */
  settingsWarning?: string | null;
  /** A `SettingsBubble`, which hangs from the settings icon. */
  settingsBubble?: ReactNode;
  /** Before the settings while logged in, as evenly spaced as the rest. */
  children?: ReactNode;
}

/**
 * The right end of the header: the login link, or the settings and the menu under the character's
 * portrait, which lists one character or, with a roster, the account's.
 * Keep the height when empty and return focus to login on success or to Log out on failure.
 */
export function AccountStatus({
  state,
  rosterApi,
  switchPilot,
  loggingOut,
  onLogOut,
  loginWarning = null,
  settingsWarning = null,
  settingsBubble,
  children,
}: AccountStatusProps) {
  const { t } = useTranslation();
  const me = state.status === "ok" ? state.value : null;
  const roster =
    (me?.rosterAvailable || me?.accountSetupAvailable) &&
    rosterApi?.roster &&
    rosterApi.startAddCharacter
      ? rosterApi
      : null;
  const link = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  // A new object for each log out, so the effect runs after the render that shows the result.
  const [focusTo, setFocusTo] = useState<{ target: "link" | "button" } | null>(null);

  useEffect(() => {
    if (focusTo === null) return;
    (focusTo.target === "link" ? link.current : button.current)?.focus();
  }, [focusTo]);

  const settingsLabel =
    settingsWarning === null ? t("auth.settings") : `${t("auth.settings")}: ${settingsWarning}`;
  const actions = (
    <>
      {loginWarning !== null && (
        <>
          <div className={styles.reason}>
            <Text size="medium" tone="warning">
              {loginWarning}
            </Text>
          </div>
          <ItemLink href={AUTH_LOGIN_PATH}>
            <LogIn size={16} aria-hidden="true" />
            {t("location.logInAgain")}
          </ItemLink>
        </>
      )}
      <ItemButton
        ref={button}
        disabled={loggingOut}
        onClick={() => {
          void onLogOut().then((ok) => {
            setFocusTo({ target: ok ? "link" : "button" });
          });
        }}
      >
        <LogOut size={16} aria-hidden="true" />
        {t("auth.logOut")}
      </ItemButton>
    </>
  );

  return (
    <div className={styles.account}>
      {me?.session != null ? (
        <>
          {children}
          {!switchPilot && (
            <div className={styles.settings}>
              <IconLink href={PAGE_HASH.settings} label={settingsLabel} title={settingsLabel}>
                <Settings size={20} aria-hidden="true" />
                {settingsWarning !== null && <WarningBadge />}
              </IconLink>
              {settingsBubble}
            </div>
          )}
          {roster !== null ? (
            <AccountRoster
              key={sessionKey(me.session)}
              session={me.session}
              api={roster}
              warning={loginWarning}
              accountSetup={me.accountSetupAvailable === true}
              {...(switchPilot ? { switchPilot } : {})}
            >
              {actions}
            </AccountRoster>
          ) : (
            <AccountMenu
              session={me.session}
              open={open}
              onOpenChange={setOpen}
              trigger={trigger}
              warning={loginWarning}
              characters={
                <CharacterEntry
                  characterId={me.session.characterId}
                  name={me.session.characterName}
                />
              }
            >
              <div className={menu.actions}>{actions}</div>
            </AccountMenu>
          )}
        </>
      ) : (
        me?.loginAvailable === true && (
          // A plain link: the server answers with a redirect to CCP's login page.
          <LinkButton ref={link} href={AUTH_LOGIN_PATH}>
            {t("auth.logIn")}
          </LinkButton>
        )
      )}
    </div>
  );
}
