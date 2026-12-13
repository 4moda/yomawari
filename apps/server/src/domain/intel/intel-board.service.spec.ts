import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  keepReport,
  REPORT_KEPT_MS,
  REPORTS_KEPT_MAX,
  reportsSince,
  type KeptReport,
} from "./intel-board.service";
import type { IntelStatus, PlacedReport } from "./intel-report.value";

const AB = toSystemId(30000001);
const CD = toSystemId(30000002);
const now = new Date("2026-01-02T03:00:00Z");

const report = (
  secondsAgo: number,
  status: IntelStatus = "sighting",
  systemId = AB,
): PlacedReport => ({
  time: new Date(now.getTime() - secondsAgo * 1000),
  systemId,
  gateSystemId: null,
  status,
  pilots: [],
  shipTypeIds: [],
  count: null,
  notes: [],
});

const add = (kept: readonly KeptReport[], added: PlacedReport) =>
  keepReport(kept, added, null, now);
const addAll = (...reports: PlacedReport[]) => reports.reduce<KeptReport[]>(add, []);
const all = (kept: readonly KeptReport[]) => kept.map((k) => k.report);

describe("keepReport", () => {
  it("keeps reports for their owner only, and replaces the one a line was added to", () => {
    const first = report(30);
    const other = report(20, "sighting", CD);
    const longer = report(10);

    const kept = keepReport(addAll(first, other), longer, first, now);

    expect(all(kept)).toEqual([other, longer]);
    expect(kept.map((k) => k.scope)).toEqual(["private", "private"]);
  });

  it("removes with clr what was seen there before, and keeps the clr", () => {
    const elsewhere = report(50, "sighting", CD);
    const after = report(5);
    const clear = report(20, "clear");
    const kept = addAll(elsewhere, report(40), report(30, "clear"), report(20), after);

    expect(all(add(kept, clear))).toEqual([elsewhere, after, clear]);
  });

  it("does not add a late line that is older than its system's clr", () => {
    const clear = report(10, "clear");
    const kept = addAll(clear);

    expect(all(add(kept, report(20)))).toEqual([clear]);
    expect(all(add(kept, report(20, "clear")))).toEqual([clear]);
    expect(add(kept, report(20, "sighting", CD))).toHaveLength(2);
  });

  it("drops reports too old to show, and the first added beyond the limit", () => {
    expect(addAll(report(REPORT_KEPT_MS / 1000))).toEqual([]);

    const many = Array.from({ length: REPORTS_KEPT_MAX + 1 }, (_, i) =>
      report(REPORTS_KEPT_MAX - i),
    );
    const kept = addAll(...many);

    expect(all(kept)).toEqual(many.slice(1));
  });
});

describe("reportsSince", () => {
  it("gives the reports of later lines", () => {
    const kept = addAll(report(600), report(60));

    expect(all(reportsSince(kept, new Date(now.getTime() - 300_000)))).toEqual([report(60)]);
  });
});
