import type { SettingsDto } from "@yomawari/shared/settings";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

/** The wait before reading again after a failure; it doubles each time, up to the usual wait. */
export const SETTINGS_RETRY_MS = 1_000;
/** How often the settings are read again, for changes made in another tab or on another device. */
export const SETTINGS_REREAD_MS = 60_000;

export interface CurrentSettings {
  /** Null while logged out, and before they are first read. */
  readonly settings: SettingsDto | null;
  /** Reads them now; null when that fails. */
  readonly reload: () => Promise<SettingsDto | null>;
}

/**
 * The logged-in character's settings: read at once, again every minute and when the page is looked
 * at, and tried again after a failure. A save on the settings page shows at once.
 */
export function useCurrentSettings(enabled = true): CurrentSettings {
  const api = useSettingsApi();
  const { owner, saved, isCurrent } = useSavedSettings();
  const key = owner?.key;
  const characterId = owner?.characterId;
  // With what was saved last when it was read, to tell which of the two is newer.
  const [read, setRead] = useState<{
    key: string;
    settings: SettingsDto;
    saved: SettingsDto | null;
  } | null>(null);
  // For reload, which stays the same over a save, so that nothing starts again with one.
  const lastSaved = useRef(saved);
  useEffect(() => {
    lastSaved.current = saved;
  }, [saved]);

  const reload = useCallback(async () => {
    if (!enabled || key === undefined || characterId === undefined || !isCurrent(key)) return null;
    const saved = lastSaved.current;
    const result = await api.get(characterId).catch(() => null);
    if (result?.kind !== "ok" || !isCurrent(key)) return null;
    const settings = result.value;
    // The same object while nothing changed, so that nothing starts again.
    setRead((last) =>
      last?.key === key &&
      last.saved === saved &&
      JSON.stringify(last.settings) === JSON.stringify(settings)
        ? last
        : { key, settings, saved },
    );
    return settings;
  }, [api, characterId, key, isCurrent, enabled]);

  useEffect(() => {
    if (!enabled || key === undefined) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry = SETTINGS_RETRY_MS;
    const ask = async () => {
      const settings = await reload();
      if (stopped) return;
      // One timer, also when looking at the page asked in between.
      clearTimeout(timer);
      timer = setTimeout(() => void ask(), settings === null ? retry : SETTINGS_REREAD_MS);
      retry = settings === null ? Math.min(retry * 2, SETTINGS_REREAD_MS) : SETTINGS_RETRY_MS;
    };
    const onLook = () => {
      if (document.visibilityState === "visible") void ask();
    };
    void ask();
    document.addEventListener("visibilitychange", onLook);
    window.addEventListener("focus", onLook);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onLook);
      window.removeEventListener("focus", onLook);
    };
  }, [key, reload, enabled]);

  const own = read !== null && read.key === key ? read : null;
  const settings =
    !enabled || key === undefined
      ? null
      : own?.saved === saved
        ? own.settings
        : (saved ?? own?.settings);
  return { settings: settings ?? null, reload };
}
