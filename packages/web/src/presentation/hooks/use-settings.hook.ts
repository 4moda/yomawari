import { useCallback, useEffect, useRef, useState } from "react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";
import { useChangeSettings } from "./use-change-settings.hook";

export type SettingsState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: SettingsDto }
  | { readonly status: "unauthorized" }
  | { readonly status: "failed" };

export interface UseSettingsResult {
  readonly state: SettingsState;
  /** How the last change went; null before one, and while one is being saved. */
  readonly saved: "ok" | "failed" | null;
  readonly reload: () => void;
  /** Shows these fields at once and saves them; what cannot be saved goes back. */
  readonly change: (fields: Partial<SettingsDto>) => Promise<void>;
}

/** The logged-in character's settings, read afresh, for changing them one by one. */
export function useSettings(): UseSettingsResult {
  const api = useSettingsApi();
  const { owner, isCurrent } = useSavedSettings();
  const { pending, change: save } = useChangeSettings();
  const key = owner?.key;
  const characterId = owner?.characterId;
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly state: SettingsState;
  } | null>(null);
  const [saved, setSaved] = useState<"ok" | "failed" | null>(null);
  // So that an old answer cannot replace what a newer read or another session brought.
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
      setSaved(null);
    };
  }, [api, attempt, characterId, key, isCurrent]);

  const reload = useCallback(() => {
    setLoaded(null);
    setSaved(null);
    setAttempt((count) => count + 1);
  }, []);

  const change = useCallback(
    async (fields: Partial<SettingsDto>) => {
      if (key === undefined) return;
      const current = generation.current;
      setSaved(null);
      const result = await save(fields);
      if (result === null || generation.current !== current) return;
      if (result.kind === "ok") {
        setLoaded({ key, state: { status: "ok", value: result.value } });
      } else if (result.code === "unauthorized") {
        setLoaded({ key, state: { status: "unauthorized" } });
      }
      setSaved(result.kind === "ok" ? "ok" : "failed");
    },
    [key, save],
  );

  const state: SettingsState =
    owner === undefined
      ? { status: "loading" }
      : owner === null
        ? { status: "unauthorized" }
        : loaded !== null && loaded.key === owner.key
          ? loaded.state.status === "ok"
            ? { status: "ok", value: { ...loaded.state.value, ...pending } }
            : loaded.state
          : { status: "loading" };

  return { state, saved, reload, change };
}
