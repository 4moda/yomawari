import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FeedFilter } from "../../domain/report-feed.service";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportFeedControls } from "./report-feed-controls.component";

const filter: FeedFilter = { sort: "nearest", kind: "all", maxJumps: 5, characterId: null };

function show(located: boolean) {
  const onChange = vi.fn<(next: FeedFilter) => void>();
  render(<ReportFeedControls filter={filter} onChange={onChange} located={located} />, {
    wrapper: I18nProvider,
  });
  const select = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
  return { onChange, select };
}

describe("ReportFeedControls", () => {
  it("reports each change of the sort and the filters", () => {
    const { onChange, select } = show(true);

    fireEvent.change(select("Sort"), { target: { value: "newest" } });
    fireEvent.change(select("Source"), { target: { value: "killmail" } });
    fireEvent.change(select("Distance"), { target: { value: "" } });

    expect(onChange.mock.calls.map(([next]) => next)).toEqual([
      { ...filter, sort: "newest" },
      { ...filter, kind: "killmail" },
      { ...filter, maxJumps: null },
    ]);
  });

  it("offers whose jumps count only when there are several characters", () => {
    show(true);
    expect(screen.queryByRole("combobox", { name: "Character" })).toBeNull();
    cleanup();

    const onChange = vi.fn();
    render(
      <ReportFeedControls
        filter={{ ...filter, characterId: 2 }}
        onChange={onChange}
        located
        characters={[
          { id: 1, name: "Main" },
          { id: 2, name: "Scout" },
        ]}
      />,
      { wrapper: I18nProvider },
    );
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Character" });
    expect(select.value).toBe("2");
    fireEvent.change(select, { target: { value: "1" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...filter, characterId: 1 });
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...filter, characterId: null });
  });

  it("offers no jumps and no nearest sort without a known location", () => {
    const { select } = show(false);

    expect(select("Sort").value).toBe("newest");
    expect(screen.getByRole<HTMLOptionElement>("option", { name: "Nearest" }).disabled).toBe(true);
    expect(select("Distance").disabled).toBe(true);
    expect(select("Distance").value).toBe("");
  });
});
