// A latest.json killmail file for the map's reports and the feed.
export const observedAt = "2026-12-12T12:00:00.000Z";
export const ago = (seconds: number) =>
  new Date(Date.parse(observedAt) - seconds * 1000).toISOString();

// Ship groups: Frigate, Cruiser, Battleship, Capsule.
const shipNames = new Map([
  [25, "Rifter"],
  [26, "Rupture"],
  [27, "Tempest"],
  [29, "Capsule"],
]);
const shipTypes = new Map([
  [25, 587],
  [26, 629],
  [27, 639],
  [29, 670],
]);

export interface FileParticipant {
  readonly characterId: number | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
}

export interface FileKillmail {
  readonly id: number;
  readonly sequence: number;
  readonly systemId: number;
  readonly occurredAt: string;
  readonly publishedAt: string;
  readonly addedAt: string;
  readonly totalValue: number;
  readonly victim: FileParticipant;
  readonly attackers: readonly FileParticipant[];
}

export interface SideSpec {
  readonly seconds: number;
  readonly pilots: readonly FileParticipant[];
}

/** Enemy pilots (not in the viewer's corporation 98000001). */
export const side = (first: number, groups: number[], seconds: number): SideSpec => ({
  seconds,
  pilots: groups.map((shipGroupId, i) => ({
    characterId: first + i,
    corporationId: 98000002,
    allianceId: i === 1 ? null : 99000001,
    shipTypeId: shipTypes.get(shipGroupId) ?? null,
    shipGroupId,
  })),
});

export const nobody: SideSpec = side(1, [], 0);

export interface SystemReportSpec {
  readonly systemId: number;
  readonly attackers: SideSpec;
  readonly losses: SideSpec;
}

export const report = (
  systemId: number,
  attackers: SideSpec,
  losses: SideSpec,
): SystemReportSpec => ({
  systemId,
  attackers,
  losses,
});

/**
 * Builds a `/killmails/v1/latest.json` payload from system report specs plus any extra killmails.
 * A system with attackers and no enemy losses gets one friendly victim (viewer's corp 98000001),
 * so that the attackers appear on the map and the friend's loss appears in the feed.
 */
export function latestFile(
  reports: readonly SystemReportSpec[],
  options: {
    readonly extraKills?: readonly FileKillmail[];
    readonly blockedUntil?: string | null;
    readonly since?: string;
    /** Who did the losses of a report without attackers. By nobody, they are not shown. */
    readonly lossesBy?: readonly FileParticipant[];
  } = {},
) {
  const names: Record<string, string> = {
    "587": "Rifter",
    "629": "Rupture",
    "639": "Tempest",
    "670": "Capsule",
    "29340": "Osprey Navy Issue",
    "98000001": "Friend Corporation",
    "98000002": "Some Corporation",
    "99000001": "Some Alliance",
    "99000002": "Friend Alliance",
  };
  const tickers: Record<string, string> = {
    "98000001": "SOMEA",
    "98000002": "SOMEC",
    "99000001": "SOMEA",
    "99000002": "FRND",
  };
  const killmails: FileKillmail[] = [];
  let seq = 1;

  const registerNames = (who: FileParticipant, customName?: string) => {
    if (who.characterId !== null && names[String(who.characterId)] === undefined) {
      names[String(who.characterId)] = customName ?? `Pilot ${String(who.characterId)}`;
    }
    if (who.shipTypeId !== null && who.shipGroupId !== null) {
      const shipName = shipNames.get(who.shipGroupId);
      if (shipName !== undefined) names[String(who.shipTypeId)] ??= shipName;
    }
  };

  reports.forEach(({ systemId, attackers, losses }, reportIndex) => {
    const baseId = (reports.length - reportIndex) * 1000;
    for (const attacker of attackers.pilots) registerNames(attacker);
    if (losses.pilots.length === 0) {
      const friend: FileParticipant = {
        characterId: systemId,
        corporationId: 98000001,
        allianceId: null,
        shipTypeId: 587,
        shipGroupId: 25,
      };
      registerNames(friend, "Some Friend");
      const time = ago(attackers.seconds);
      killmails.push({
        id: baseId,
        sequence: seq++,
        systemId,
        occurredAt: time,
        publishedAt: time,
        addedAt: time,
        totalValue: 10_000_000,
        victim: friend,
        attackers: attackers.pilots,
      });
    } else {
      losses.pilots.forEach((victim, i) => {
        registerNames(victim);
        const time = attackers.pilots.length > 0 ? ago(attackers.seconds) : ago(losses.seconds);
        killmails.push({
          id: baseId + i,
          sequence: seq++,
          systemId,
          occurredAt: time,
          publishedAt: time,
          addedAt: time,
          totalValue: 10_000_000,
          victim,
          attackers: attackers.pilots.length > 0 ? attackers.pilots : (options.lossesBy ?? []),
        });
        // The first pilot to lose a ship lost the pod too.
        if (i === 0) {
          const podTime = ago(Math.min(60, losses.seconds));
          killmails.push({
            id: baseId + 99,
            sequence: seq++,
            systemId,
            occurredAt: podTime,
            publishedAt: podTime,
            addedAt: podTime,
            totalValue: 35_000_000,
            victim: { ...victim, shipTypeId: 670, shipGroupId: 29 },
            attackers: [],
          });
        }
      });
    }
  });

  for (const extra of options.extraKills ?? []) {
    registerNames(extra.victim);
    for (const attacker of extra.attackers) registerNames(attacker);
    killmails.push({ ...extra, sequence: seq++ });
  }

  return {
    v: 1,
    generatedAt: observedAt,
    lastSequence: seq - 1,
    names,
    tickers,
    killmails,
    coverage: {
      since: options.since ?? ago(30 * 60),
      collectingSince: options.since ?? ago(30 * 60),
      updatedAt: observedAt,
      caughtUp: true,
      blockedUntil: options.blockedUntil ?? null,
      gaps: [],
    },
  };
}
