import type { SettingsDto } from "@yomawari/shared/settings";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SettingsApi } from "../../application/settings-api.port";
import { activeSession, sessionKey } from "../hooks/use-auth.hook";
import { useAuth } from "./auth-api.provider";

const SettingsApiContext = createContext<SettingsApi | null>(null);

interface SavedSettings {
  /** Undefined while checking auth, null when signed out. */
  readonly owner: { readonly characterId: number; readonly key: string } | null | undefined;
  /** The settings last saved by this session in the page. */
  readonly saved: SettingsDto | null;
  readonly isCurrent: (key: string) => boolean;
  readonly publish: (key: string, settings: SettingsDto) => void;
}

const SavedSettingsContext = createContext<SavedSettings | null>(null);

/** Shares saves with the map and intel reader without crossing a session boundary. */
export function SettingsApiProvider({ api, children }: { api: SettingsApi; children: ReactNode }) {
  const { state } = useAuth();
  const session = activeSession(state);
  const owner =
    state.status === "loading"
      ? undefined
      : session === null
        ? null
        : { characterId: session.characterId, key: sessionKey(session) };
  const key = owner?.key ?? null;
  const [lastSaved, setLastSaved] = useState<{ key: string; settings: SettingsDto } | null>(null);
  // A request can finish after the dialog closes; only the committed session may accept it.
  const active = useRef(key);
  useLayoutEffect(() => {
    active.current = key;
    return () => {
      active.current = null;
    };
  }, [key]);

  const isCurrent = useCallback((of: string) => active.current === of, []);
  const publish = useCallback(
    (of: string, settings: SettingsDto) => {
      if (isCurrent(of)) setLastSaved({ key: of, settings });
    },
    [isCurrent],
  );
  const saved = lastSaved?.key === key ? lastSaved.settings : null;
  return (
    <SettingsApiContext value={api}>
      <SavedSettingsContext value={{ owner, saved, isCurrent, publish }}>
        {children}
      </SavedSettingsContext>
    </SettingsApiContext>
  );
}

/** The current settings owner and how to tell of a save. */
export function useSavedSettings(): SavedSettings {
  const saved = useContext(SavedSettingsContext);
  if (saved === null) throw new Error("useSavedSettings needs a SettingsApiProvider above it");
  return saved;
}

/** The settings API from the nearest SettingsApiProvider. Throws without one. */
export function useSettingsApi(): SettingsApi {
  const api = useContext(SettingsApiContext);
  if (api === null) throw new Error("useSettingsApi needs a SettingsApiProvider above it");
  return api;
}
