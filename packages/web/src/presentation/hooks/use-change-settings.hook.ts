import type { SettingsDto } from "@yomawari/shared/settings";
import { useCallback, useRef, useState } from "react";
import type { ApiResult } from "../../application/api-result.port";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

const FAILED: ApiResult<SettingsDto> = { kind: "error", code: "unavailable" };

interface ChangeSettings {
  /** What was chosen and is not saved yet, to be shown at once. */
  readonly pending: Partial<SettingsDto>;
  /** Saves these fields only. Resolves to the settings then, or null when the session changed. */
  readonly change: (fields: Partial<SettingsDto>) => Promise<ApiResult<SettingsDto> | null>;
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
    (fields: Partial<SettingsDto>): Promise<ApiResult<SettingsDto> | null> => {
      if (!owner) return Promise.resolve(null);
      const { characterId, key } = owner;
      setPending((others) => ({ ...others, ...fields }));
      const save = async (): Promise<ApiResult<SettingsDto> | null> => {
        const read = await api.get(characterId);
        if (!isCurrent(key)) return null;
        if (read.kind !== "ok") return read;
        const saved = await api.update(characterId, { ...read.value, ...fields });
        if (!isCurrent(key)) return null;
        if (saved.kind === "ok") publish(key, saved.value);
        return saved;
      };
      const result = last.current.then(save).catch(() => FAILED);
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
