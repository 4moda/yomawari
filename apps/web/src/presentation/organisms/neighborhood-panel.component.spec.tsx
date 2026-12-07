import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NeighborhoodResponse, NeighborhoodResponseSystem } from "@yomawari/shared/map";
import type { LoadState } from "../hooks/use-api-result.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { NeighborhoodPanel } from "./neighborhood-panel.component";

function system(id: number, name: string, point: NeighborhoodResponseSystem["point"]) {
  return { id, name, securityStatus: 0.9, securityBand: "high", distance: 0, point } as const;
}

function neighborhood(...systems: NeighborhoodResponseSystem[]): LoadState<NeighborhoodResponse> {
  const value = {
    start: systems[0]?.id ?? 0,
    box: { width: 1000, height: 1000 },
    systems,
    connections: [],
    sdeBuildNumber: 1,
  };
  return { status: "ok", value };
}

function show(result: LoadState<NeighborhoodResponse>) {
  render(<NeighborhoodPanel result={result} jumps={3} onPick={vi.fn()} />, {
    wrapper: I18nProvider,
  });
}

describe("NeighborhoodPanel", () => {
  it("asks for a system before one is picked", () => {
    show({ status: "idle" });

    expect(screen.getByText("Search for a system to see the map around it.")).toBeDefined();
  });

  it("says it is loading", () => {
    show({ status: "loading", last: null });

    expect(screen.getByRole("status").textContent).toBe("Loading the map…");
  });

  it("keeps the last map mounted while the next one loads, and says it is loading", () => {
    const last = neighborhood(system(1, "Jita", { x: 500, y: 500 }));
    if (last.status !== "ok") throw new Error("not ok");
    const { rerender } = render(<NeighborhoodPanel result={last} jumps={3} onPick={vi.fn()} />, {
      wrapper: I18nProvider,
    });
    const map = screen.getByRole("group", { name: "Star map" });

    rerender(
      <NeighborhoodPanel
        result={{ status: "loading", last: last.value }}
        jumps={5}
        onPick={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Jita 0.9" })).toBeDefined();
    expect(screen.getByRole("group", { name: "Star map" })).toBe(map);
    expect(screen.getByRole("status").textContent).toBe("Loading the map…");
    // No summary that would count the old map against the new jumps.
    expect(screen.queryByText(/jump range/)).toBeNull();
  });

  it("tells a system that is not on the map from other errors", () => {
    show({ status: "error", code: "notFound" });
    expect(screen.getByRole("alert").textContent).toBe("That system is not on the map.");
  });

  it("asks to try again after other errors", () => {
    show({ status: "error", code: "internal" });
    expect(screen.getByRole("alert").textContent).toBe("Could not load the map. Try again.");
  });

  it("names the centre system with its security and counts the systems", () => {
    show(neighborhood(system(1, "Jita", { x: 500, y: 500 }), system(2, "Perimeter", null)));

    expect(screen.getByRole("heading", { level: 2, name: "Jita 0.9" })).toBeDefined();
    expect(screen.getByText("2 systems in a 3-jump range")).toBeDefined();
    expect(screen.getByRole("group", { name: "Star map" })).toBeDefined();
  });

  it("has no map for wormhole space", () => {
    show(neighborhood(system(31000005, "Thera", null)));

    expect(screen.getByText("No map for wormhole space.")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
