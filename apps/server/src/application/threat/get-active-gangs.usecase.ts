import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { detectGangs } from "@yomawari/domain/threat/gang-detector.service";
import { DEFAULT_GANG_POLICY, type GangPolicy } from "@yomawari/domain/threat/gang-policy.value";
import {
  gangConfidence,
  type Capability,
  type GangId,
  type SightingSource,
} from "@yomawari/domain/threat/gang.entity";
import { observationOfIntel } from "@yomawari/domain/threat/intel-observation.service";
import {
  observationOfKill,
  playerShipTypeIds,
  type IsFriend,
} from "@yomawari/domain/threat/kill-observation.service";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import {
  GANG_FRIEND_SOURCE_TOKEN,
  type GangFriendSource,
  type GangViewer,
} from "./gang-friend-source.port";
import { GANG_INTEL_SOURCE_TOKEN, type GangIntelSource } from "./gang-intel-source.port";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";
import { GANG_SHIP_SOURCE_TOKEN, type GangShipSource } from "./gang-ship-source.port";

/** One sighting enriched with its solar system name. */
export interface ActiveGangSighting {
  readonly systemId: SystemId;
  readonly systemName: string | null;
  readonly observedAt: Date;
  readonly source: SightingSource;
}

/** Active gang enriched with system names and current confidence score. */
export interface ActiveGang {
  readonly id: GangId;
  readonly members: readonly CharacterId[];
  readonly memberCount: number;
  readonly lastSystemId: SystemId;
  readonly lastSystemName: string | null;
  readonly lastSeenAt: Date;
  readonly lastSource: SightingSource;
  readonly capabilities: readonly Capability[];
  readonly confidence: number;
  readonly sightings: readonly ActiveGangSighting[];
}

/** Output of `GetActiveGangsUseCase`. */
export interface ActiveGangsResult {
  readonly gangs: readonly ActiveGang[];
  readonly observedAt: Date;
}

/**
 * Fetches recent kills within `policy.memoryWindowMs` and, for a logged-in viewer, the sightings
 * of their own intel, runs `detectGangs` on what they show (`observationOfKill`,
 * `observationOfIntel`), and enriches each active gang with solar system names and confidence.
 * The viewer's friends are never members. Intel is used only when the viewer's contacts could be
 * read, so that a friend named in it cannot become a member. Nothing is kept between calls, so one
 * viewer's intel cannot reach another's gangs. Rejects when the kill source fails, so that missing data does not look like "no gangs".
 */
@injectable()
export class GetActiveGangsUseCase {
  constructor(
    @inject(GANG_KILL_SOURCE_TOKEN) private readonly killSource: GangKillSource,
    @inject(GANG_SHIP_SOURCE_TOKEN) private readonly shipSource: GangShipSource,
    @inject(THREAT_SYSTEM_NAME_LOOKUP_TOKEN) private readonly systemNameLookup: SystemNameLookup,
    @inject(GANG_INTEL_SOURCE_TOKEN) private readonly intelSource: GangIntelSource,
    @inject(GANG_FRIEND_SOURCE_TOKEN) private readonly friendSource: GangFriendSource,
    private readonly policy: GangPolicy = DEFAULT_GANG_POLICY,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(viewer: GangViewer | null): Promise<ActiveGangsResult> {
    const observedAt = new Date(this.now().getTime());
    const since = new Date(observedAt.getTime() - this.policy.memoryWindowMs);

    const [kills, friends] = await Promise.all([
      this.killSource.fetchKills(since),
      this.friendSource.friendsOf(viewer),
    ]);
    // The viewer counts too: in an NPC corporation they are not their own friend by affiliation.
    const isFriend: IsFriend = (player) =>
      player.characterId === viewer?.characterId || friends.relationOf(player) === "friendly";
    const intel =
      viewer === null || !friends.personalized
        ? []
        : await this.intelSource.fetchIntel(ownerIdForCharacter(viewer.characterId));
    // Killmails and intel carry only the ship type, and the role follows from its group.
    const groups = await this.shipSource.resolveShipGroups([
      ...new Set([...playerShipTypeIds(kills), ...intel.flatMap((i) => i.shipTypeIds)]),
    ]);
    const roleOf = (shipTypeId: number): string | undefined => {
      const groupId = groups.get(shipTypeId);
      return groupId === undefined ? undefined : this.shipSource.roleOfShipGroup(groupId);
    };
    const fromKills = kills.map((kill) => observationOfKill(kill, roleOf, isFriend));
    // Who is in a gang without any intel: only they are trusted by a name of one word.
    const killGangMembers = new Set(
      detectGangs(fromKills, observedAt, this.policy).gangs.flatMap((gang) => gang.members),
    );
    const observations = [
      ...fromKills,
      ...intel.map((sighting) =>
        observationOfIntel(sighting, roleOf, isFriend, (id) => killGangMembers.has(id)),
      ),
    ];
    const { gangs } = detectGangs(observations, observedAt, this.policy);

    return {
      gangs: gangs.map((gang) => ({
        id: gang.id,
        members: gang.members,
        memberCount: gang.members.length,
        lastSystemId: gang.lastSeen.systemId,
        lastSystemName: this.systemNameLookup.findSystemName(gang.lastSeen.systemId),
        lastSeenAt: gang.lastSeen.observedAt,
        lastSource: gang.lastSeen.source,
        capabilities: gang.capabilities,
        confidence: gangConfidence(gang.lastSeen.observedAt, observedAt, this.policy),
        sightings: gang.sightings.map((sighting) => ({
          systemId: sighting.systemId,
          systemName: this.systemNameLookup.findSystemName(sighting.systemId),
          observedAt: sighting.observedAt,
          source: sighting.source,
        })),
      })),
      observedAt,
    };
  }
}

export const GET_ACTIVE_GANGS_USECASE_TOKEN = createToken<GetActiveGangsUseCase>(
  "threat.GetActiveGangsUseCase",
);
