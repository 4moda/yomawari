import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelResumeBubble } from "./intel-resume-bubble.component";

const allowReading = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("../providers/intel-logs.provider", () => ({ useIntelLogs: () => ({ allowReading }) }));

it("asks to read the folder again, or can be closed", () => {
  const { container } = render(<IntelResumeBubble />, { wrapper: I18nProvider });

  expect(screen.getByText(/Allow on every visit/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Resume reading" }));
  expect(allowReading).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(container.textContent).toBe("");
});
