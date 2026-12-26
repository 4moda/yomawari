import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnemyAlert } from "../hooks/use-enemy-alerts.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { ALERT_FADE_MS, ALERT_SHOWN_MS, AlertStack } from "./alert-stack.component";

const alert = (id: number): EnemyAlert => ({
  id,
  systemId: id,
  source: "intel",
  at: Date.now(),
  notVisible: false,
  sounds: true,
  side: {
    at: Date.now(),
    count: 3,
    ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
    pilots: [],
  },
});

const systems = new Map([1, 2, 3, 4].map((id) => [id, { name: `System ${String(id)}` }]));

function draw(alerts: readonly EnemyAlert[]) {
  const onOpen = vi.fn();
  const onDismiss = vi.fn();
  render(
    <AlertStack
      alerts={alerts}
      systems={systems}
      distances={new Map([[1, 2]])}
      onOpen={onOpen}
      onDismiss={onDismiss}
    />,
    { wrapper: I18nProvider },
  );
  return { onOpen, onDismiss };
}

describe("AlertStack", () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  it("says where, how far, what and by which source, and opens the system on a click", () => {
    const { onOpen, onDismiss } = draw([alert(1)]);

    const card = screen.getByRole("button", { name: /System 1/ });
    expect(card.textContent).toContain("2 jumps");
    expect(card.textContent).toContain("Sabre ×1");
    expect(card.textContent).toContain("+2 more");
    expect(card.textContent).toContain("Intel");
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith(1);
    expect(onDismiss).toHaveBeenCalledWith(1);
  });

  it("names who of several characters is near, the nearest first", () => {
    const near = ["Main", "Scout", "Hauler", "Miner"].map((name, i) => ({
      characterId: i,
      name,
      jumps: i,
    }));
    render(
      <AlertStack
        alerts={[alert(1)]}
        systems={systems}
        distances={new Map([[1, 0]])}
        nearTo={() => near}
        onOpen={vi.fn()}
        onDismiss={vi.fn()}
      />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByRole("button", { name: /System 1/ }).textContent).toContain(
      "Main: 0 jumpsScout: 1 jumpHauler: 2 jumps+1 more",
    );
  });

  it("says that a friend may be among them while the contacts are not read", () => {
    render(
      <AlertStack
        alerts={[alert(1)]}
        systems={systems}
        distances={null}
        contactsMissing
        onOpen={vi.fn()}
        onDismiss={vi.fn()}
      />,
      { wrapper: I18nProvider },
    );

    expect(screen.getByRole("button", { name: /System 1/ }).textContent).toContain(
      "May be a friend: contacts not read.",
    );
  });

  it("says a pilot as name and ticker, then the ship", () => {
    const pilot = {
      characterId: 1,
      name: "Some Pilot",
      corporationId: 98,
      corporationName: "Some Corp",
      allianceId: 99,
      allianceName: "Some Alliance",
      ticker: "SOME",
      shipTypeId: 22456,
      shipGroupId: 541,
      shipName: "Sabre",
      link: null,
      seenAt: 0,
    };
    const base = alert(1);
    draw([{ ...base, side: { ...base.side, count: 1, pilots: [pilot] } }]);

    expect(screen.getByRole("button", { name: /System 1/ }).textContent).toContain(
      "Some Pilot [SOME] · Sabre",
    );
  });

  it("says that the distance is not known instead of a number", () => {
    draw([alert(2)]);

    const card = screen.getByRole("button", { name: /^Distance unknown System 2/ });
    expect(card.textContent).not.toMatch(/jump/);
  });

  it("is red up to one jump away, whichever the source, and orange farther or not known", () => {
    render(
      <AlertStack
        alerts={[alert(1), { ...alert(2), source: "killmail" }, alert(3)]}
        systems={systems}
        distances={
          new Map([
            [1, 1],
            [2, 2],
          ])
        }
        onOpen={vi.fn()}
        onDismiss={vi.fn()}
      />,
      { wrapper: I18nProvider },
    );

    const [near, far, unknown] = screen.getAllByRole("listitem").map((card) => card.className);
    expect(near).toContain("close");
    expect(far).toContain("far");
    expect(unknown).toContain("far");
  });

  it("shows three cards and counts the rest", () => {
    draw([alert(1), alert(2), alert(3), alert(4)]);

    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("+1 more alert")).toBeDefined();
  });

  it("goes away after a while, counted only while the page can be seen", () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    const { onDismiss } = draw([alert(1)]);
    act(() => {
      vi.advanceTimersByTime(10 * ALERT_SHOWN_MS);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(ALERT_SHOWN_MS + ALERT_FADE_MS);
    });
    expect(onDismiss).toHaveBeenCalledWith(1);
  });
});
