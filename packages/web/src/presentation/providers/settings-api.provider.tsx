import type { SettingsDto } from "@yomawari/shared/settings";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
  readonly current: SettingsDto | null;
  readonly watch: () => () => void;
  readonly reload: () => Promise<SettingsDto | null>;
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
  const [read, setRead] = useState<{ key: string; settings: SettingsDto } | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const watchers = useRef(0);
  const revision = useRef(0);
  const request = useRef<{ again: boolean; result: Promise<SettingsDto | null> } | null>(null);
  // A request can finish after the dialog closes; only the committed session may accept it.
  const active = useRef(key);
  useLayoutEffect(() => {
    active.current = key;
    request.current = null;
    return () => {
      active.current = null;
    };
  }, [key]);

  const isCurrent = useCallback((of: string) => active.current === of, []);
  const publish = useCallback(
    (of: string, settings: SettingsDto) => {
      if (!isCurrent(of)) return;
      revision.current += 1;
      setLastSaved({ key: of, settings });
      setRead({ key: of, settings });
    },
    [isCurrent],
  );
  const characterId = owner?.characterId;
  const reload = useCallback(() => {
    if (key === null || characterId === undefined || !isCurrent(key)) return Promise.resolve(null);
    if (request.current !== null) return request.current.result;
    const entry = { again: false, result: Promise.resolve<SettingsDto | null>(null) };
    request.current = entry;
    entry.result = (async () => {
      for (;;) {
        const started = revision.current;
        const result = await api.get(characterId).catch(() => null);
        if (request.current !== entry || !isCurrent(key)) return null;
        if (entry.again) {
          entry.again = false;
          continue;
        }
        if (started !== revision.current || result?.kind !== "ok") return null;
        const settings = result.value;
        setRead((previous) =>
          previous?.key === key && JSON.stringify(previous.settings) === JSON.stringify(settings)
            ? previous
            : { key, settings },
        );
        return settings;
      }
    })().finally(() => {
      if (request.current === entry) request.current = null;
    });
    return entry.result;
  }, [api, characterId, isCurrent, key]);

  const watch = useCallback(() => {
    watchers.current += 1;
    if (watchers.current === 1) void reload();
    return () => {
      watchers.current -= 1;
    };
  }, [reload]);

  useEffect(() => {
    if (key === null) return;
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.data !== "settings-invalidated" || watchers.current === 0 || !isCurrent(key))
        return;
      if (request.current !== null) request.current.again = true;
      else void reload();
    };
    try {
      channel.current = new BroadcastChannel("yomawari:settings:v1");
      channel.current.addEventListener("message", onMessage);
    } catch {
      // The next focus or visibility change still refreshes settings.
    }
    const onLook = () => {
      if (watchers.current > 0 && document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onLook);
    window.addEventListener("focus", onLook);
    return () => {
      channel.current?.close();
      channel.current = null;
      document.removeEventListener("visibilitychange", onLook);
      window.removeEventListener("focus", onLook);
    };
  }, [isCurrent, key, reload]);

  const notifyingApi = useMemo<SettingsApi>(
    () => ({
      get: (id) => api.get(id),
      async update(id, settings) {
        const result = await api.update(id, settings);
        if (result.kind === "ok") {
          try {
            channel.current?.postMessage("settings-invalidated");
          } catch {
            // A notification failure cannot undo a successful save.
          }
        }
        return result;
      },
    }),
    [api],
  );

  const saved = lastSaved?.key === key ? lastSaved.settings : null;
  return (
    <SettingsApiContext value={notifyingApi}>
      <SavedSettingsContext
        value={{
          owner,
          saved,
          current: read?.key === key ? read.settings : null,
          isCurrent,
          publish,
          watch,
          reload,
        }}
      >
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
