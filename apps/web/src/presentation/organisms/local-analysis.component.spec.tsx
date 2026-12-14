import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalAnalyzeResponse, LocalPilotDto } from "@yomawari/shared/local";
import type { LocalApi } from "../../application/local-api.port";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalApiProvider } from "../providers/local-api.provider";
import { LocalAnalysis } from "./local-analysis.component";

const pilotBravo: LocalPilotDto = {
  name: "Pilot Bravo",
  characterId: 91000011,
  corporationId: 1000167,
  allianceId: null,
  corporationName: null,
  allianceName: null,
  ticker: null,
  securityStatus: 0.5,
  birthday: "2026-11-01T00:00:00.000Z",
  isNpcCorp: true,
  kills: 1,
  losses: 6,
  recentKillCount72h: 0,
  relation: "friendly",
  classification: "prey",
  reasons: ["moreLossesThanKills", "youngCharacter", "npcCorpLowKills"],
};

const leaveResponse: LocalAnalyzeResponse = {
  verdict: "leave",
  reasons: ["hostilePresent", "hunterPresent"],
  pilots: [
    {
      name: "Pilot Alpha",
      characterId: 91000010,
      corporationId: 98000010,
      allianceId: 99000010,
      corporationName: null,
      allianceName: null,
      ticker: null,
      securityStatus: -4.2,
      birthday: "2018-04-12T00:00:00.000Z",
      isNpcCorp: false,
      kills: 210,
      losses: 15,
      recentKillCount72h: 4,
      relation: "hostile",
      classification: "hunter",
      reasons: ["hostileStanding", "lowSecurityStatus", "highKillRatio", "recentKills"],
    },
    pilotBravo,
  ],
  gangs: [],
  personalized: true,
  analyzedAt: "2026-12-09T09:15:00.000Z",
};

/** Renders the analysis with a clipboard that holds `clipboard` (or refuses, when it is an Error). */
function show(api: LocalApi, clipboard: string | Error = "Pilot Alpha\nPilot Bravo") {
  const readText = vi.fn(() =>
    clipboard instanceof Error ? Promise.reject(clipboard) : Promise.resolve(clipboard),
  );
  vi.stubGlobal("navigator", { language: "en", clipboard: { readText } });
  const onPaste = vi.fn();
  render(<LocalAnalysis listening onPaste={onPaste} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <LocalApiProvider api={api}>{children}</LocalApiProvider>
      </I18nProvider>
    ),
  });
  return { readText, onPaste };
}

const importButton = () => screen.getByRole("button", { name: "Import Local from clipboard" });
const clearButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Clear the result" });
const HINT =
  "Copy the Local member list in EVE, then press Ctrl+V here or on Intel, or use the import button.";

