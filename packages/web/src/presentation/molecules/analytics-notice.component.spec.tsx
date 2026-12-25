import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Analytics, AnalyticsChoice } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { AnalyticsNotice } from "./analytics-notice.component";

const notice = () => screen.queryByRole("region", { name: "Cookies" });

function fakeAnalytics(): Analytics {
  let choice: AnalyticsChoice = null;
  let changed: () => void = () => undefined;
  return {
    choice: () => choice,
    choose: (answer) => {
      choice = answer;
      changed();
    },
    forget: () => undefined,
    count: () => undefined,
    countProblem: () => undefined,
    configure: () => undefined,
    subscribe: (onChange) => {
      changed = onChange;
      return () => undefined;
    },
  };
}

function show(analytics: Analytics | null) {
  render(
    <I18nProvider>
      <AnalyticsProvider analytics={analytics}>
        <AnalyticsNotice />
      </AnalyticsProvider>
    </I18nProvider>,
  );
}

describe("AnalyticsNotice", () => {
  it.each([
    ["Essential only", "refused"],
    ["Accept all", "allowed"],
  ])("asks until %s is pressed", (button, answer) => {
    const analytics = fakeAnalytics();
    show(analytics);
    expect(notice()).not.toBeNull();
    expect(screen.getByRole("link", { name: "What is sent" }).getAttribute("href")).toBe(
      "/map#/about",
    );

    fireEvent.click(screen.getByRole("button", { name: button }));

    expect(analytics.choice()).toBe(answer);
    expect(notice()).toBeNull();
  });

  it("asks nothing without analytics", () => {
    show(null);
    expect(notice()).toBeNull();
  });
});
