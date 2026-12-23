import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import type { IntelLogs } from "../providers/intel-logs.provider";
import { IntelLogStatus } from "./intel-log-status.component";

const logs = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("../providers/intel-logs.provider", () => ({ useIntelLogs: () => logs.value }));

const state: IntelLogs = {
  folderReady: true,
  supported: true,
  folder: {
    name: "Chatlogs",
    mayRead: () => Promise.resolve(true),
    askToRead: () => Promise.resolve(true),
    fileNames: () => Promise.resolve([]),
    open: () => Promise.reject(new Error("no files")),
  },
  needsPermission: false,
  report: null,
  channelNames: () => Promise.resolve([]),
  chooseFolder: () => Promise.resolve(),
  allowReading: () => Promise.resolve(),
  forgetFolder: () => Promise.resolve(),
};

function show(over: Partial<IntelLogs>, detailed = false) {
  logs.value = { ...state, ...over };
  return render(<IntelLogStatus detailed={detailed} />, { wrapper: I18nProvider }).container;
}

describe("IntelLogStatus", () => {
  it("shows nothing without a folder, or before anything is read", () => {
    expect(show({ folder: null }).textContent).toBe("");
    expect(show({}).textContent).toBe("");
  });

  it("offers to resume, and says how to skip that", async () => {
    const allowReading = vi.fn(() => Promise.resolve());
    show({ needsPermission: true, allowReading }, true);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resume reading intel logs" }));
      await Promise.resolve();
    });

    expect(allowReading).toHaveBeenCalledOnce();
    expect(screen.getByText(/Allow on every visit/)).toBeTruthy();
  });

  it("only warns in short, with the reason as a tooltip, unless detailed", () => {
    const report = { watching: ["North Intel"], sent: 1, problem: null };
    expect(show({ report }).textContent).toBe("");
    show({ report: { ...report, problem: "read" } });
    const problem = screen.getByRole("link", { name: "Intel problem" });
    expect(problem.title).toBe("Some log files could not be read.");
    expect(problem.getAttribute("href")).toBe("#/settings");
    const allowReading = vi.fn(() => Promise.resolve());
    show({ needsPermission: true, allowReading });
    fireEvent.click(screen.getByRole("button", { name: "Resume intel" }));
    expect(allowReading).toHaveBeenCalledOnce();
  });

  it("names the channels and counts the lines in detail, and says what went wrong", () => {
    show({ report: { watching: ["North Intel", "South Intel"], sent: 1, problem: "send" } }, true);

    expect(screen.getByText("Intel logs: watching North Intel, South Intel")).toBeTruthy();
    expect(screen.getByText("1 line read")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(
      "Could not process intel lines, trying again.",
    );
  });

  it("says when no intel channel has a log", () => {
    show({ report: { watching: [], sent: 0, problem: null } }, true);

    expect(screen.getByText("Intel logs: no log file of an intel channel")).toBeTruthy();
  });
});
