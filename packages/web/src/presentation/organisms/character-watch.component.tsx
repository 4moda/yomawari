import { useEffect } from "react";
import type { WatchedCharacter } from "../hooks/use-characters.hook";
import { useJumpBridges } from "../hooks/use-jump-bridges.hook";
import { type LocationInputs, usePlayerLocation } from "../hooks/use-player-location.hook";

interface CharacterWatchProps {
  readonly characterId: number;
  /** Null when the character cannot be anywhere of interest: it is not in the game. */
  readonly inputs: Omit<LocationInputs, "characterId"> | null;
  /** Null when the character is no longer watched. */
  readonly onChange: (characterId: number, watched: WatchedCharacter | null) => void;
}

const NOWHERE = { folder: null, ready: false, systems: null };

/**
 * Follows one added character, and draws nothing: a component for each, because their number
 * changes and a hook cannot be called in a loop.
 */
export function CharacterWatch({ characterId, inputs, onChange }: CharacterWatchProps) {
  const jumpBridges = useJumpBridges(characterId);
  const { location, pending, permissionDenied, refresh } = usePlayerLocation({
    ...(inputs ?? NOWHERE),
    characterId: inputs === null ? null : characterId,
  });

  useEffect(() => {
    onChange(characterId, {
      jumpBridges,
      location: { location, pending, permissionDenied, refresh },
    });
  }, [characterId, jumpBridges, location, pending, permissionDenied, refresh, onChange]);
  useEffect(
    () => () => {
      onChange(characterId, null);
    },
    [characterId, onChange],
  );
  return null;
}
