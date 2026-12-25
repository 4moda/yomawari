import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider, useAnalyticsChoice } from "./analytics.provider";

const allowed: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  subscribe: () => () => undefined,
};

function Choice() {
  return <p>{String(useAnalyticsChoice())}</p>;
}

describe("AnalyticsProvider", () => {
  it("does not know the answer in the static HTML", () => {
    const html = renderToString(
      <AnalyticsProvider analytics={allowed}>
        <Choice />
      </AnalyticsProvider>,
    );
    expect(html).toBe("<p>unknown</p>");
  });
});
