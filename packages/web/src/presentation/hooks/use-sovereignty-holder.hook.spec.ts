import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { useSovereigntyHolder } from "./use-sovereignty-holder.hook";

const holder = { allianceId: 99000001, name: "Some Alliance", ticker: "SOME" };

function render(enabled: boolean) {
  const api = {
    sovereignty: vi.fn<DiplomacyApi["sovereignty"]>(),
    holder: vi.fn<DiplomacyApi["holder"]>(() => Promise.resolve({ kind: "ok", value: { holder } })),
  };
  const view = renderHook((systemId: number) => useSovereigntyHolder(systemId, enabled), {
    initialProps: 30004759,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(DiplomacyApiProvider, { api, children }),
  });
  return { api, ...view };
}

describe("useSovereigntyHolder", () => {
  it("loads the holder, and drops it with the system", async () => {
    const { api, result, rerender } = render(true);
    await waitFor(() => {
      expect(result.current).toEqual(holder);
    });

    api.holder.mockReturnValue(new Promise(() => undefined));
    rerender(30000142);

    expect(result.current).toBeNull();
  });

  it("asks nothing while not enabled", () => {
    const { api, result } = render(false);

    expect(result.current).toBeNull();
    expect(api.holder).not.toHaveBeenCalled();
  });
});
