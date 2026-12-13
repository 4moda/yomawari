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
 * Loads and saves the logged-in user's settings via the SettingsApiProvider.
 * A 401 from either GET or PUT transitions cleanly to the `unauthorized` state.
 */
export function useSettings(): UseSettingsResult {
  const api = useSettingsApi();
  const { publish } = useSavedSettings();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SettingsState>({ status: "loading" });
  const [saveState, setSaveState] = useState<SettingsSaveState>("idle");
  // Generation counter so a stale save or load cannot overwrite a newer reload or unmount.
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    void api
      .get()
      .catch(() => null)
      .then((result) => {
        if (generation.current !== current) return;
        if (result?.kind === "ok") {
          setState({ status: "ok", value: result.value });
        } else if (result?.code === "unauthorized") {
          setState({ status: "unauthorized" });
        } else {
          setState({ status: "failed" });
        }
      });
    return () => {
      generation.current += 1;
    };
  }, [api, attempt]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setSaveState("idle");
    setAttempt((count) => count + 1);
  }, []);

  const save = useCallback(
    async (next: SettingsDto): Promise<SettingsDto | null> => {
      const current = generation.current;
      setSaveState("saving");
      const result = await api.update(next).catch(() => null);
      // Before the check below: it is saved, even when the page was left meanwhile.
      if (result?.kind === "ok") publish(result.value);
      if (generation.current !== current) return null;
      if (result?.kind === "ok") {
        setState({ status: "ok", value: result.value });
        setSaveState("saved");
        return result.value;
      }
      if (result?.code === "unauthorized") {
        setState({ status: "unauthorized" });
        setSaveState("unauthorized");
        return null;
      }
      setSaveState("error");
      return null;
    },
    [api, publish],
  );

  const clearSaveState = useCallback(() => {
    setSaveState((prev) => (prev === "saving" ? prev : "idle"));
  }, []);

  return { state, saveState, reload, save, clearSaveState };
}
