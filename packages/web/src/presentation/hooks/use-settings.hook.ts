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
 * A 401 from either GET or PUT transitions cleanly to the `unauthorized` state.
 */
export function useSettings(): UseSettingsResult {
  const api = useSettingsApi();
  const { owner, isCurrent, publish } = useSavedSettings();
  const key = owner?.key;
  const characterId = owner?.characterId;
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly state: SettingsState;
  } | null>(null);
  const [saveResult, setSaveResult] = useState<{ key: string; state: SettingsSaveState } | null>(
    null,
  );
  // Generation counter so a stale save or load cannot overwrite a newer reload or unmount.
  const generation = useRef(0);

  useEffect(() => {
    if (key === undefined || characterId === undefined) return;
    const current = ++generation.current;
    void api
      .get(characterId)
      .catch(() => null)
      .then((result) => {
        if (generation.current !== current || !isCurrent(key)) return;
        if (result?.kind === "ok") {
          setLoaded({ key, state: { status: "ok", value: result.value } });
        } else if (result?.code === "unauthorized") {
          setLoaded({ key, state: { status: "unauthorized" } });
        } else {
          setLoaded({ key, state: { status: "failed" } });
        }
      });
    return () => {
      generation.current += 1;
    };
  }, [api, attempt, characterId, key, isCurrent]);

  const reload = useCallback(() => {
    setLoaded(null);
    setSaveResult(null);
    setAttempt((count) => count + 1);
  }, []);

  const save = useCallback(
    async (next: SettingsDto): Promise<SettingsDto | null> => {
      if (key === undefined || characterId === undefined || !isCurrent(key)) return null;
      const current = generation.current;
      setSaveResult({ key, state: "saving" });
      const result = await api.update(characterId, next).catch(() => null);
      if (!isCurrent(key)) return null;
      // Closing the dialog does not cancel a save for the still-active session.
      if (result?.kind === "ok") publish(key, result.value);
      if (generation.current !== current) return null;
      if (result?.kind === "ok") {
        setLoaded({ key, state: { status: "ok", value: result.value } });
        setSaveResult({ key, state: "saved" });
        return result.value;
      }
      if (result?.code === "unauthorized") {
        setLoaded({ key, state: { status: "unauthorized" } });
        setSaveResult({ key, state: "unauthorized" });
        return null;
      }
      setSaveResult({ key, state: "error" });
      return null;
    },
    [api, characterId, key, isCurrent, publish],
  );

  const clearSaveState = useCallback(() => {
    setSaveResult((prev) => (prev?.state === "saving" ? prev : null));
  }, []);

  const state: SettingsState =
    owner === undefined
      ? { status: "loading" }
      : owner === null
        ? { status: "unauthorized" }
        : loaded !== null && loaded.key === owner.key
          ? loaded.state
          : { status: "loading" };

  const saveState = saveResult !== null && saveResult.key === key ? saveResult.state : "idle";
  return { state, saveState, reload, save, clearSaveState };
}
