import type { AuthSession } from "@yomawari/shared/auth";
import { streamSessionKey } from "./application/activity-api.port";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { IngestApi } from "./application/ingest-api.port";
import type { IntelApi } from "./application/intel-api.port";
import { ActivityApiClient } from "./infrastructure/activity-api.client";
import { AuthApiClient } from "./infrastructure/auth-api.client";
import { DiplomacyApiClient } from "./infrastructure/diplomacy-api.client";
import { BrowserLogFolders } from "./infrastructure/browser-log-folder.repository";
import { GameClientApiClient } from "./infrastructure/game-client-api.client";
import { JumpBridgesApiClient } from "./infrastructure/jump-bridges-api.client";
import { LocalStandingClient } from "./infrastructure/local-standing.client";
import { LocalIntelClient } from "./infrastructure/local-intel.client";
import { loadLatestSnapshot } from "./infrastructure/latest-snapshot.client";
import { LocationApiClient } from "./infrastructure/location-api.client";
import { MapApiClient } from "./infrastructure/map-api.client";
import { SettingsApiClient } from "./infrastructure/settings-api.client";
import { ThreatApiClient } from "./infrastructure/threat-api.client";
import { UniverseFileClient } from "./infrastructure/universe-file.client";
import { WebAudioAlertSound } from "./infrastructure/web-audio-alert-sound.client";
import { WorkerPollTimer } from "./infrastructure/worker-timer.client";
import { SitePage } from "./presentation/pages/site.page";
import { ActivityApiProvider } from "./presentation/providers/activity-api.provider";
import { AlertsProvider } from "./presentation/providers/alerts.provider";
import { AuthApiProvider } from "./presentation/providers/auth-api.provider";
import { DiplomacyApiProvider } from "./presentation/providers/diplomacy-api.provider";
import { GameClientApiProvider } from "./presentation/providers/game-client-api.provider";
import { I18nProvider } from "./presentation/providers/i18n.provider";
import { IntelApiProvider } from "./presentation/providers/intel-api.provider";
import { IntelLogsProvider } from "./presentation/providers/intel-logs.provider";
import { JumpBridgesApiProvider } from "./presentation/providers/jump-bridges-api.provider";
import { LocationApiProvider } from "./presentation/providers/location-api.provider";
import { MapApiProvider } from "./presentation/providers/map-api.provider";
import { SettingsApiProvider } from "./presentation/providers/settings-api.provider";
import { ThreatApiProvider } from "./presentation/providers/threat-api.provider";
import { UniverseSourceProvider } from "./presentation/providers/universe-source.provider";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("#root element is missing from index.html");
}

let intelOwner: number | null = null;
const auth = new AuthApiClient();
const standings = new LocalStandingClient();
const diplomacy = new DiplomacyApiClient(undefined, standings);
const localIntel = new LocalIntelClient(() => intelOwner, standings);
let intelSessionKey: string | null = null;
function setIntelOwner(session: AuthSession | null): void {
  const characterId = session?.characterId ?? null;
  const key = session === null ? null : streamSessionKey(session);
  if (intelOwner === characterId && intelSessionKey === key) return;
  intelOwner = characterId;
  intelSessionKey = key;
  standings.setSession(characterId, session?.createdAt ?? null);
  diplomacy.resetSession(session === null ? 0 : Date.parse(session.expiresAt));
  localIntel.setSession();
}

const ingestApi: IngestApi = {
  async post(events, characterId) {
    if (characterId !== intelOwner) return { kind: "error", code: "unauthorized" };
    try {
      await localIntel.ingest(characterId, events);
      return { kind: "ok", value: { accepted: events.length, duplicates: 0, ignored: 0 } };
    } catch {
      return { kind: "error", code: "internal" };
    }
  },
};

const intelApi: IntelApi = {
  subscribeToProof: standings.subscribe,
  getProofRevision: standings.getRevision,
  async reports(minutes, characterId) {
    if (characterId === undefined || characterId !== intelOwner)
      return { kind: "error", code: "unauthorized" };
    try {
      return { kind: "ok", value: await localIntel.reports(characterId, minutes) };
    } catch {
      return { kind: "error", code: "internal" };
    }
  },
};

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <AuthApiProvider api={auth}>
        <SettingsApiProvider api={new SettingsApiClient()}>
          <JumpBridgesApiProvider api={new JumpBridgesApiClient()}>
            <DiplomacyApiProvider api={diplomacy}>
              <ActivityApiProvider
                api={new ActivityApiClient(undefined, standings, auth.takeInitialStream)}
              >
                <ThreatApiProvider api={new ThreatApiClient(intelApi)}>
                  <LocationApiProvider api={new LocationApiClient()}>
                    <MapApiProvider api={new MapApiClient()}>
                      <UniverseSourceProvider source={new UniverseFileClient()}>
                        <IntelLogsProvider
                          folders={new BrowserLogFolders()}
                          api={ingestApi}
                          timer={new WorkerPollTimer()}
                        >
                          <IntelApiProvider api={intelApi}>
                            <AlertsProvider
                              timer={new WorkerPollTimer()}
                              sound={new WebAudioAlertSound()}
                            >
                              <GameClientApiProvider api={new GameClientApiClient()}>
                                <SitePage
                                  setIntelOwner={setIntelOwner}
                                  latestSnapshotSource={loadLatestSnapshot}
                                />
                              </GameClientApiProvider>
                            </AlertsProvider>
                          </IntelApiProvider>
                        </IntelLogsProvider>
                      </UniverseSourceProvider>
                    </MapApiProvider>
                  </LocationApiProvider>
                </ThreatApiProvider>
              </ActivityApiProvider>
            </DiplomacyApiProvider>
          </JumpBridgesApiProvider>
        </SettingsApiProvider>
      </AuthApiProvider>
    </I18nProvider>
  </StrictMode>,
);
