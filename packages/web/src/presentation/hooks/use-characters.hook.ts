import { useCallback, useMemo, useState } from "react";
import type { Pilot } from "../../domain/nearest-pilot.service";
import { shareJumpBridges } from "../../domain/shared-jump-bridges.service";
import { activeSession, linkedCharacters, type Auth } from "./use-auth.hook";
import { type JumpBridges, useJumpBridges } from "./use-jump-bridges.hook";
import { useOnline } from "./use-online.hook";
import { type LocationInputs, usePlayerLocation } from "./use-player-location.hook";

/** What is known of an added character, from its CharacterWatch. */
export interface WatchedCharacter {
  readonly location: ReturnType<typeof usePlayerLocation>;
  readonly jumpBridges: JumpBridges;
}

/** `unknown` also when it cannot be told whether the character is in the game. */
export type CharacterStatus = "located" | "locating" | "offline" | "unknown";

export interface CharacterState {
  readonly id: number;
  readonly name: string;
  readonly status: CharacterStatus;
  /** Where it is, when `located`. */
  readonly systemId: number | null;
}

/**
 * The browser's characters (ADR 0034): the one that logged in (*main*), then those added to it. All
 * of them are watched all the time, for the map and the alerts.
 */
export function useCharacters(auth: Auth, locationInputs: Omit<LocationInputs, "characterId">) {
  const session = activeSession(auth.state);
  const mainId = session?.characterId ?? null;
  const linked = linkedCharacters(auth.state);
  const characters = useMemo(
    () =>
      session === null
        ? []
        : [
            { id: session.characterId, name: session.characterName, loginRequired: false },
            ...linked.map(({ characterId, characterName, loginRequired }) => ({
              id: characterId,
              name: characterName,
              loginRequired,
            })),
          ],
    [session, linked],
  );
  const several = characters.length > 1;

  // The main character's is always read: it also tells that the session has ended.
  const main = usePlayerLocation({
    ...locationInputs,
    characterId: auth.loggingOut ? null : mainId,
  });
  const mainJumpBridges = useJumpBridges(mainId);
  const [watched, setWatched] = useState<ReadonlyMap<number, WatchedCharacter>>(new Map());
  const onWatched = useCallback((id: number, state: WatchedCharacter | null) => {
    setWatched((known) => {
      const next = new Map(known);
      if (state === null) next.delete(id);
      else next.set(id, state);
      return next;
    });
  }, []);
  const { online, refresh: refreshOnline } = useOnline(
    characters.filter(({ loginRequired }) => !loginRequired).map(({ id }) => id),
    {
      // A character at rest must not raise alerts. With one there is nobody to tell apart.
      watch: several && !auth.loggingOut,
      whileHidden: Boolean(locationInputs.background ?? locationInputs.ownWindow),
    },
  );

  // Where each is. ESI also tells the last system of who is not in the game, so with several only who
  // is known to be in the game has a place.
  const located = characters.map((character) => {
    const state = character.id === mainId ? main : watched.get(character.id)?.location;
    const at = state?.location;
    const seen = online.get(character.id);
    // A move in the Local log after the question: the character has logged in since.
    const moved =
      seen !== undefined &&
      at?.status === "located" &&
      at.source === "local" &&
      at.observedAt > seen.confirmedAt;
    const inGame = !several || moved ? true : (seen?.confirmed ?? null);
    const asking = seen === undefined && !character.loginRequired;
    const status: CharacterStatus =
      inGame === false
        ? "offline"
        : at?.status === "located" && inGame
          ? "located"
          : (at?.status === "located" && asking) || state?.pending
            ? "locating"
            : "unknown";
    return { ...character, state, at, status };
  });
  // The key keeps the lists the same until something changes.
  const statesKey = JSON.stringify(
    located.map(({ id, name, status, at }) => ({
      id,
      name,
      status,
      systemId: at?.status === "located" && status === "located" ? at.systemId : null,
    })),
  );
  const states = useMemo(() => JSON.parse(statesKey) as CharacterState[], [statesKey]);
  const pilots = useMemo(
    () =>
      states.flatMap(({ id, name, systemId }): Pilot[] =>
        systemId === null ? [] : [{ characterId: id, name, systemId }],
      ),
    [states],
  );

  // Everyone's Ansiblex; those only some can use are apart.
  const jumpBridges = useMemo(
    () =>
      shareJumpBridges(
        characters.map(({ id, name, loginRequired }) => {
          const known = id === mainId ? mainJumpBridges : watched.get(id)?.jumpBridges;
          // Without a login nothing is known of the character's.
          return {
            name,
            ...(known ?? { status: loginRequired ? "failed" : "loading", pairs: [] }),
          };
        }),
      ),
    [characters, mainId, mainJumpBridges, watched],
  );

  // Whom ESI can be asked about now: not whose Local log is read, nor who has to log in first.
  const askable = located.filter(
    ({ at }) =>
      at !== undefined &&
      at.status !== "sessionEnded" &&
      at.status !== "scopeMissing" &&
      !(at.status === "located" && at.source === "local"),
  );

  return {
    several,
    /** Everyone, main first: also whom the system menu's commands can go to. */
    characters: states,
    main,
    /** Where each is; without those whose place is not known. */
    places: new Map(
      located.flatMap(({ id, at, status }) =>
        at !== undefined && status === "located" ? [[id, at] as const] : [],
      ),
    ),
    /** Those whose place is known. */
    pilots,
    /** Nobody is located yet, but someone may be in a moment. */
    pending: pilots.length === 0 && located.some(({ status }) => status === "locating"),
    jumpBridges,
    online,
    refreshOnline,
    /** Asks for the places again; undefined when there is nobody to ask about. */
    refresh:
      askable.length === 0
        ? undefined
        : () => {
            if (several) refreshOnline();
            for (const { state } of askable) state?.refresh();
          },
    /** Why an added character needs a new login. */
    linkedProblems: new Map(
      linked.flatMap(({ characterId, loginRequired }) => {
        const status = watched.get(characterId)?.location.location.status;
        const ended = loginRequired || status === "sessionEnded";
        return ended || status === "scopeMissing"
          ? [[characterId, ended ? ("sessionEnded" as const) : ("scopeMissing" as const)] as const]
          : [];
      }),
    ),
    /** For a CharacterWatch each. */
    watches: auth.loggingOut
      ? []
      : located
          .filter(({ id, loginRequired }) => id !== mainId && !loginRequired)
          .map(({ id, status }) => ({
            characterId: id,
            // Without a log folder only ESI could tell of someone who is away: not asked for.
            inputs: status === "offline" && locationInputs.folder === null ? null : locationInputs,
          })),
    onWatched,
  };
}
