import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { UsersRound, X } from "lucide-react";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CharacterPortrait } from "../atoms/character-portrait.component";
import { IconButton } from "../atoms/icon-button.component";
import { ItemButton } from "../atoms/item-button.component";
import { Text } from "../atoms/text.component";
import { WarningBadge } from "../atoms/warning-badge.component";
import styles from "./account-menu.module.scss";

const PORTRAIT_SIZE = 28;

interface CharacterEntryProps {
  readonly characterId: number;
  readonly name: string;
  /** Why the character needs a new login: marks the row, and is its login link. */
  readonly loginWarning?: string | null;
  readonly loginHref?: string;
  /** Picks whom the map, the feed and the alerts are for; without it there is nothing to pick. */
  readonly onShow?: (() => void) | undefined;
  readonly shown?: boolean;
  /** Takes the character out of this browser. */
  readonly onRemove?: (() => void) | undefined;
}

/** One character in the menu's list. */
export function CharacterEntry({
  characterId,
  name,
  loginWarning = null,
  loginHref = AUTH_LOGIN_PATH,
  onShow,
  shown = false,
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
  if (onShow === undefined) {
    return (
      <li className={styles.entry}>
        {face}
        <span className={styles.name}>
          <Text as="span">{name}</Text>
          {login}
        </span>
      </li>
    );
  }
  return (
    <li className={styles.choice}>
      <ItemButton aria-current={shown} onClick={onShow}>
        {face}
        <span className={styles.name}>{name}</span>
      </ItemButton>
      {onRemove !== undefined && (
        <IconButton
          label={t("auth.removeCharacter", { name })}
          title={t("auth.removeCharacter", { name })}
          onClick={onRemove}
        >
          <X size={16} aria-hidden="true" />
        </IconButton>
      )}
      {login}
    </li>
  );
}

interface EveryoneEntryProps {
  readonly shown: boolean;
  readonly onShow: () => void;
}

/** The menu's choice of all characters at once. */
export function EveryoneEntry({ shown, onShow }: EveryoneEntryProps) {
  const { t } = useTranslation();
  return (
    <li className={styles.choice}>
      <ItemButton aria-current={shown} onClick={onShow}>
        <UsersRound size={PORTRAIT_SIZE} aria-hidden="true" />
        <span className={styles.name}>{t("auth.allCharacters")}</span>
      </ItemButton>
    </li>
  );
}

interface AccountMenuProps {
  /** Whose portrait it is; null for all of the characters. */
  readonly shown: { readonly characterId: number; readonly name: string } | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The portrait that opens the menu. */
  readonly trigger: RefObject<HTMLElement | null>;
  /** What only the menu can put right: marks the portrait, and its name says it too. */
  readonly warning?: string | null;
  /** The `EveryoneEntry` and `CharacterEntry` rows. */
  readonly characters: ReactNode;
  readonly children: ReactNode;
}

/**
 * The portrait of the character shown, which opens the list of characters and the account's actions.
 * The browser's own disclosure (`details` says itself whether it is open), closed by Esc, which
 * gives the focus back to the portrait, and by a press elsewhere.
 */
export function AccountMenu({
  shown,
  open,
  onOpenChange,
  trigger,
  warning = null,
  characters,
  children,
}: AccountMenuProps) {
  const { t } = useTranslation();
  const name = `${t("auth.characterRoster")}: ${shown?.name ?? t("auth.allCharacters")}`;
  const label = warning === null ? name : `${name}. ${warning}`;
  const disclosure = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = disclosure.current;
    if (!open || details === null) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.contains(event.target)) onOpenChange(false);
    };
    details.ownerDocument.addEventListener("pointerdown", dismissOutside, true);
    return () => {
      details.ownerDocument.removeEventListener("pointerdown", dismissOutside, true);
    };
  }, [open, onOpenChange]);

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
        {shown === null ? (
          <UsersRound size={PORTRAIT_SIZE} aria-hidden="true" />
        ) : (
          // By character: a failed picture must not hide the next one's.
          <CharacterPortrait
            key={shown.characterId}
            characterId={shown.characterId}
            size={PORTRAIT_SIZE}
          />
        )}
        {warning !== null && <WarningBadge />}
      </summary>
      <div className={styles.panel} hidden={!open}>
        <ul aria-label={t("auth.characterRoster")}>{characters}</ul>
        {children}
      </div>
    </details>
  );
}
