import { UserRound } from "lucide-react";
import { useState } from "react";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import styles from "./character-portrait.module.scss";

interface CharacterPortraitProps {
  readonly characterId: number;
  /** In pixels. */
  readonly size: number;
  /** Who it is, where no name stands beside it. */
  readonly name?: string | undefined;
}

/** A character's round portrait, or a plain figure when the picture does not load. */
export function CharacterPortrait({ characterId, size, name }: CharacterPortraitProps) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className={styles.portrait} title={name}>
        <UserRound
          size={size}
          {...(name === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": name })}
        />
      </span>
    );
  }
  return (
    <img
      className={styles.portrait}
      src={characterPortraitUrl(characterId, 32)}
      alt={name ?? ""}
      title={name}
      width={size}
      height={size}
      onError={() => {
        setFailed(true);
      }}
    />
  );
}