describe("LocalAnalysis", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the heading, a hint, and nothing to clear before an import", () => {
    show({ analyze: vi.fn<LocalApi["analyze"]>() });

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Local");
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(importButton().getAttribute("title")).toBe("Import Local from clipboard");
    expect(clearButton().disabled).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("analyzes the clipboard at once, shows verdict, counts and pilots, and clears", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({ kind: "ok", value: leaveResponse }),
      ),
    };
    show(api);

    fireEvent.click(importButton());

    const table = await screen.findByRole("table");
    expect(api.analyze).toHaveBeenCalledWith("Pilot Alpha\nPilot Bravo");
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Leave");
    expect(status.textContent).toContain("In local2Hostile1Neutral0Friendly1");
    expect(status.textContent).toContain("Hostile pilot in local · Likely hunter in local");
    expect(table.textContent).toContain("Pilot Alpha");
    expect(table.textContent).toContain("1 friendly pilot");
    expect(screen.queryByText(HINT)).toBeNull();

    fireEvent.click(clearButton());
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(document.activeElement).toBe(importButton());
  });

  it("analyzes a pasted list without reading the clipboard, and tells of the paste", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({ kind: "ok", value: leaveResponse }),
      ),
    };
    const { readText, onPaste } = show(api);

    fireEvent.paste(document.body, { clipboardData: { getData: () => "Pilot Alpha" } });

    expect(await screen.findByRole("table")).toBeTruthy();
    expect(api.analyze).toHaveBeenCalledWith("Pilot Alpha");
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(readText).not.toHaveBeenCalled();
  });

  it("ignores a paste that is no Local list, and keeps the result", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({ kind: "ok", value: leaveResponse }),
      ),
    };
    const { onPaste } = show(api);
    const paste = (text: string) =>
      fireEvent.paste(document.body, { clipboardData: { getData: () => text } });
    paste("Pilot Alpha");
    await screen.findByRole("table");

    paste("https://example.com/");
    paste("hunter2");

    expect(screen.getByRole("table")).toBeTruthy();
    expect(api.analyze).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledTimes(1);
  });

  it("shows it is busy, and drops a response that arrives after Clear", async () => {
    let answer: (value: Awaited<ReturnType<LocalApi["analyze"]>>) => void = () => {};
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      ),
    };
    const { readText } = show(api);

    fireEvent.click(importButton());
    await waitFor(() => {
      expect(api.analyze).toHaveBeenCalled();
    });
    expect(screen.getByRole("status").textContent).toBe("Analyzing…");
    expect(importButton().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(importButton());
    expect(readText).toHaveBeenCalledTimes(1);

    fireEvent.click(clearButton());
    await act(async () => {
      answer({ kind: "ok", value: leaveResponse });
      await Promise.resolve();
    });

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(HINT)).toBeTruthy();
  });

  it.each([
    [new Error("denied"), "Could not read the clipboard."],
    ["  \n ", "The clipboard is empty."],
  ])("says so without asking the server (clipboard: %s)", async (clipboard, message) => {
    const api = { analyze: vi.fn<LocalApi["analyze"]>() };
    show(api, clipboard);

    fireEvent.click(importButton());

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(api.analyze).not.toHaveBeenCalled();
  });

  it("drops the old result when a new import starts, so it never shows with an error", async () => {
    const api = {
      analyze: vi
        .fn<LocalApi["analyze"]>()
        .mockResolvedValueOnce({ kind: "ok", value: leaveResponse })
        .mockResolvedValueOnce({ kind: "error", code: "internal" }),
    };
    show(api);
    fireEvent.click(importButton());
    await screen.findByRole("table");

    fireEvent.click(importButton());

    expect(screen.queryByRole("table")).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not analyze local. Try again.",
    );
    expect(screen.queryByText("Leave")).toBeNull();
  });

  it("shows a note when the response is unpersonalized (logged out)", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({ kind: "ok", value: { ...leaveResponse, personalized: false } }),
      ),
    };
    show(api);

    fireEvent.click(importButton());

    expect(
      await screen.findByText("Log in with EVE Online to include personal standings."),
    ).toBeTruthy();
  });

  it.each([
    ["badRequest", "Invalid input or more than 500 unique pilots."],
    ["internal", "Could not analyze local. Try again."],
  ] as const)("shows an alert when analysis fails with %s", async (code, message) => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() => Promise.resolve({ kind: "error", code })),
    };
    show(api);

    fireEvent.click(importButton());

    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  it("renders active gang alert cards above the pilot table when gangs are matched", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({
          kind: "ok",
          value: {
            ...leaveResponse,
            reasons: ["hostilePresent", "hunterPresent", "gangMemberPresent"],
            gangs: [
              {
                gangId: "gang-1",
                memberCount: 7,
                matchedNames: ["Pilot Alpha"],
                lastSystemId: 30002813,
                lastSystemName: "Tama",
                lastSeenAt: "2026-12-09T09:30:00.000Z",
                lastSource: "killmail",
                capabilities: ["interdictor", "cyno"],
                confidence: 0.85,
              },
            ],
          },
        }),
      ),
    };
    show(api);

    fireEvent.click(importButton());

    expect(
      await screen.findByRole("region", { name: "Active gangs detected in local" }),
    ).toBeTruthy();
    expect(screen.getByText("1 of 7 members in local")).toBeTruthy();
    expect(screen.getByText("Interdictor")).toBeTruthy();
  });
});
