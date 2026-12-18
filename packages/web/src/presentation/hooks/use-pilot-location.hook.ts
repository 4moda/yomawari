import type { AuthSession } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";
import { useLocationApi } from "../providers/location-api.provider";

export type PilotLocation =
  | { readonly kind: "waiting" | "unknown" }
  | { readonly kind: "located"; readonly systemId: number; readonly observedAt: number };
const WAITING: PilotLocation = { kind: "waiting" };
const UNKNOWN: PilotLocation = { kind: "unknown" };

/** No polling or local log source in the preview. On visibility return, revalidate selection
 * before asking for Location again. Older reads can never publish after an invalidation. */
export function usePilotLocation(
  session: AuthSession,
  generation: number,
  switching: boolean,
  authApi: Pick<AuthApi, "me"> | undefined,
  {
    sharedSettings = false,
    characterAnsiblex = false,
    staticUniverseMap = false,
    latestSnapshot = false,
    onlineRoster = false,
    browserIntel = false,
  }: {
    readonly sharedSettings?: boolean;
    readonly characterAnsiblex?: boolean;
    readonly staticUniverseMap?: boolean;
    readonly latestSnapshot?: boolean;
    readonly onlineRoster?: boolean;
    readonly browserIntel?: boolean;
  } = {},
) {
  const locationApi = useLocationApi();
  const { characterId, createdAt } = session;
  const scope = `${String(characterId)}:${createdAt}:${String(generation)}`;
  const [proof, setProof] = useState<{
    readonly scope: string;
    readonly location: PilotLocation;
    readonly epoch: number | null;
  }>(() => ({ scope, location: WAITING, epoch: document.visibilityState === "hidden" ? null : 0 }));

  useEffect(() => {
    if (switching) return;
    let epoch = 0;
    const refresh = async (verify: boolean) => {
      const request = ++epoch;
      setProof({
        scope,
        location: WAITING,
        epoch: verify || document.visibilityState === "hidden" ? null : 0,
      });
      if (document.visibilityState === "hidden") return;
      try {
        if (verify) {
          const me = await authApi?.me();
          if (request !== epoch) return;
          if (me?.kind !== "ok") {
            setProof((current) => ({ ...current, location: UNKNOWN }));
            return;
          }
          if (
            !me.value.loginAvailable ||
            me.value.rosterAvailable !== true ||
            me.value.selectionGeneration !== generation ||
            me.value.session?.characterId !== characterId ||
            me.value.session.createdAt !== createdAt ||
            (me.value.sharedSettingsAvailable === true) !== sharedSettings ||
            (me.value.characterAnsiblexAvailable === true) !== characterAnsiblex ||
            (me.value.staticUniverseMapAvailable === true) !== staticUniverseMap ||
            (me.value.latestSnapshotAvailable === true) !== latestSnapshot ||
            (me.value.onlineRosterLocationsAvailable === true) !== onlineRoster ||
            (me.value.browserIntelAvailable === true) !== browserIntel
          ) {
            window.location.reload();
            return;
          }
          setProof({ scope, location: WAITING, epoch: request });
        }
        const result = await locationApi.current(characterId);
        if (request !== epoch) return;
        setProof((current) => ({
          ...current,
          location:
            result.kind === "ok"
              ? { kind: "located", systemId: result.value.systemId, observedAt: Date.now() }
              : UNKNOWN,
        }));
      } catch {
        if (request === epoch) setProof((current) => ({ ...current, location: UNKNOWN }));
      }
    };
    const visibilityChanged = () => {
      void refresh(true);
    };
    void refresh(false);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      epoch += 1;
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [
    authApi,
    browserIntel,
    characterAnsiblex,
    characterId,
    createdAt,
    generation,
    locationApi,
    latestSnapshot,
    onlineRoster,
    scope,
    sharedSettings,
    staticUniverseMap,
    switching,
  ]);

  const usable = !switching && proof.scope === scope;
  return {
    location: usable ? proof.location : WAITING,
    selectionVerified: usable && proof.epoch !== null,
    verifiedEpoch: usable ? proof.epoch : null,
  };
}
