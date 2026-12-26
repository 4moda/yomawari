import { useCallback, useMemo, useState } from "react";
import type { Pilot } from "../../domain/nearest-pilot.service";
import { shareJumpBridges } from "../../domain/shared-jump-bridges.service";
import { activeSession, linkedCharacters, type Auth } from "./use-auth.hook";
import { type JumpBridges, useJumpBridges } from "./use-jump-bridges.hook";
import { useOnline } from "./use-online.hook";
import { type LocationInputs, usePlayerLocation } from "./use-player-location.hook";
import { useShownCharacter } from "./use-shown-character.hook";

/** What is known of an added character, from its CharacterWatch. */
export interface WatchedCharacter {
  readonly location: ReturnType<typeof usePlayerLocation>;
  readonly jumpBridges: JumpBridges;
}

/**
 * The browser's characters (ADR 0034): the one that logged in (*main*), then those added to it. The
 * map, the feed and the alerts are for `everyone` at once, or for the one that is shown.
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
  const [shownId, show] = useShownCharacter(characters.map(({ id }) => id));
  const everyone = characters.length > 1 && shownId === null;
  const shown = useMemo(
    () => (everyone ? characters : characters.filter(({ id }) => id === (shownId ?? mainId))),
    [everyone, characters, shownId, mainId],
  );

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
      // Only then does it matter who is away: a character at rest must not raise alerts.
      watch: everyone && !auth.loggingOut,
      whileHidden: Boolean(locationInputs.background ?? locationInputs.ownWindow),
    },
  );

  // Who is shown, with where it is as far as known.
  const located = shown.map((character) => {
    const state = character.id === mainId ? main : watched.get(character.id)?.location;
    const at = state?.location;
    const seen = online.get(character.id);
    // A move in the Local log after the answer: the character has logged in since.
    const away =
      everyone &&
      seen?.online === false &&
      !(at?.status === "located" && at.source === "local" && at.observedAt > seen.askedAt);
    return { ...character, state, at, away };
  });
  // The key keeps the list the same until someone moves.
  const pilotsKey = JSON.stringify(
    located.flatMap(({ id, name, at, away }) =>
      at?.status === "located" && !away ? [{ characterId: id, name, systemId: at.systemId }] : [],
    ),
  );
  const pilots = useMemo(() => JSON.parse(pilotsKey) as Pilot[], [pilotsKey]);

  // The Ansiblex of who is shown; those only some can use are apart.
  const jumpBridges = useMemo(
    () =>
      shareJumpBridges(
        shown.map(({ id, name, loginRequired }) => {
          const known = id === mainId ? mainJumpBridges : watched.get(id)?.jumpBridges;
          // Without a login nothing is known of the character's.
          return {
            name,
            ...(known ?? { status: loginRequired ? "failed" : "loading", pairs: [] }),
          };
        }),
      ),
    [shown, mainId, mainJumpBridges, watched],
  );
  // Whom the system menu's commands can go to, those shown first.
  const targets = useMemo(
    () => [...shown, ...characters.filter((character) => !shown.includes(character))],
    [shown, characters],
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
    several: characters.length > 1,
    everyone,
    shownId,
    show,
    main,
    /** Where the one shown is; undefined while everyone is, or it is not known. */
    player: everyone ? undefined : located[0]?.at,
    /** Those shown whose place is known, unless they are not in the game. */
    pilots,
    /** Nobody is located yet, but someone may be in a moment. */
    pending: pilots.length === 0 && located.some(({ state }) => state?.pending ?? false),
    jumpBridges,
    targets,
    online,
    refreshOnline,
    /** Asks for the places again; undefined when there is nobody to ask about. */
    refresh:
      askable.length === 0
        ? undefined
        : () => {
            if (everyone) refreshOnline();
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
          .map(({ id, away }) => ({
            characterId: id,
            // Without a log folder only ESI could tell of someone who is away: not asked for.
            inputs: away && locationInputs.folder === null ? null : locationInputs,
          })),
    onWatched,
  };
}
