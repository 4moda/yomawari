import { createInstance } from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import common from "../../locales/en/common.json";

// One i18next instance with the bundled English texts. The resources are inline,
// so init finishes synchronously and the first render already has the texts.
const i18n = createInstance();
void i18n.init({
  lng: "en",
  fallbackLng: "en",
  ns: ["common"],
  defaultNS: "common",
  resources: { en: { common } },
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes already
});

/** Gives every component below it the texts from locales/ (useTranslation). */
export function I18nProvider({ children }: { children: ReactNode }) {
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
