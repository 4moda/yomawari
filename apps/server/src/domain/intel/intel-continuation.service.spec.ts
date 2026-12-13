import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  CLEAR_WINDOW_MS,
  CONTINUATION_WINDOW_MS,
  continueReport,
} from "./intel-continuation.service";
import {
  REPORT_COUNT_MAX,
  REPORT_PILOTS_MAX,
  REPORT_SHIPS_MAX,
  type IntelReport,
  type PlacedReport,
  type ReportedPilot,
} from "./intel-report.value";

const AB = toSystemId(30000001);
const CD = toSystemId(30000002);
const start = Date.parse("2026-01-02T03:04:05Z");
const pilot = (id: number, name: string) => ({ id: toCharacterId(id), name });
const somePilot = pilot(11, "Some Pilot");
const report = (
  part: Partial<IntelReport<ReportedPilot>>,
  afterMs = 0,
): IntelReport<ReportedPilot> => ({
  time: new Date(start + afterMs),
  systemId: null,
  gateSystemId: null,
  status: "sighting",
  pilots: [],
  shipTypeIds: [],
  count: null,
  notes: [],
  ...part,
});
/** A report with a system, as the last one of a speaker always is. */
const placed = (part: Partial<PlacedReport>, afterMs = 0): PlacedReport => ({
  ...report(part, afterMs),
  systemId: part.systemId ?? AB,
});
const seen = placed({
  gateSystemId: CD,
  pilots: [somePilot],
  shipTypeIds: [1],
  count: 2,
  notes: ["gate"],
});

describe("continueReport", () => {
  it("keeps a report that names its system", () => {
    const line = report({ systemId: CD }, 1000);
    expect(continueReport(seen, line)).toBe(line);
    expect(continueReport(null, line)).toBe(line);
  });

  it("adds ships, names, a count and nv to the last report within 60 seconds", () => {
    const line = report(
      {
        status: "notVisible",
        pilots: [somePilot, pilot(12, "Other Guy")],
        shipTypeIds: [1],
        count: 3,
      },
      CONTINUATION_WINDOW_MS,
    );

    expect(continueReport(seen, line)).toEqual({
      ...seen,
      time: line.time,
      status: "notVisible",
      pilots: [somePilot, pilot(12, "Other Guy")],
      shipTypeIds: [1, 1],
      count: 5,
    });
  });

  it("adds nothing later than 60 seconds, to a clear, or without a report before", () => {
    const ship = report({ shipTypeIds: [1] }, 1000);
    expect(continueReport(seen, report({ count: 1 }, CONTINUATION_WINDOW_MS + 1))).toBeNull();
    expect(continueReport(placed({ status: "clear" }), ship)).toBeNull();
    expect(continueReport(null, ship)).toBeNull();
    expect(continueReport(placed({}, 2000), ship)).toBeNull();
  });

  it("stays within the bounds however many lines are added", () => {
    let joined = seen;
    for (let i = 1; i <= 200; i++) {
      const line = report(
        {
          pilots: [pilot(100 + i, `Pilot ${String(i)}`)],
          shipTypeIds: Array.from({ length: 100 }, () => 1),
          count: 999,
        },
        i * 1000,
      );
      joined = continueReport(joined, line) ?? joined;
    }

    expect(joined.pilots).toHaveLength(REPORT_PILOTS_MAX);
    expect(joined.shipTypeIds).toHaveLength(REPORT_SHIPS_MAX);
    expect(joined.count).toBe(REPORT_COUNT_MAX);
  });

  it("clears the last system on a clr without one, as long as the report can be shown", () => {
    const clr = report({ status: "clear" }, CLEAR_WINDOW_MS);
    expect(continueReport(seen, clr)).toEqual({ ...clr, systemId: AB });
    expect(continueReport(seen, report({ status: "clear" }, CLEAR_WINDOW_MS + 1))).toBeNull();
    expect(continueReport(null, clr)).toBeNull();
  });
});
