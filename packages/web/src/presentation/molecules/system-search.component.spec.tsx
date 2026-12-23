import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemSearch, type SystemSearchProps } from "./system-search.component";

const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
} as const;

function show(
  matches: SystemSearchProps["matches"],
  text = "ji",
  status: SystemSearchProps["status"] = "ok",
) {
  const handlers = { onTextChange: vi.fn(), onPick: vi.fn() };
  render(<SystemSearch text={text} matches={matches} status={status} {...handlers} />, {
    wrapper: I18nProvider,
  });
  return handlers;
}

describe("SystemSearch", () => {
  it("reports what is typed", () => {
    const { onTextChange } = show(null, "");

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jit" } });

    expect(onTextChange).toHaveBeenCalledWith("jit");
  });

  it("lists the matches with their security and reports the picked one", () => {
    const { onPick } = show([jita]);

    fireEvent.click(screen.getByRole("button", { name: "Jita 0.9" }));

    expect(onPick).toHaveBeenCalledWith(jita);
  });

  it("has the focus as it appears", () => {
    show(null, "");

    expect(document.activeElement).toBe(screen.getByLabelText("Find a system"));
  });

  it("picks the first match on Enter", () => {
    const { onPick } = show([jita]);

    fireEvent.keyDown(screen.getByLabelText("Find a system"), { key: "Enter" });

    expect(onPick).toHaveBeenCalledWith(jita);
  });

  it("says when nothing matches", () => {
    show([]);

    expect(screen.getByText("No systems found.")).toBeDefined();
  });

  it("says when there are no systems to search", () => {
    show([], "ji", "error");

    expect(screen.getByRole("alert").textContent).toBe("The search failed. Try again.");
  });

  it("says nothing while the systems load", () => {
    show([], "ji", "loading");

    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("No systems found.")).toBeNull();
  });
});
