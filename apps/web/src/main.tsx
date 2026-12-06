import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppPage } from "./presentation/pages/app.page";
import { I18nProvider } from "./presentation/providers/i18n.provider";
import "./presentation/styles/global.scss";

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
