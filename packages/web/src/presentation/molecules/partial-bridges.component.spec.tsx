import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { PartialBridgeList, PartialBridges } from "./partial-bridges.component";

const systems = new Map([
  [1, { name: "Jita", x: 0, y: 0 }],
  [2, { name: "Amarr", x: 100, y: 0 }],
]);
const link = { from: 1, to: 2, usable: ["Main"], unusable: ["Hauler"], unknown: ["Scout"] };
const bridges = [link, { ...link, to: 99 }];

describe("PartialBridges", () => {
  it("counts who can use the link, and names them under the mouse", () => {
    const { container, rerender } = render(
      <svg>
        <PartialBridges bridges={bridges} systems={systems} labelled />
      </svg>,
      { wrapper: I18nProvider },
    );
    expect([...container.querySelectorAll("title")].map((title) => title.textContent)).toEqual([
      "Ansiblex Jita – Amarr.\nUsable by Main.\nNot by Hauler.\nNot checked for Scout.",
    ]);
    expect(container.querySelector("text")?.textContent).toBe("1/3");
    rerender(
      <svg>
        <PartialBridges bridges={bridges} systems={systems} labelled={false} />
      </svg>,
    );
    expect(container.querySelector("text")).toBeNull();
  });

  it("says the same beside the map", () => {
    render(<PartialBridgeList bridges={[{ ...link, unknown: [] }]} systems={systems} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByRole("listitem").textContent).toBe(
      "Ansiblex Jita – Amarr. Usable by Main. Not by Hauler.",
    );
  });
});
