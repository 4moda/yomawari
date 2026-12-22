import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ActivityApiClient } from "./infrastructure/activity-api.client";
import { AuthApiClient } from "./infrastructure/auth-api.client";
import { DiplomacyApiClient } from "./infrastructure/diplomacy-api.client";
import { BrowserLogFolders } from "./infrastructure/browser-log-folder.repository";
import { GameClientApiClient } from "./infrastructure/game-client-api.client";
import { createIntelSession } from "./infrastructure/intel-session.client";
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
import { ActiveTabPage } from "./presentation/pages/active-tab.page";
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

const auth = new AuthApiClient();
const standings = new LocalStandingClient();
const localIntel = new LocalIntelClient(() => intelSession.currentOwner(), standings);
const intelSession = createIntelSession(standings, localIntel);

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <ActiveTabPage>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={new SettingsApiClient()}>
            <JumpBridgesApiProvider api={new JumpBridgesApiClient()}>
              <DiplomacyApiProvider api={new DiplomacyApiClient()}>
                <ActivityApiProvider
                  api={new ActivityApiClient(undefined, standings, auth.takeInitialStream)}
                >
                  <ThreatApiProvider api={new ThreatApiClient(intelSession.intelApi)}>
                    <LocationApiProvider api={new LocationApiClient()}>
                      <MapApiProvider api={new MapApiClient()}>
                        <UniverseSourceProvider source={new UniverseFileClient()}>
                          <IntelLogsProvider
                            folders={new BrowserLogFolders()}
                            api={intelSession.ingestApi}
                            timer={new WorkerPollTimer()}
                          >
                            <IntelApiProvider api={intelSession.intelApi}>
                              <AlertsProvider
                                timer={new WorkerPollTimer()}
                                sound={new WebAudioAlertSound()}
                              >
                                <GameClientApiProvider api={new GameClientApiClient()}>
                                  <SitePage
                                    setIntelOwner={intelSession.setSession}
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
      </ActiveTabPage>
    </I18nProvider>
  </StrictMode>,
);
