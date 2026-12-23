import type { SettingsDto } from "@yomawari/shared/settings";
import { useCallback, useRef, useState } from "react";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

interface ChangeSettings {
  /** What was chosen and is not saved yet, to be shown at once. */
  readonly pending: Partial<SettingsDto>;
  /** Saves these fields only. Resolves to whether they were saved. */
  readonly change: (fields: Partial<SettingsDto>) => Promise<boolean>;
}

/**
 * Changes single settings at once, without a form. The API takes all the settings together, so each
 * save reads them first: what another tab or computer changed stays.
 */
export function useChangeSettings(): ChangeSettings {
  const api = useSettingsApi();
  const { owner, isCurrent, publish } = useSavedSettings();
  const [pending, setPending] = useState<Partial<SettingsDto>>({});
  // One save after another, in the order of the changes.
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const change = useCallback(
    (fields: Partial<SettingsDto>): Promise<boolean> => {
      if (!owner) return Promise.resolve(false);
      const { characterId, key } = owner;
      setPending((others) => ({ ...others, ...fields }));
      const save = async (): Promise<boolean> => {
        const read = await api.get(characterId);
        if (read.kind !== "ok" || !isCurrent(key)) return false;
        const saved = await api.update(characterId, { ...read.value, ...fields });
        if (saved.kind !== "ok") return false;
        publish(key, saved.value);
        return true;
      };
      const result = last.current.then(save).catch(() => false);
      last.current = result;
      return result.finally(() => {
        // Unless a later change waits: that one clears them.
        if (last.current === result) setPending({});
      });
    },
    [api, owner, isCurrent, publish],
  );

  return { pending, change };
}
