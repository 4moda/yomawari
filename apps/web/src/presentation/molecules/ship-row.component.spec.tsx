import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { ShipRow } from "./ship-row.component";

describe("ShipRow", () => {
  it("says how many of the ship there are, with no portrait", () => {
    const ship = { shipTypeId: null, shipGroupId: 419, shipName: "Hurricane" };

    const { container } = render(<ShipRow ship={ship} count={3} />, { wrapper: I18nProvider });

    expect(container.textContent).toBe("Hurricane ×3");
    expect(container.querySelector("img")).toBeNull();
  });
});
