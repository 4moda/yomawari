import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { X } from "lucide-react";
import { useCallback, useRef, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CharacterPortrait } from "../atoms/character-portrait.component";
import { IconButton } from "../atoms/icon-button.component";
import { Text } from "../atoms/text.component";
import { WarningBadge } from "../atoms/warning-badge.component";
import { usePressOutside } from "../hooks/use-press-outside.hook";
import styles from "./account-menu.module.scss";

const PORTRAIT_SIZE = 28;

interface CharacterEntryProps {
  readonly characterId: number;
  readonly name: string;
  /** Why the character needs a new login: marks the row, and is its login link. */
  readonly loginWarning?: string | null;
  readonly loginHref?: string;
  /** Takes the character out of this browser. */
  readonly onRemove?: (() => void) | undefined;
}

/** One character in the menu's list. */
export function CharacterEntry({
  characterId,
  name,
  loginWarning = null,
  loginHref = AUTH_LOGIN_PATH,
  onRemove,
}: CharacterEntryProps) {
  const { t } = useTranslation();
  const face = (
    <span className={styles.face}>
      <CharacterPortrait characterId={characterId} size={PORTRAIT_SIZE} />
      {loginWarning !== null && <WarningBadge />}
    </span>
  );
  const login = loginWarning !== null && (
    <a className={styles.login} href={loginHref}>
      {loginWarning}
    </a>
  );
  return (
    <li className={styles.entry}>
      {face}
      <span className={styles.name}>
        <Text as="span">{name}</Text>
        {login}
      </span>
      {onRemove !== undefined && (
        <IconButton
          label={t("auth.removeCharacter", { name })}
          title={t("auth.removeCharacter", { name })}
          onClick={onRemove}
        >
          <X size={16} aria-hidden="true" />
        </IconButton>
      )}
    </li>
  );
}

interface AccountMenuProps {
  /** Whose portrait it is: the character that logged in first. */
  readonly main: { readonly characterId: number; readonly name: string };
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The portrait that opens the menu. */
  readonly trigger: RefObject<HTMLElement | null>;
  /** What only the menu can put right: marks the portrait, and its name says it too. */
  readonly warning?: string | null;
  /** The `CharacterEntry` rows. */
  readonly characters: ReactNode;
  readonly children: ReactNode;
}

/**
 * The portrait of the main character, which opens the list of characters and the account's actions.
 * The browser's own disclosure (`details` says itself whether it is open), closed by Esc, which
 * gives the focus back to the portrait, and by a press elsewhere.
 */
export function AccountMenu({
  main,
  open,
  onOpenChange,
  trigger,
  warning = null,
  characters,
  children,
}: AccountMenuProps) {
  const { t } = useTranslation();
  const name = `${t("auth.characterRoster")}: ${main.name}`;
  const label = warning === null ? name : `${name}. ${warning}`;
  const disclosure = useRef<HTMLDetailsElement>(null);

  usePressOutside(
    disclosure,
    open,
    useCallback(() => {
      onOpenChange(false);
    }, [onOpenChange]),
  );

  return (
    <details
      ref={disclosure}
      className={styles.menu}
      open={open}
      onToggle={(event) => {
        onOpenChange(event.currentTarget.open);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        onOpenChange(false);
        trigger.current?.focus();
      }}
    >
      <summary
        ref={trigger}
        className={styles.trigger}
        aria-haspopup="true"
        aria-label={label}
        title={label}
      >
        {/* By character: a failed picture must not hide the next one's. */}
        <CharacterPortrait
          key={main.characterId}
          characterId={main.characterId}
          size={PORTRAIT_SIZE}
        />
        {warning !== null && <WarningBadge />}
      </summary>
      <div className={styles.panel} hidden={!open}>
        <ul aria-label={t("auth.characterRoster")}>{characters}</ul>
        {children}
      </div>
    </details>
  );
}
