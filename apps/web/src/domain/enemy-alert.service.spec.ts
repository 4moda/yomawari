import { describe, expect, it } from "vitest";
import { ALERT_COOLDOWN_MS, newAlerts, NO_MEMORY } from "./enemy-alert.service";
import type { IntelSighting, Report, ReportPilot, Sighting } from "./report.value";

const pilot = (killmailId: number, seenAt: number): ReportPilot => ({
  characterId: killmailId,
  name: `Pilot ${String(killmailId)}`,
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  shipTypeId: null,
  shipGroupId: null,
  shipName: "Sabre",
  link: `https://zkillboard.com/kill/${String(killmailId)}/`,
  seenAt,
});

const side = (at: number, ...kills: number[]): Sighting => ({
  at,
  count: kills.length,
  ships: [],
  pilots: kills.map((id) => pilot(id, at)),
});

const intel = (at: number, id = String(at)): IntelSighting => ({
  ...side(at),
  id,
  notVisible: false,
});

const report = (systemId: number, said: Partial<Report>): Report => ({
  systemId,
  enemies: null,
  losses: null,
  ...said,
});

// 1 is the character's system, 2 next to it, 5 five jumps away, 6 six.
const distances = new Map([
  [1, 0],
  [2, 1],
  [5, 5],
  [6, 6],
]);
const context = { since: 1000, now: 10_000, distances, maxJumps: 5 };
const systems = (news: readonly { systemId: number }[]) => news.map(({ systemId }) => systemId);

describe("newAlerts", () => {
  it("alerts for new attackers and intel within the range, once", () => {
    const reports = [
      report(1, { enemies: side(2000, 7) }),
      report(5, { intel: intel(3000) }),
      report(6, { enemies: side(2000, 8) }),
    ];

    const first = newAlerts(NO_MEMORY, reports, context);
    expect(systems(first.news)).toEqual([1, 5]);
    expect(first.news.map(({ source, sounds }) => [source, sounds])).toEqual([
      ["killmail", true],
      ["intel", true],
    ]);
    expect(newAlerts(first.memory, reports, context).news).toEqual([]);
  });

  it("says nothing of what was there before, or of enemies who only lost a ship", () => {
    const reports = [
      report(1, { enemies: side(1000, 7) }),
      report(2, { intel: intel(500) }),
      report(5, { losses: side(2000, 9) }),
    ];

    expect(newAlerts(NO_MEMORY, reports, context).news).toEqual([]);
  });

  it("is silent while the place is unknown, and does not make up for it later", () => {
    const reports = [report(1, { enemies: side(2000, 7) })];
    const unknown = newAlerts(NO_MEMORY, reports, { ...context, distances: null });

    expect(unknown.news).toEqual([]);
    expect(newAlerts(unknown.memory, reports, context).news).toEqual([]);
  });

  it("sounds a system again only after the cool-down", () => {
    const first = newAlerts(NO_MEMORY, [report(2, { intel: intel(2000) })], context);
    const soon = newAlerts(first.memory, [report(2, { intel: intel(3000) })], {
      ...context,
      now: context.now + ALERT_COOLDOWN_MS - 1,
    });
    const later = newAlerts(soon.memory, [report(2, { intel: intel(4000) })], {
      ...context,
      now: context.now + ALERT_COOLDOWN_MS,
    });

    expect([first, soon, later].map(({ news }) => news[0]?.sounds)).toEqual([true, false, true]);
  });

  it("makes one alert of a system's new kill and intel: the newer", () => {
    const { news } = newAlerts(
      NO_MEMORY,
      [report(2, { enemies: side(2000, 7), intel: intel(3000) })],
      context,
    );

    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ source: "intel", at: 3000, sounds: true });
  });

  it("is new again only for a killmail not met before", () => {
    const first = newAlerts(NO_MEMORY, [report(2, { enemies: side(2000, 7) })], context);
    const second = newAlerts(first.memory, [report(2, { enemies: side(3000, 7, 8) })], {
      ...context,
      now: context.now + ALERT_COOLDOWN_MS,
    });

    expect(second.news[0]?.side.count).toBe(2);
  });
});

it("lets only individual live links count as new killmail news, even within the same system", () => {
  const at = 3_000;
  const enemies = {
    ...side(at, 7, 8, 9),
    pilots: [pilot(7, 5_000), pilot(8, at), pilot(9, 2_000)],
  };
  const live = new Set([pilot(8, at).link ?? "", pilot(9, at).link ?? ""]);
  const stream = { ...context, liveKillLinks: live, killCutoff: 2_500 };
  const mixed = [report(1, { enemies })];
  const first = newAlerts(NO_MEMORY, mixed, stream);
  expect(first.news).toMatchObject([{ at, sounds: true }]);
  expect(
    newAlerts(first.memory, mixed, {
      ...stream,
      now: stream.now + ALERT_COOLDOWN_MS,
    }).news,
  ).toEqual([]);
  expect(newAlerts(NO_MEMORY, mixed, { ...stream, liveKillLinks: new Set() }).news).toEqual([]);
});
