import { fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { EVERY_REPORT } from "../../domain/report-feed.service";
import type { Report, ReportPilot } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { type FeedSystem, ReportFeed } from "./report-feed.component";

const pilot = (kill: number) =>
  ({
    characterId: kill,
    name: `Pilot ${String(kill)}`,
    corporationId: null,
    corporationName: null,
    allianceId: null,
    allianceName: null,
    shipTypeId: 587,
    shipGroupId: 25,
    shipName: "Rifter",
    link: `kill/${String(kill)}`,
    seenAt: 0,
  }) satisfies ReportPilot;
const report = (systemId: number, kill: number): Report => ({
  systemId,
  source: "zkillboard",
  enemies: {
    at: 0,
    count: 1,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 1 }],
    pilots: [pilot(kill)],
  },
  losses: null,
});
const read: Reports = {
  minutes: 30,
  reports: [report(1, 10)],
  now: 60_000,
  complete: true,
  contactsMissing: false,
  loaded: true,
  failed: false,
  blockedUntil: null,
  historyFrom: null,
  truncated: false,
  personalized: true,
};
const system = (name: string): FeedSystem => ({
  name,
  securityStatus: 0.9,
  securityBand: "high",
});
const systems = new Map([
  [1, system("Jita")],
  [2, system("Perimeter")],
]);
const distances = new Map([
  [1, 0],
  [2, 1],
]);

type Props = Omit<ComponentProps<typeof ReportFeed>, "filter" | "onFilterChange">;

/** The feed with its filters held here, as the page holds them. */
function Filtered(props: Props) {
  const [filter, setFilter] = useState(EVERY_REPORT);
  return <ReportFeed {...props} filter={filter} onFilterChange={setFilter} />;
}

function show(reports: Reports, from: ReadonlyMap<number, number> | null = distances) {
  const onOpen = vi.fn();
  const feed = (value: Reports) => (
    <Filtered reports={value} systems={systems} distances={from} onOpen={onOpen} />
  );
  const { container, rerender } = render(feed(reports), { wrapper: I18nProvider });
  return {
    onOpen,
    text: () => container.textContent,
    update: (next: Reports) => {
      rerender(feed(next));
    },
    fresh: () => [...container.querySelectorAll("li[data-fresh] button")].map((b) => b.textContent),
  };
}

