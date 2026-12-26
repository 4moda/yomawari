import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { DEFAULT_FEED_FILTER } from "../../domain/report-feed.service";
import type { KillRecord, ReportPilot } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { type FeedSystem, ReportFeed } from "./report-feed.component";

const pilot = (characterId: number) =>
  ({
    characterId,
    name: `Pilot ${String(characterId)}`,
    corporationId: null,
    corporationName: null,
    allianceId: null,
    allianceName: null,
    shipTypeId: 587,
    shipGroupId: 25,
    shipName: "Rifter",
    link: `kill/${String(characterId)}`,
    seenAt: 0,
  }) satisfies ReportPilot;
const kill = (systemId: number, killmailId: number): KillRecord => ({
  killmailId,
  systemId,
  at: 0,
  pod: null,
  victim: { ...pilot(killmailId), standing: "neutral" },
  attackers: { at: 0, count: 0, friendlyCount: 0, ships: [], pilots: [] },
});
const read: Reports = {
  minutes: 30,
  reports: [],
  records: [kill(1, 10)],
  recordsTruncated: false,
  clockOffset: 0,
  now: 60_000,
  complete: true,
  contactsMissing: false,
  contactsLoading: false,
  loaded: true,
  failed: false,
  blockedUntil: null,
  staleSince: null,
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
  const [filter, setFilter] = useState(DEFAULT_FEED_FILTER);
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

beforeEach(() => {
  vi.setSystemTime(60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReportFeed", () => {
  it("waits for distances before showing the first filtered list", () => {
    const reports = { ...read, records: [kill(1, 10), kill(2, 20)] };
    const props = { reports, systems, onOpen: vi.fn() };
    const { rerender } = render(<Filtered {...props} distances={undefined} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByText("Loading reports…")).toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("Jumps need your character's location.")).toBeNull();

    rerender(<Filtered {...props} distances={new Map([[1, 0]])} />);
    expect(screen.getByText("Jita")).toBeDefined();
    expect(screen.queryByText("Perimeter")).toBeNull();

    rerender(<Filtered {...props} distances={null} />);
    expect(screen.getByText("Perimeter")).toBeDefined();
  });

  it("shows newest first at any distance without waiting for a location", () => {
    render(
      <ReportFeed
        reports={read}
        systems={systems}
        distances={undefined}
        filter={{ sort: "newest", maxJumps: null, kind: "killmail", characterId: null }}
        onFilterChange={vi.fn()}
        onOpen={vi.fn()}
      />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByText("Jita")).toBeDefined();
  });

  it("lists the reports and opens a clicked one", () => {
    const { onOpen, text } = show(read);

    expect(text()).toContain("0 jumps · 1:00");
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

  it("replaces the fresh batch only when another sighting arrives", () => {
    const { update, fresh } = show(read);
    expect(fresh()).toEqual([]);

    update({ ...read, records: [kill(2, 20), kill(1, 10)] });
    expect(fresh()).toEqual(["Perimeter"]);

    update({ ...read, records: [kill(2, 20), kill(1, 10)] });
    expect(fresh()).toEqual(["Perimeter"]);

    update({ ...read, records: [kill(2, 20), kill(1, 11), kill(1, 10)] });
    expect(fresh()).toEqual(["Jita"]);
  });

  it("expires the indicator even with fixed report time and no newer feed answer", async () => {
    vi.useFakeTimers();
    const { update, fresh } = show(read);
    const records = [kill(2, 20), kill(1, 10)];
    update({ ...read, records });
    expect(fresh()).toEqual(["Perimeter"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_999);
    });
    update({
      ...read,
      records: records.map((record) => ({
        ...record,
        victim: { ...record.victim, standing: "friendly" },
      })),
    });
    expect(fresh()).toEqual(["Perimeter"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fresh()).toEqual([]);
  });

  it("gives each genuinely new batch the full interval", async () => {
    vi.useFakeTimers();
    const { update, fresh } = show(read);
    update({ ...read, records: [kill(2, 20), kill(1, 10)] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    update({ ...read, records: [kill(2, 20), kill(1, 11), kill(1, 10)] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fresh()).toEqual(["Jita"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fresh()).toEqual([]);
  });

  it("marks a new kill even before the first Intel answer arrives", () => {
    const { update, fresh } = show({ ...read, intelPending: true });
    const records = [kill(2, 20), kill(1, 10)];
    update({ ...read, intelPending: true, records });
    expect(fresh()).toEqual(["Perimeter"]);
    update({ ...read, intelPending: false, records });
    expect(fresh()).toEqual(["Perimeter"]);
  });

  it("clears the highlight when the session's reports reset", () => {
    const { update, fresh } = show(read);
    const records = [kill(2, 20), kill(1, 10)];
    update({ ...read, records });
    expect(fresh()).toEqual(["Perimeter"]);
    update({ ...read, loaded: false, records: [] });
    expect(fresh()).toEqual([]);
    update({ ...read, records });
    expect(fresh()).toEqual([]);
  });

  it("lights up the first kill after an empty first answer", () => {
    // The same empty array before and with the first answer, as the hook gives it.
    const records: Reports["records"] = [];
    const { update, fresh } = show({ ...read, records, loaded: false });
    update({ ...read, records });

    update({ ...read, records: [kill(1, 10)] });

    expect(fresh()).toEqual(["Jita"]);
  });

  it("lights nothing up with the first answer", () => {
    const { update, fresh } = show({ ...read, records: [], loaded: false });

    update(read);

    expect(fresh()).toEqual([]);
  });

  it("says it is loading or could not load, and claims nothing", () => {
    const none = { ...read, records: [], loaded: false, complete: false };
    const { text, update } = show(none);
    expect(text()).toContain("Loading reports…");

    update({ ...none, failed: true });

    expect(screen.getByRole("alert").textContent).toBe("Could not load reports.");
    expect(text()).not.toContain("No reports");
  });

  it("says until when the server is blocked from the live feed, instead of a mere failure", () => {
    const blockedUntil = new Date(2026, 11, 12, 13, 5).getTime();
    show({ ...read, failed: true, blockedUntil });

    expect(screen.getByRole("alert").textContent).toBe(
      "The live killmail feed is blocked until 13:05. No new reports before then.",
    );
  });

  it("says what it does not know about an answer", () => {
    const { text } = show(
      {
        ...read,
        records: [],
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

  it("says since when the reports are out of date, in place of the vaguer notes", () => {
    const { text } = show({
      ...read,
      records: [],
      complete: false,
      failed: true,
      historyFrom: read.now - 4 * 60_000,
      staleSince: Date.parse("2026-12-12T09:05:00Z"),
    });

    expect(screen.getByRole("alert").textContent).toBe(
      "Kill reports are out of date. Last update: Dec 12, 09:05 EVE.",
    );
    expect(text()).not.toContain("History is still loading");
    expect(text()).toContain("No reports to show while the refresh is failing.");
  });

  it("says when the contacts could not be read", () => {
    const { text } = show({ ...read, personalized: false, contactsMissing: true });

    expect(text()).toContain("Could not read your contacts");
  });

  it("does not call contacts that are still loading a failure", () => {
    const { text } = show({
      ...read,
      personalized: false,
      contactsMissing: true,
      contactsLoading: true,
    });

    expect(text()).toContain("Loading your contacts");
    expect(text()).not.toContain("Could not read your contacts");
  });

  it("counts what the filters hide", () => {
    const far = new Map([
      [1, 0],
      [2, 2],
    ]);
    const { text } = show({ ...read, records: [kill(1, 10), kill(2, 20)] }, far);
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
    const { text } = show({ ...read, records: [], complete: false, historyFrom: 0 });

    expect(text()).toContain("No reports to show yet.");
  });

  it("does not call a quiet or filtered-out list safe", () => {
    const { text, update } = show({ ...read, reports: [], records: [] });
    expect(text()).toContain("No reports in the last 30 minutes.");
    expect(text()).toContain("This does not mean anywhere is safe.");

    update(read);
    fireEvent.change(screen.getByRole("combobox", { name: "Source" }), {
      target: { value: "intel" },
    });

    expect(text()).toContain("No reports match the filters.");
    expect(text()).toContain("This does not mean anywhere is safe.");
  });

  it("tells the enemies who did it, then what came of it", () => {
    const mine = kill(1, 11);
    const records = [
      { ...mine, victim: { ...mine.victim, standing: "friendly" as const } },
      {
        ...kill(1, 10),
        attackers: {
          at: 0,
          count: 1,
          friendlyCount: 0,
          ships: [],
          pilots: [{ ...pilot(7), shipName: "Sabre" }],
        },
      },
    ];
    const { text } = show({ ...read, records });

    expect(text()).toContain("SabrePilot 7LossRifterPilot 111:00");
    expect(text()).toContain("KillRifterPilot 101:00");
    expect(text()).not.toMatch(/Enemies|losses/);
  });

  it("shows intel as a sighting, and keeps to the chosen source", () => {
    const sighting = { at: 0, id: "a", count: 2, ships: [], pilots: [], notVisible: false };
    const reports = [{ systemId: 2, enemies: null, losses: null, intel: sighting }];
    const { text } = show({ ...read, reports });
    const list = { name: "Intel sighting of 2 pilots, not a kill" };
    expect(screen.getByRole("list", list)).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: "Source" }), {
      target: { value: "killmail" },
    });

    expect(screen.queryByRole("list", list)).toBeNull();
    expect(text()).toContain("Showing 1 of 2");
  });

  it("keeps to 10 jumps until told otherwise", () => {
    const far = new Map([
      [1, 0],
      [2, 11],
    ]);
    const { text } = show({ ...read, records: [kill(1, 10), kill(2, 20)] }, far);

    expect(text()).toContain("Showing 1 of 2");
  });

  it("does not say there are no reports while something is left out", () => {
    const { text } = show({ ...read, records: [], recordsTruncated: true, complete: false });

    expect(text()).toContain("No reports to show, but some were left out.");
    expect(text()).not.toContain("No reports in the last");
  });

  it("says when older kills were left out", () => {
    const { text } = show({ ...read, recordsTruncated: true });

    expect(text()).toContain("the oldest of busy systems are left out");
  });
});
