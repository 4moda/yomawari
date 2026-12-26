import { AUTH_ADD_PATH, AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { LogOut, Settings, UserPlus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LinkButton } from "../atoms/button.component";
import { IconLink } from "../atoms/icon-button.component";
import { ItemButton, ItemLink } from "../atoms/item-button.component";
import { WarningBadge } from "../atoms/warning-badge.component";
import { type AuthState, linkedCharacters } from "../hooks/use-auth.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { AccountMenu, CharacterEntry } from "./account-menu.component";
import menu from "./account-menu.module.scss";
import styles from "./account-status.module.scss";

interface AccountStatusProps {
  state: AuthState;
  /** While true, the log out button is disabled. */
  loggingOut: boolean;
  /** Resolves to whether the session ended. */
  onLogOut: () => Promise<boolean>;
  /** What a new login puts right: marks the portrait, and the character's row offers the login. */
  loginWarning?: string | null;
  /** The same for the added characters, by their ID. */
  linkedWarnings?: ReadonlyMap<number, string>;
  /** Takes an added character out of this browser. */
  onRemove?: (characterId: number) => void;
  /** What the settings put right: marks their icon. */
  settingsWarning?: string | null;
  /** A `SettingsBubble`, which hangs from the settings icon. */
  settingsBubble?: ReactNode;
  /** Before the settings while logged in, as evenly spaced as the rest. */
  children?: ReactNode;
}

/**
 * The right end of the header: the login link, or the settings and the menu under the character's
 * portrait.
 * Keep the height when empty and return focus to login on success or to Log out on failure.
 */
export function AccountStatus({
  state,
  loggingOut,
  onLogOut,
  loginWarning = null,
  linkedWarnings,
  onRemove,
  settingsWarning = null,
  settingsBubble,
  children,
}: AccountStatusProps) {
  const { t } = useTranslation();
  const me = state.status === "ok" ? state.value : null;
  const linked = linkedCharacters(state);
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
  const logOut = (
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
  );

  return (
    <div className={styles.account}>
      {me?.session != null ? (
        <>
          {children}
          <div className={styles.settings}>
            <IconLink href={PAGE_HASH.settings} label={settingsLabel} title={settingsLabel}>
              <Settings size={20} aria-hidden="true" />
              {settingsWarning !== null && <WarningBadge />}
            </IconLink>
            {settingsBubble}
          </div>
          <AccountMenu
            main={{ characterId: me.session.characterId, name: me.session.characterName }}
            open={open}
            onOpenChange={setOpen}
            trigger={trigger}
            warning={loginWarning ?? [...(linkedWarnings?.values() ?? [])][0] ?? null}
            characters={
              <>
                <CharacterEntry
                  characterId={me.session.characterId}
                  name={me.session.characterName}
                  loginWarning={loginWarning}
                />
                {linked.map(({ characterId, characterName }) => (
                  <CharacterEntry
                    key={characterId}
                    characterId={characterId}
                    name={characterName}
                    loginWarning={linkedWarnings?.get(characterId) ?? null}
                    loginHref={AUTH_ADD_PATH}
                    onRemove={() => {
                      onRemove?.(characterId);
                    }}
                  />
                ))}
              </>
            }
          >
            <div className={menu.actions}>
              {/* Like the login, a plain link: CCP's page asks which character it is. */}
              <ItemLink href={AUTH_ADD_PATH}>
                <UserPlus size={16} aria-hidden="true" />
                {t("auth.addCharacter")}
              </ItemLink>
              {logOut}
            </div>
          </AccountMenu>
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
