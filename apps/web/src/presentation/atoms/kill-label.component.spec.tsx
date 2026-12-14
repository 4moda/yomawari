import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { KillLabel } from "./kill-label.component";

describe("KillLabel", () => {
  it.each([
    ["friendly", "Loss", "A friend's loss"],
    ["neutral", "Kill", "Victim with no known standing"],
    ["bad", "Kill", "Victim with bad standing"],
    ["terrible", "Kill", "Victim with terrible standing"],
  ] as const)("calls the kill of a %s victim %s", (standing, word, hint) => {
    render(<KillLabel standing={standing} />, { wrapper: I18nProvider });

    expect(screen.getByText(word).getAttribute("title")).toBe(hint);
    expect(screen.getByText(word).getAttribute("data-standing")).toBe(standing);
  });
});
