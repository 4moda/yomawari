import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppPage } from "./presentation/app.page";
import { I18nProvider } from "./presentation/i18n-provider.component";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("#root element is missing from index.html");
}

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <AppPage />
    </I18nProvider>
  </StrictMode>,
);
