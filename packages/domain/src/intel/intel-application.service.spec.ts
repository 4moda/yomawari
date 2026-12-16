import { describe, expect, it } from "vitest";
import { toSystemId } from "../shared-kernel/system-id.value";
import { toCharacterId } from "../shared-kernel/character-id.value";
import { applyReport, prepareReport } from "./intel-application.service";
import type { IntelReport, PlacedReport } from "./intel-report.value";

const now = new Date("2026-01-02T03:00:00Z");
const line: IntelReport = {
  time: now,
  systemId: toSystemId(30000001),
  gateSystemId: null,
  status: "sighting",
  pilots: ["Pilot One", "Unknown"],
  shipTypeIds: [],
  count: null,
  notes: [],
};
const pilot = { id: toCharacterId(123), name: "Pilot One" };
const characters = new Map([["pilot one", pilot]]);

function required<T>(value: T | null): T {
  if (value === null) throw new Error("Expected a report");
  return value;
}

describe("report application", () => {
  it("maps known names and keeps the report", () => {
    const prepared = required(prepareReport(line, null, [], characters));
    expect(prepared.report.pilots).toEqual([pilot]);
    expect(prepared.updateSpeaker).toBe(true);
    expect(applyReport([], prepared, now)).toEqual([{ report: prepared.report, scope: "private" }]);
  });
  it("extends only a report still on the board and replaces it", () => {
    const previous = required(prepareReport(line, null, [], characters)).report;
    const kept = [{ report: previous, scope: "private" as const }];
    const continuation = { ...line, systemId: null, time: new Date(now.getTime() + 1000) };
    expect(prepareReport(continuation, previous, [], characters)).toBeNull();
    const prepared = required(prepareReport(continuation, previous, kept, characters));
    expect(applyReport(kept, prepared, continuation.time)).toEqual([
      { report: prepared.report, scope: "private" },
    ]);
  });
  it("clears a previous system even if its report is no longer kept", () => {
    const previous = required(prepareReport(line, null, [], characters)).report;
    const clear = {
      ...line,
      systemId: null,
      status: "clear" as const,
      time: new Date(now.getTime() + 1000),
    };
    expect(prepareReport(clear, previous, [], characters)?.report.systemId).toBe(previous.systemId);
  });
  it("does not replace the speaker's newer report with a late placed line", () => {
    const previous: PlacedReport = required(prepareReport(line, null, [], characters)).report;
    const late = { ...line, time: new Date(now.getTime() - 1000) };
    expect(prepareReport(late, previous, [], characters)?.updateSpeaker).toBe(false);
  });
});
