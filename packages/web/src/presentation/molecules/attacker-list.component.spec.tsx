import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Attackers } from "../../domain/report-rows.service";
import { I18nProvider } from "../providers/i18n.provider";
import { AttackerList } from "./attacker-list.component";

const rifter = { shipTypeId: 587, shipGroupId: 25, shipName: "Rifter" };
const pilot = (characterId: number, friendly = false) => ({
  ...rifter,
  characterId,
  name: `Pilot ${String(characterId)}`,
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  friendly,
});
const gang: Attackers = {
  count: 9,
  friendlyCount: 2,
  ships: [{ ...rifter, count: 9, friendlyCount: 2 }],
  pilots: [pilot(1), pilot(2), pilot(3), pilot(4), pilot(5, true)],
};

function show(attackers: Attackers, full = false) {
  const { container } = render(<AttackerList attackers={attackers} full={full} />, {
    wrapper: I18nProvider,
  });
  return {
    text: container.textContent,
    rows: screen.queryAllByRole("listitem").map((row) => row.textContent),
  };
}

describe("AttackerList", () => {
  it("has a row for three enemies, sums up the rest and only counts the friends", () => {
    const { rows, text } = show(gang);

    expect(rows).toEqual(["RifterPilot 1", "RifterPilot 2", "RifterPilot 3"]);
    expect(text).toContain("+4 more: Rifter ×4 · with 2 friends");
  });

  it("has a row for every known enemy when full", () => {
    const { rows, text } = show(gang, true);

    expect(rows).toHaveLength(4);
    expect(text).toContain("+3 more: Rifter ×3 · with 2 friends");
  });

  it("lists the friends, each called one, when they did it alone", () => {
    const { text } = show({
      count: 1,
      friendlyCount: 1,
      ships: [{ ...rifter, count: 1, friendlyCount: 1 }],
      pilots: [pilot(5, true)],
    });

    expect(text).toBe("RifterPilot 5Friend");
  });

  it("draws nothing for NPCs", () => {
    const { text } = show({ count: 0, friendlyCount: 0, ships: [], pilots: [] });

    expect(text).toBe("");
  });
});
