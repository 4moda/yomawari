import { render, screen } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "./i18n-provider.component";

function AppTitle() {
  const { t } = useTranslation();
  return <p>{t("app.title")}</p>;
}

describe("I18nProvider", () => {
  it("gives its children the English texts on the first render", () => {
    render(
      <I18nProvider>
        <AppTitle />
      </I18nProvider>,
    );

    expect(screen.getByText("yomawari")).toBeDefined();
  });
});
