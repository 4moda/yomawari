import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SystemSearchResponse } from "@yomawari/shared/map";
import type { LoadState } from "../hooks/use-api-result.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemSearch } from "./system-search.component";

const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
} as const;

function show(result: LoadState<SystemSearchResponse>, text = "ji") {
  const handlers = { onTextChange: vi.fn(), onPick: vi.fn() };
  render(<SystemSearch text={text} result={result} {...handlers} />, { wrapper: I18nProvider });
  return handlers;
}

describe("SystemSearch", () => {
  it("reports what is typed", () => {
    const { onTextChange } = show({ status: "idle" }, "");

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jit" } });

    expect(onTextChange).toHaveBeenCalledWith("jit");
  });

  it("lists the matches with their security and reports the picked one", () => {
    const { onPick } = show({ status: "ok", value: { systemMatches: [jita] } });

    fireEvent.click(screen.getByRole("button", { name: "Jita 0.9" }));

    expect(onPick).toHaveBeenCalledWith(jita);
  });

  it("has the focus as it appears", () => {
    show({ status: "idle" }, "");

    expect(document.activeElement).toBe(screen.getByLabelText("Find a system"));
  });

  it("picks the first match on Enter", () => {
    const { onPick } = show({ status: "ok", value: { systemMatches: [jita] } });

    fireEvent.keyDown(screen.getByLabelText("Find a system"), { key: "Enter" });

    expect(onPick).toHaveBeenCalledWith(jita);
  });

  it("keeps the last results while the next search loads, but does not allow stale picks", () => {
    const { onPick } = show({ status: "loading", last: { systemMatches: [jita] } });

    fireEvent.keyDown(screen.getByLabelText("Find a system"), { key: "Enter" });

    const stale = screen.getByRole<HTMLButtonElement>("button", { name: "Jita 0.9" });
    fireEvent.click(stale);
    expect(stale.disabled).toBe(true);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("says when nothing matches", () => {
    show({ status: "ok", value: { systemMatches: [] } });

    expect(screen.getByText("No systems found.")).toBeDefined();
  });

  it("says when the search failed", () => {
    show({ status: "error", code: "internal" });

    expect(screen.getByRole("alert").textContent).toBe("The search failed. Try again.");
  });

  it("shows no list while the first search loads", () => {
    show({ status: "loading", last: null });

    expect(screen.queryByRole("list")).toBeNull();
  });
});
