import { createRoot } from "react-dom/client";
import { I18nProvider } from "./presentation/providers/i18n.provider";
import "./presentation/styles/global.scss";

// A build-time condition keeps the landing page and its assets out of the desktop bundle.
if (import.meta.env.MODE !== "desktop" && window.location.pathname === "/") {
  const { LandingPage } = await import("./presentation/pages/landing.page");
  const root = document.getElementById("root");
  if (root === null) throw new Error("#root element is missing from index.html");
  createRoot(root).render(
    <I18nProvider>
      <LandingPage />
    </I18nProvider>,
  );
} else {
  await import("./main");
}
