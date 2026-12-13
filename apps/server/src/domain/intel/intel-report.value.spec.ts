import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  boundReport,
  REPORT_COUNT_MAX,
  REPORT_PILOTS_MAX,
  REPORT_SHIPS_MAX,
  type IntelLine,
  type IntelReport,
} from "./intel-report.value";

describe("IntelLine", () => {
  it("is a report or the reason it is not one", () => {
    const line: IntelLine = { kind: "chat" };

    expect(line.kind).toBe("chat");
  });
});

describe("boundReport", () => {
  const report: IntelReport = {
    time: new Date("2026-01-02T03:04:05Z"),
    systemId: toSystemId(30000001),
    gateSystemId: null,
    status: "sighting",
    pilots: ["Some Pilot"],
    shipTypeIds: [1],
    count: null,
    notes: [],
  };

  it("leaves a report within the bounds as it is", () => {
    expect(boundReport(report)).toEqual(report);
  });

  it("cuts the ships, names and count", () => {
    const bounded = boundReport({
      ...report,
      pilots: Array.from({ length: REPORT_PILOTS_MAX + 1 }, (_, i) => String(i)),
      shipTypeIds: Array.from({ length: REPORT_SHIPS_MAX + 1 }, () => 1),
      count: REPORT_COUNT_MAX + 1,
    });

    expect(bounded.pilots).toHaveLength(REPORT_PILOTS_MAX);
    expect(bounded.shipTypeIds).toHaveLength(REPORT_SHIPS_MAX);
    expect(bounded.count).toBe(REPORT_COUNT_MAX);
  });
});
