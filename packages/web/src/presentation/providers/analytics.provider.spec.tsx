import { render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider, useAnalyticsChoice, useCountProblem } from "./analytics.provider";

const allowed: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  count: () => undefined,
  countProblem: () => undefined,
  configure: () => undefined,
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

  it("counts a problem only when there is one", () => {
    const countProblem = vi.fn();
    function Kills({ failed }: { readonly failed: boolean }) {
      useCountProblem("kills_load", failed);
      return null;
    }
    const page = (failed: boolean) => (
      <AnalyticsProvider analytics={{ ...allowed, countProblem }}>
        <Kills failed={failed} />
      </AnalyticsProvider>
    );
    const { rerender } = render(page(false));
    expect(countProblem).not.toHaveBeenCalled();
    rerender(page(true));
    expect(countProblem).toHaveBeenCalledExactlyOnceWith("kills_load");
  });
});