describe("ReportFeed", () => {
  it("lists the reports and opens a clicked one", () => {
    const { onOpen, text } = show(read);

    expect(text()).toContain("0 jumps · 1m");
    expect(text()).toContain("Source: zKillboard");
    fireEvent.click(screen.getByRole("button", { name: "Show Jita on the map" }));
    expect(onOpen).toHaveBeenCalledWith(1);
  });

  it("offers its own window only when it can be moved there", () => {
    const name = { name: "Open the feed in its own window" };
    const onDetach = vi.fn();
    const props = { reports: read, systems, distances, onOpen: vi.fn() };
    const { rerender } = render(<Filtered {...props} />, { wrapper: I18nProvider });
    expect(screen.queryByRole("button", name)).toBeNull();

    rerender(<Filtered {...props} onDetach={onDetach} />);
    fireEvent.click(screen.getByRole("button", name));

    expect(onDetach).toHaveBeenCalledOnce();
  });

  it("lights up what is new since the answer before, until the next one", () => {
    const { update, fresh } = show(read);
    expect(fresh()).toEqual([]);

    update({ ...read, reports: [report(2, 20), report(1, 10)] });
    expect(fresh()).toEqual(["Perimeter"]);

    update({ ...read, reports: [report(2, 20), report(1, 10)] });
    expect(fresh()).toEqual([]);

    update({ ...read, reports: [report(2, 20), report(1, 11)] });
    expect(fresh()).toEqual(["Jita"]);
  });

  it("puts a light out with the next answer, also one with the very same reports", () => {
    const { update, fresh } = show(read);
    const reports = [report(2, 20), report(1, 10)];
    update({ ...read, reports });
    expect(fresh()).toEqual(["Perimeter"]);

    update({ ...read, reports, now: read.now + 10_000 });

    expect(fresh()).toEqual([]);
  });

  it("lights up the first kill after an empty first answer", () => {
    // The same empty array before and with the first answer, as the hook gives it.
    const reports: Reports["reports"] = [];
    const { update, fresh } = show({ ...read, reports, loaded: false });
    update({ ...read, reports });

    update({ ...read, reports: [report(1, 10)] });

    expect(fresh()).toEqual(["Jita"]);
  });

  it("lights nothing up with the first answer", () => {
    const { update, fresh } = show({ ...read, reports: [], loaded: false });

    update(read);

    expect(fresh()).toEqual([]);
  });

  it("says it is loading or could not load, and claims nothing", () => {
    const none = { ...read, reports: [], loaded: false, complete: false };
    const { text, update } = show(none);
    expect(text()).toContain("Loading reports…");

    update({ ...none, failed: true });

    expect(screen.getByRole("alert").textContent).toBe("Could not load reports.");
    expect(text()).not.toContain("No reports");
  });

  it("says until when zKillboard blocks the live feed, instead of a mere failure", () => {
    const blockedUntil = new Date(2026, 11, 12, 13, 5).getTime();
    show({ ...read, failed: true, blockedUntil });

    expect(screen.getByRole("alert").textContent).toBe(
      "zKillboard has blocked the live feed until 13:05. No new reports before then.",
    );
  });

  it("says what it does not know about an answer", () => {
    const { text } = show(
      {
        ...read,
        reports: [],
        complete: false,
        failed: true,
        historyFrom: read.now - 4 * 60_000,
        truncated: true,
        personalized: false,
      },
      null,
    );

    expect(text()).toContain("Could not refresh, showing older data.");
    expect(text()).toContain("History is still loading: only the last 4 min so far.");
    expect(text()).toContain("some are left out");
    expect(text()).toContain("friends are not told apart");
    expect(text()).toContain("Jumps need your character's location.");
    expect(text()).toContain("No reports to show while the refresh is failing.");
    expect(text()).toContain("This does not mean anywhere is safe.");
  });

  it("says when the contacts could not be read", () => {
    const { text } = show({ ...read, personalized: false, contactsMissing: true });

    expect(text()).toContain("friends may show as enemies");
  });

  it("counts what the filters hide", () => {
    const far = new Map([
      [1, 0],
      [2, 2],
    ]);
    const { text } = show({ ...read, reports: [report(1, 10), report(2, 20)] }, far);
    expect(text()).not.toContain("Showing");

    fireEvent.change(screen.getByRole("combobox", { name: "Distance" }), {
      target: { value: "1" },
    });

    expect(text()).toContain("Showing 1 of 2");
  });

  it("says why there are no jumps from a system without stargates", () => {
    const { container } = render(
      <Filtered reports={read} systems={systems} distances={null} noGates onOpen={vi.fn()} />,
      { wrapper: I18nProvider },
    );

    expect(container.textContent).toContain("without stargates");
    expect(container.textContent).not.toContain("need your character");
  });

  it("says nothing was received yet while the server is warming up", () => {
    const { text } = show({ ...read, reports: [], complete: false, historyFrom: 0 });

    expect(text()).toContain("No reports to show yet.");
  });

  it("does not call a quiet or filtered-out list safe", () => {
    const { text, update } = show({ ...read, reports: [] });
    expect(text()).toContain("No reports in the last 30 minutes.");
    expect(text()).toContain("This does not mean anywhere is safe.");

    update(read);
    fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), {
      target: { value: "losses" },
    });

    expect(text()).toContain("No reports match the filters.");
    expect(text()).toContain("This does not mean anywhere is safe.");
  });
});
