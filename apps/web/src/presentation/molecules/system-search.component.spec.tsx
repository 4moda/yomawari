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
    const { onPick } = show({ status: "ok", value: { systems: [jita] } });

    const button = screen.getByRole("button", { name: /^Jita/ });
    expect(button.textContent).toBe("Jita0.9");
    fireEvent.click(button);

    expect(onPick).toHaveBeenCalledWith(jita);
  });

  it("says when nothing matches", () => {
    show({ status: "ok", value: { systems: [] } });

    expect(screen.getByText("No systems found.")).toBeDefined();
  });

  it("says when the search failed", () => {
    show({ status: "error", code: "internal" });

    expect(screen.getByRole("alert").textContent).toBe("The search failed. Try again.");
  });

  it("shows no list while idle or loading", () => {
    show({ status: "loading" });

    expect(screen.queryByRole("list")).toBeNull();
  });
});
