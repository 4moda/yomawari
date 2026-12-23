import { AUTH_LOGIN_PATH, type AuthSession } from "@yomawari/shared/auth";
import { UserRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import { Text } from "../atoms/text.component";
import { WarningBadge } from "../atoms/warning-badge.component";
import styles from "./account-menu.module.scss";

/** The name stands beside it or is the button's label, so the picture itself says nothing. */
function CharacterPortrait({ characterId }: { readonly characterId: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <UserRound className={styles.portrait} size={28} aria-hidden="true" />;
  return (
    <img
      className={styles.portrait}
      src={characterPortraitUrl(characterId, 32)}
      alt=""
      width={28}
      height={28}
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

interface CharacterEntryProps {
  readonly characterId: number;
  readonly name: string;
  /** Why the character needs a new login: marks the row, and is its login link. */
  readonly loginWarning?: string | null;
  /** What stands after the name. */
  readonly children?: ReactNode;
}

/** One character in the menu's list. */
export function CharacterEntry({
  characterId,
  name,
  loginWarning = null,
  children,
}: CharacterEntryProps) {
  return (
    <li className={styles.entry}>
      <span className={styles.face}>
        <CharacterPortrait characterId={characterId} />
        {loginWarning !== null && <WarningBadge />}
      </span>
      <span className={styles.name}>
        <Text as="span">{name}</Text>
        {loginWarning !== null && (
          <a className={styles.login} href={AUTH_LOGIN_PATH}>
            {loginWarning}
          </a>
        )}
      </span>
      {children}
    </li>
  );
}

interface AccountMenuProps {
  readonly session: AuthSession;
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
 * The logged-in character's portrait, which opens the list of characters and the account's actions.
 * The browser's own disclosure (`details` says itself whether it is open), closed by Esc, which
 * gives the focus back to the portrait, and by a press elsewhere.
 */
export function AccountMenu({
  session,
  open,
  onOpenChange,
  trigger,
  warning = null,
  characters,
  children,
}: AccountMenuProps) {
  const { t } = useTranslation();
  const name = `${t("auth.characterRoster")}: ${session.characterName}`;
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
        <CharacterPortrait characterId={session.characterId} />
        {warning !== null && <WarningBadge />}
      </summary>
      <div className={styles.panel} hidden={!open}>
        <ul aria-label={t("auth.characterRoster")}>{characters}</ul>
        {children}
      </div>
    </details>
  );
}
