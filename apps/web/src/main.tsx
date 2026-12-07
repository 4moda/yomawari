import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MapApiClient } from "./infrastructure/map-api.client";
import { UniverseFileClient } from "./infrastructure/universe-file.client";
import { AppPage } from "./presentation/pages/app.page";
import { I18nProvider } from "./presentation/providers/i18n.provider";
import { MapApiProvider } from "./presentation/providers/map-api.provider";
import { UniverseSourceProvider } from "./presentation/providers/universe-source.provider";
import "./presentation/styles/global.scss";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("#root element is missing from index.html");
}

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <MapApiProvider api={new MapApiClient()}>
        <UniverseSourceProvider source={new UniverseFileClient()}>
          <AppPage />
        </UniverseSourceProvider>
      </MapApiProvider>
    </I18nProvider>
  </StrictMode>,
);
