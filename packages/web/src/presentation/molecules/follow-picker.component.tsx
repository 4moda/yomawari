import { Locate, LocateFixed, LocateOff } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ButtonGroup } from "../atoms/button-group.component";
import { CharacterPortrait } from "../atoms/character-portrait.component";
import { IconButton } from "../atoms/icon-button.component";
import { ItemButton } from "../atoms/item-button.component";
import { Text } from "../atoms/text.component";
import type { CharacterState } from "../hooks/use-characters.hook";
import { usePressOutside } from "../hooks/use-press-outside.hook";
import styles from "./follow-picker.module.scss";

interface FollowPickerProps {
  readonly characters: readonly CharacterState[];
  /** Null while the map follows nobody. */
  readonly followedId: number | null;
  readonly onFollow: (characterId: number | null) => void;
}

/**
 * The follow button of the map while there are several characters: it shows whom the map follows, and
 * opens the list to choose from, which also says who is not watched now. Esc, the button, a pick and
 * a press elsewhere close it.
 */
export function FollowPicker({ characters, followedId, onFollow }: FollowPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  usePressOutside(
    root,
    open,
    useCallback(() => {
      setOpen(false);
    }, []),
  );
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (characterId: number | null) => {
    onFollow(characterId);
    close();
  };
  const followed = characters.find(({ id }) => id === followedId);
  const label =
    followed === undefined
      ? t("location.followOne")
      : t("location.following", { name: followed.name });

  return (
    <div
      ref={root}
      className={styles.picker}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        close();
      }}
    >
      <ButtonGroup>
        <IconButton
          ref={button}
          label={label}
          title={label}
          aria-pressed={followed !== undefined}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {followed === undefined ? (
            <Locate size={18} aria-hidden="true" />
          ) : (
            <>
              <LocateFixed size={18} aria-hidden="true" />
              <span className={styles.followed}>
                {/* By character: a failed picture must not hide the next one's. */}
                <CharacterPortrait key={followed.id} characterId={followed.id} size={16} />
              </span>
            </>
          )}
        </IconButton>
      </ButtonGroup>
      {open && (
        // The wheel here is for the list, not for the map's zoom (UniverseMap).
        <ul className={styles.panel} aria-label={t("location.followOne")} data-keeps-wheel="">
          {characters.map(({ id, name, status }) => (
            <li key={id}>
              <ItemButton
                aria-current={id === followedId}
                onClick={() => {
                  pick(id);
                }}
              >
                <CharacterPortrait characterId={id} size={24} />
                <span className={styles.name}>{name}</span>
                {status !== "located" && (
                  <Text as="span" size="small" tone="muted">
                    {t(`location.status.${status}`)}
                  </Text>
                )}
              </ItemButton>
            </li>
          ))}
          {followed !== undefined && (
            <li>
              <ItemButton
                onClick={() => {
                  pick(null);
                }}
              >
                <LocateOff size={24} aria-hidden="true" />
                {t("location.stopFollowing")}
              </ItemButton>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
