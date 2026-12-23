import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import type { IntelHullEstimator } from "../../application/intel-hull-evidence.usecase";
import type { IntelSighting, KillRecord, ReportPilot, Sighting } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportEntries } from "./report-entries.component";

const pilot: ReportPilot = {
  characterId: 1,
  name: "Some Pilot",
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  shipTypeId: null,
  shipGroupId: null,
  shipName: null,
  link: null,
  seenAt: 0,
};
const kill = (killmailId: number): KillRecord => ({
  killmailId,
  systemId: 30000142,
  at: 0,
  pod: null,
  victim: { ...pilot, shipName: "Rifter", standing: "neutral" },
  attackers: { at: 0, count: 0, friendlyCount: 0, ships: [], pilots: [] },
});
const intel: IntelSighting = {
  at: 60_000,
  id: "a",
  notVisible: true,
  count: 4,
  ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
  pilots: [pilot],
};
const show = (
  said: IntelSighting | null,
  kills: KillRecord[] = [],
  limit = 2,
  enemies: Sighting | null = null,
) =>
  render(<ReportEntries intel={said} enemies={enemies} kills={kills} limit={limit} />, {
    wrapper: I18nProvider,
  }).container.textContent;

beforeEach(() => {
  vi.setSystemTime(3 * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReportEntries", () => {
  it("shows an attributed sample share only for the current named unknown hull", () => {
    const estimate = vi.fn<IntelHullEstimator>().mockReturnValue({
      shipTypeId: 22456,
      shipName: "Sabre",
      context: "single-attacker",
      matchingSamples: 4,
      samples: 5,
      percent: 80,
      windowMinutes: 60,
    });
    const history = { systemId: 30000142, estimate };
    const hullOmittedAtUtc = "2026-12-18T10:03:19Z";
    const said: IntelSighting = { ...intel, notVisible: false, ships: [], hullOmittedAtUtc };
    const view = render(
      <ReportEntries intel={said} enemies={null} kills={[]} limit={2} historicalHull={history} />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByText(/Estimated Sabre \(80%\).*4\/5 observed/)).toBeTruthy();
    expect(
      screen.getByTitle(/same system.*4\/5 one-attacker observations.*not current probability/),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Sabre/ })).toBeNull();
    expect(screen.getByText("+3 more")).toBeTruthy();
    expect(estimate).toHaveBeenCalledWith({
      systemId: 30000142,
      characterId: 1,
      sightedAt: Date.parse(hullOmittedAtUtc),
      reportedHull: pilot,
    });

    estimate.mockClear();
    const unsupported = [
      { ...intel },
      { ...said, pilots: [{ ...pilot, characterId: null }] },
      { ...said, pilots: [{ ...pilot, shipName: "Loki", shipTypeId: 29990 }] },
      {
        ...said,
        previousHulls: {
          1: { shipName: "Loki", systemId: 30000143, at: 60_000, reportedAtUtc: hullOmittedAtUtc },
        },
      },
    ];
    for (const current of unsupported) {
      view.rerender(
        <ReportEntries
          enemies={null}
          intel={current}
          kills={[]}
          limit={2}
          historicalHull={history}
          previousSystemNames={new Map()}
        />,
      );
      expect(screen.queryByText(/Estimated Sabre \(80%\)/)).toBeNull();
    }
    expect(estimate).not.toHaveBeenCalled();
  });

  it("labels an earlier hull without linking it or changing the pilot's zKillboard link", () => {
    const said: IntelSighting = {
      ...intel,
      notVisible: false,
      ships: [],
      previousHulls: {
        1: {
          shipName: "Sabre",
          systemId: 30000142,
          at: 60_000,
          reportedAtUtc: "2026-12-18T10:03:19Z",
        },
      },
    };
    const view = render(
      <ReportEntries
        enemies={null}
        intel={said}
        kills={[]}
        limit={2}
        previousSystemNames={new Map([[30000142, { name: "Jita" }]])}
      />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByText("Estimated Sabre")).toBeTruthy();
    expect(screen.getByText("(Jita, 2:00 ago)")).toBeTruthy();
    expect(
      screen.getByTitle("Estimated Sabre · previously sighted in Jita at 10:03 UTC"),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Sabre/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: /^Killmails of Some Pilot/ }).getAttribute("href"),
    ).toBe("https://zkillboard.com/character/1/");
    expect(screen.getByText("+3 more")).toBeTruthy();

    view.rerender(<ReportEntries intel={said} enemies={null} kills={[]} limit={2} />);
    expect(screen.queryByText(/Estimated/)).toBeNull();
    expect(screen.getByText("Unknown ship")).toBeTruthy();
  });

  it("lists an enemy once, however many kills they did", () => {
    const named = (characterId: number, name: string) => ({ ...pilot, characterId, name });
    const [one, two, three] = [named(7, "One"), named(8, "Two"), named(9, "Three")];
    const by = (killmailId: number, ...pilots: ReportPilot[]): KillRecord => ({
      ...kill(killmailId),
      victim: { ...named(killmailId, `Lost ${String(killmailId)}`), standing: "neutral" },
      attackers: { at: 0, count: pilots.length, friendlyCount: 0, ships: [], pilots },
    });
    const enemies = { at: 0, count: 3, ships: [], pilots: [one, two, three] };

    const text = show(null, [by(103, one, two), by(102, two, three)], 2, enemies);

    for (const name of ["One", "Two", "Three", "Lost 103", "Lost 102"]) {
      expect(text.split(name)).toHaveLength(2);
    }
    expect(text.indexOf("Three")).toBeLessThan(text.indexOf("Lost 103"));
  });

  it("counts the kills it does not show", () => {
    const text = show(null, [kill(1), kill(2), kill(3)]);

    expect(text.match(/Rifter/g)).toHaveLength(2);
    expect(text.match(/by NPCs/g)).toHaveLength(2);
    expect(text).toContain("+1 more kill");
  });

  it("shows the kills past the limit on request, without the card's click", () => {
    const click = vi.fn();
    const view = render(
      <div onClick={click}>
        <ReportEntries
          intel={null}
          enemies={null}
          kills={[kill(1), kill(2)]}
          limit={1}
          expandable
        />
      </div>,
      { wrapper: I18nProvider },
    ).container;

    fireEvent.click(screen.getByRole("button", { name: "+1 more kill" }));

    expect(view.querySelectorAll('a[aria-label$="kill (opens in a new tab)"]')).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer kills" }));
    expect(view.querySelectorAll('a[aria-label$="kill (opens in a new tab)"]')).toHaveLength(1);
    expect(click).not.toHaveBeenCalled();
  });

  it("keeps an opened line of friends open when a newer kill pushes an older one out", () => {
    const friends = {
      at: 0,
      count: 1,
      friendlyCount: 1,
      ships: [],
      pilots: [{ ...pilot, name: "Own Friend", friendly: true }],
    };
    const by = (killmailId: number) => ({ ...kill(killmailId), attackers: friends });
    const entries = (kills: KillRecord[]) => (
      <ReportEntries intel={null} enemies={null} kills={kills} limit={2} expandable />
    );
    const view = render(entries([by(2), by(1)]), { wrapper: I18nProvider });
    const lines = () => screen.getAllByRole("button", { name: /by 1 friend/ });
    fireEvent.click(lines()[0] as HTMLElement);

    view.rerender(entries([by(3), by(2), by(1)]));

    expect(lines().map((line) => line.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  });

  it("gives a pilot who is in a kill no intel row, even when intel saw them later", () => {
    const named = (characterId: number, name: string) => ({ ...pilot, characterId, name });
    const fight: KillRecord = {
      ...kill(1),
      victim: { ...named(7, "Lost One"), standing: "neutral" },
      attackers: {
        at: 0,
        count: 1,
        friendlyCount: 0,
        ships: [],
        pilots: [named(8, "Did It")],
      },
    };
    const later = {
      ...intel,
      count: 3,
      ships: [],
      pilots: [named(7, "Lost One"), named(8, "Did It"), named(9, "Only Seen")],
    };

    const text = show(later, [fight]);

    expect(text.match(/Lost One/g)).toHaveLength(1);
    expect(text.match(/Did It/g)).toHaveLength(1);
    expect(text).toContain("Only Seen");
    expect(text).not.toContain("more");
  });

  it("keeps the intel row of a pilot whom the kills do not name", () => {
    const named = (characterId: number, name: string) => ({ ...pilot, characterId, name });
    const fight: KillRecord = {
      ...kill(1),
      attackers: {
        at: 0,
        count: 4,
        friendlyCount: 0,
        ships: [],
        pilots: [
          named(7, "First One"),
          named(8, "Second One"),
          named(6, "Third One"),
          named(9, "Summed Up"),
        ],
      },
    };
    const folded: KillRecord = {
      ...kill(2),
      victim: { ...named(10, "Folded Away"), standing: "neutral" },
    };
    const said = { ...intel, ships: [], pilots: [named(9, "Summed Up"), named(10, "Folded Away")] };

    const text = show(said, [fight, folded], 1);

    expect(text).toContain("Summed Up");
    expect(text).toContain("Folded Away");
  });

  it("leaves intel out when the kills tell of everyone it named", () => {
    const fight = { ...kill(1), victim: { ...pilot, standing: "neutral" as const } };

    expect(show({ ...intel, count: 1, ships: [] }, [fight])).not.toContain("Intel");
  });

  it("shows every ship of intel, however many pilots are named beside them", () => {
    const named = (characterId: number, name: string) => ({ ...pilot, characterId, name });
    const ship = (shipTypeId: number, shipName: string) => ({
      shipTypeId,
      shipGroupId: null,
      shipName,
      count: 1,
    });

    const text = show({
      ...intel,
      notVisible: false,
      count: 3,
      ships: [ship(585, "Slasher"), ship(17718, "Phantasm")],
      pilots: [named(1, "Alpha One"), named(2, "Bravo Two"), named(3, "Charlie Three")],
    });

    for (const said of ["Alpha One", "Bravo Two", "Charlie Three", "Slasher", "Phantasm"]) {
      expect(text).toContain(said);
    }
  });

  it("puts the newer of intel and the kills first", () => {
    expect(show(intel, [kill(1)]).indexOf("Some PilotIntel")).toBeLessThan(
      show(intel, [kill(1)]).indexOf("by NPCs"),
    );
    const older = show({ ...intel, at: -1 }, [kill(1)]);
    expect(older.indexOf("Intel")).toBeGreaterThan(older.indexOf("by NPCs"));
  });

  it("shows intel as a sighting, in the same rows, with its nv and the people not written", () => {
    expect(show(intel)).toBe("?Unknown shipSome PilotNo visualIntel2:00?SabreUnknown pilot+3 more");
    expect(
      screen.getByRole("list", { name: "Intel sighting of 4 pilots, not a kill" }),
    ).toBeTruthy();
  });

  it("tells the extra facts, and where the gate leads when that is known", () => {
    const said: IntelSighting = { ...intel, notes: ["gate", "ess"], gateSystemId: 30000144 };
    const view = render(<ReportEntries intel={said} enemies={null} kills={[]} limit={2} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByText("Gate")).toBeTruthy();
    expect(screen.getByText("ESS")).toBeTruthy();

    view.rerender(
      <ReportEntries intel={said} enemies={null} kills={[]} limit={2} gateName="Perimeter" />,
    );
    expect(screen.getByText("Gate: Perimeter")).toBeTruthy();
  });

  it("keeps a row of placeholders when nothing but the system is known", () => {
    const text = show({ ...intel, notVisible: false, count: 0, ships: [], pilots: [] });

    expect(text).toBe("??Unknown shipNumber unknownIntel2:00");
  });
});
