import { useCallback, useEffect, useRef, useState } from "react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

export type SettingsState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: SettingsDto }
  | { readonly status: "unauthorized" }
  | { readonly status: "failed" };

export type SettingsSaveState = "idle" | "saving" | "saved" | "error" | "unauthorized";

export interface UseSettingsResult {
  readonly state: SettingsState;
  readonly saveState: SettingsSaveState;
  readonly reload: () => void;
  /** Saves replacement settings. Resolves to the saved settings, or null on failure. */
  readonly save: (next: SettingsDto) => Promise<SettingsDto | null>;
  /** Clears a previous saved/error status once the user starts editing again. */
  readonly clearSaveState: () => void;
}

/**
 * Loads and saves the logged-in character's settings via the SettingsApiProvider.
 * `characterId` is undefined while auth is loading, null when logged out, or the character's id.
 * A 401 from either GET or PUT transitions cleanly to the `unauthorized` state.
 */
export function useSettings(characterId: number | null | undefined): UseSettingsResult {
  const api = useSettingsApi();
  const { publish } = useSavedSettings();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    readonly characterId: number;
    readonly state: SettingsState;
  } | null>(null);
  const [saveState, setSaveState] = useState<SettingsSaveState>("idle");
  // Generation counter so a stale save or load cannot overwrite a newer reload or unmount.
  const generation = useRef(0);

  useEffect(() => {
    if (characterId === undefined || characterId === null) return;
    const current = ++generation.current;
    void api
      .get(characterId)
      .catch(() => null)
      .then((result) => {
        if (generation.current !== current) return;
        if (result?.kind === "ok") {
          setLoaded({ characterId, state: { status: "ok", value: result.value } });
        } else if (result?.code === "unauthorized") {
          setLoaded({ characterId, state: { status: "unauthorized" } });
        } else {
          setLoaded({ characterId, state: { status: "failed" } });
        }
      });
    return () => {
      generation.current += 1;
    };
  }, [api, attempt, characterId]);

  const reload = useCallback(() => {
    setLoaded(null);
    setSaveState("idle");
    setAttempt((count) => count + 1);
  }, []);

  const save = useCallback(
    async (next: SettingsDto): Promise<SettingsDto | null> => {
      if (characterId === undefined || characterId === null) return null;
      const current = generation.current;
      setSaveState("saving");
      const result = await api.update(characterId, next).catch(() => null);
      // Before the check below: it is saved, even when the page was left meanwhile.
      if (result?.kind === "ok") publish(result.value);
      if (generation.current !== current) return null;
      if (result?.kind === "ok") {
        setLoaded({ characterId, state: { status: "ok", value: result.value } });
        setSaveState("saved");
        return result.value;
      }
      if (result?.code === "unauthorized") {
        setLoaded({ characterId, state: { status: "unauthorized" } });
        setSaveState("unauthorized");
        return null;
      }
      setSaveState("error");
      return null;
    },
    [api, characterId, publish],
  );

  const clearSaveState = useCallback(() => {
    setSaveState((prev) => (prev === "saving" ? prev : "idle"));
  }, []);

  const state: SettingsState =
    characterId === undefined
      ? { status: "loading" }
      : characterId === null
        ? { status: "unauthorized" }
        : loaded !== null && loaded.characterId === characterId
          ? loaded.state
          : { status: "loading" };

  return { state, saveState, reload, save, clearSaveState };
}
