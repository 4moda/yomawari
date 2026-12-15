// A recent-kills answer for the map's reports.
export const observedAt = "2026-12-12T12:00:00.000Z";
export const ago = (seconds: number) =>
  new Date(Date.parse(observedAt) - seconds * 1000).toISOString();
// Ship groups: Frigate, Cruiser, Battleship.
const shipNames = new Map([
  [25, "Rifter"],
  [26, "Rupture"],
  [27, "Tempest"],
]);
const shipTypes = new Map([
  [25, 587],
  [26, 629],
  [27, 639],
]);
export const side = (first: number, groups: number[], seconds: number) => ({
  playerCount: groups.length,
  friendlyCount: 0,
  ships: [...new Set(groups)].map((shipGroupId) => ({
    shipGroupId,
    shipTypeId: shipTypes.get(shipGroupId) ?? null,
    shipName: shipNames.get(shipGroupId) ?? null,
    count: groups.filter((other) => other === shipGroupId).length,
    friendlyCount: 0,
  })),
  pilots: groups.map((shipGroupId, i) => ({
    characterId: first + i,
    name: `Pilot ${String(first + i)}`,
    corporationId: 98000001,
    corporationName: "Some Corporation",
    allianceId: i === 1 ? null : 99000001,
    allianceName: i === 1 ? null : "Some Alliance",
    ticker: i === 1 ? "SOMEC" : "SOMEA",
    shipTypeId: shipTypes.get(shipGroupId) ?? null,
    shipGroupId,
    shipName: shipNames.get(shipGroupId) ?? null,
    killmailId: first + i,
    lastSeenAt: ago(seconds),
    friendly: false,
  })),
});
export const report = (
  systemId: number,
  attackers: ReturnType<typeof side>,
  losses: ReturnType<typeof side>,
) => ({
  killmailId: systemId,
  systemId,
  occurredAt: ago(150),
  victimCharacterId: null,
  victimName: null,
  victimCorporationName: null,
  victimAllianceId: null,
  victimAllianceName: null,
  victimShipTypeId: null,
  victimShipGroupId: null,
  victimShipName: null,
  killCount: 1,
  newestKillAt: ago(150),
  attackers,
  losses: { ...losses, latestAt: null },
});
export const nobody = side(1, [], 0);

/**
 * The kills behind reports: each listed loss, by the report's attackers. A report without losses
 * gets one victim, a friend: friends are not in the reports, but their losses are in the feed.
 */
export const recordsOf = (kills: readonly ReturnType<typeof report>[]) =>
  kills.flatMap(({ systemId, attackers, losses }) => {
    const friend = {
      ...side(900, [25], 0).pilots[0],
      characterId: systemId,
      name: "Some Friend",
      lastSeenAt: attackers.pilots[0]?.lastSeenAt,
    };
    const victims = losses.pilots.length > 0 ? losses.pilots : [friend];
    return victims.map((victim, i) => ({
      killmailId: systemId * 100 + i,
      systemId,
      occurredAt: attackers.pilots[0]?.lastSeenAt ?? victim.lastSeenAt,
      // The first pilot to lose a ship lost the pod too.
      pod:
        losses.pilots.length > 0 && i === 0
          ? { killmailId: systemId * 100 + 99, occurredAt: ago(60), totalValue: 35_000_000 }
          : null,
      victim: {
        ...victim,
        standing: losses.pilots.length === 0 ? "friendly" : (["terrible", "bad"][i] ?? "neutral"),
      },
      attackers: {
        playerCount: attackers.playerCount,
        friendlyCount: 0,
        ships: attackers.ships,
        pilots: attackers.pilots.slice(0, 5),
      },
    }));
  });
export const answer = (kills: readonly ReturnType<typeof report>[]) => ({
  since: ago(30 * 60),
  truncated: false,
  personalized: true,
  observedAt,
  kills,
  records: recordsOf(kills),
  recordsTruncated: false,
});
