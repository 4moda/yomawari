import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelLogSettings } from "./intel-log-settings.component";

const logs = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("../providers/intel-logs.provider", () => ({ useIntelLogs: () => logs.value }));

const chooseFolder = vi.fn(() => Promise.resolve());
const state = {
  supported: true,
  folder: null,
  folderReady: true,
  needsPermission: false,
  report: null,
  chooseFolder,
};

function show(value: object) {
  logs.value = value;
  render(<IntelLogSettings />, { wrapper: I18nProvider });
}

describe("IntelLogSettings", () => {
  it("lets the user choose the folder", () => {
    show(state);

    fireEvent.click(screen.getByRole("button", { name: "Choose the Chatlogs folder" }));

    expect(chooseFolder).toHaveBeenCalledOnce();
  });

  it("points at the button until a folder is chosen", () => {
    show(state);

    expect(screen.getByRole("status").textContent).toBe("Start here: choose the folder.");
  });

  it("names the chosen folder", () => {
    show({ ...state, folder: { name: "Chatlogs" } });

    expect(screen.getByText("Folder: Chatlogs")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("points at the button when files cannot be read, once", () => {
    const report = { watching: ["North Intel"], sent: 1, problem: "read" };
    show({ ...state, folder: { name: "Chatlogs" }, report });

    expect(screen.getAllByRole("status").map(({ textContent }) => textContent)).toEqual([
      "Some log files could not be read. If this stays, choose the folder again.",
    ]);
  });

  it("says where it works, instead of offering it elsewhere", () => {
    show({ ...state, supported: false });

    expect(screen.getByText(/needs Chrome or Edge/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
