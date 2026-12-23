import type { SystemKillDto } from "@yomawari/shared/activity";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { KillAttackers, type AttackersCardState } from "./kill-attackers.component";

// Esc, a press elsewhere and the card's place are the browser's, and tested by the E2E tests.

type Attackers = SystemKillDto["attackers"];

const pilot = (characterId: number, friendly = false): Attackers["pilots"][number] => ({
  characterId,
  name: `Pilot ${String(characterId)}`,
  corporationId: 98000001,
  corporationName: "Some Corp",
  allianceId: null,
  allianceName: null,
  ticker: "SOME",
  shipTypeId: 629,
  shipGroupId: 26,
  shipName: "Rupture",
  friendly,
});
const ship = (
  shipName: string,
  shipTypeId: number,
  shipGroupId: number,
  count: number,
  friendlyCount = 0,
) => ({
  shipName,
  shipTypeId,
  shipGroupId,
  count,
  friendlyCount,
});
const gang: Attackers = {
  playerCount: 17,
  friendlyCount: 1,
  ships: [
    ship("Rupture", 629, 26, 6, 1),
    ship("Sabre", 22456, 541, 4),
    ship("Rifter", 587, 25, 3),
    ship("Stabber", 622, 26, 2),
    ship("Drake", 24698, 419, 2),
  ],
  pilots: [pilot(1), pilot(2, true)],
};

function Host({ attackers, canPeek }: { attackers: Attackers; canPeek: boolean }) {
  const [card, setCard] = useState<AttackersCardState>("closed");
  return (
    <KillAttackers attackers={attackers} card={card} onCardChange={setCard} canPeek={canPeek} />
  );
}

function show(attackers: Attackers, canPeek = true) {
  return render(<Host attackers={attackers} canPeek={canPeek} />, { wrapper: I18nProvider })
    .container;
}

describe("KillAttackers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const pass = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  it("counts the three commonest ship classes, and the rest together", () => {
    show(gang);

    const button = screen.getByRole("button", { name: /^Attackers \(17\): Rupture ×6, Sabre ×4/ });
    expect(button.textContent).toBe("Attackers×8×4×3+2");
  });

  it("only counts friends, and says when there were only NPCs", () => {
    expect(show({ ...gang, friendlyCount: 17 }).textContent).toBe("Attackers17 friends");
    const npcs = show({ playerCount: 0, friendlyCount: 0, ships: [], pilots: [] });
    expect(npcs.textContent).toBe("AttackersNPCs");
    expect(npcs.querySelector("button")).toBeNull();
  });

  it("opens under a resting mouse and closes when it leaves", () => {
    show(gang);
    const button = screen.getByRole("button");

    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    pass(100);
    expect(screen.queryByText("Attackers (17)")).toBeNull();
    pass(200);
    expect(screen.getByText("Attackers (17)")).toBeTruthy();
    fireEvent.pointerLeave(button, { pointerType: "mouse" });
    expect(screen.queryByText("Attackers (17)")).toBeNull();
  });

  it.each([
    ["a finger", "touch", true],
    ["a mouse while another card is pinned", "mouse", false],
  ])("does not open under %s", (_, pointerType, canPeek) => {
    show(gang, canPeek);

    fireEvent.pointerEnter(screen.getByRole("button"), { pointerType });
    pass(1000);

    expect(screen.queryByText("Attackers (17)")).toBeNull();
  });

  it("stays when pressed, with who did it, until it is closed", () => {
    show(gang);
    const button = screen.getByRole("button");
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    pass(300);
    fireEvent.click(button);
    fireEvent.pointerLeave(button, { pointerType: "mouse" });

    const rows = screen.getAllByRole("listitem", { hidden: true });
    expect(rows.map((row) => row.textContent)).toEqual([
      "RupturePilot 1 [SOME]",
      "RupturePilot 2 [SOME]Friend",
    ]);
    expect(
      screen.getByText("+15 more: Rupture ×4, Sabre ×4, Rifter ×3, Stabber ×2, Drake ×2"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close the attackers", hidden: true }));
    expect(screen.queryByText("Attackers (17)")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
