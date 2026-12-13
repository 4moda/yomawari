import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";
import {
  createGangExpired,
  createGangMoved,
  createGangSighted,
  type GangEvent,
} from "./gang-events.event";
import { DEFAULT_GANG_POLICY, type GangPolicy } from "./gang-policy.value";
import {
  createGang,
  createSighting,
  isGangExpired,
  type Capability,
  type Gang,
  type Sighting,
  type SightingSource,
} from "./gang.entity";

/** One killmail, intel, or local sighting linking co-occurring player characters. */
export interface GangObservation {
  readonly systemId: SystemId;
  readonly observedAt: Date;
  readonly source: SightingSource;
  readonly memberIds: readonly CharacterId[];
  readonly capabilities: readonly Capability[];
}

/** Output of `detectGangs`: active gangs sorted newest-first plus emitted lifecycle events. */
export interface GangDetectionResult {
  readonly gangs: readonly Gang[];
  readonly events: readonly GangEvent[];
}

/**
 * Detects and tracks gangs from observations within `policy.memoryWindowMs` (domain service
 * `GangDetector` in docs/domain/gang-rules.md):
 * - Any two pilots appearing together in one observation are connected (Union-Find).
 * - Non-expired `previousGangs` are preserved and merged when new observations overlap them.
 * - Connected components with at least `policy.minMembers` unique pilots form active `Gang`s.
 * - Emits `GangSighted`, `GangMoved`, and `GangExpired` against `previousGangs`.
 * - Active gangs are returned sorted by `lastSeen.observedAt` descending.
 */
export function detectGangs(
  observations: readonly GangObservation[],
  now: Date,
  policy: GangPolicy = DEFAULT_GANG_POLICY,
  previousGangs: readonly Gang[] = [],
): GangDetectionResult {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) {
    throw new RangeError("now must be a valid Date");
  }
  const cutoffMs = nowMs - policy.memoryWindowMs;

  const events: GangEvent[] = [];
  const activePrevGangs: Gang[] = [];
  const expiredPrevGangs: Gang[] = [];
  for (const prev of previousGangs) {
    if (isGangExpired(prev, now, policy)) {
      expiredPrevGangs.push(prev);
    } else {
      activePrevGangs.push(prev);
    }
  }

  const activeObservations = observations.filter(
    (obs) =>
      Number.isFinite(obs.observedAt.getTime()) &&
      obs.observedAt.getTime() > cutoffMs &&
      obs.memberIds.length > 0,
  );

  // Union-Find over all CharacterIds appearing in non-expired previous gangs or active observations.
  const uf = new UnionFind<CharacterId>();
  const linkMembers = (ids: readonly CharacterId[]): void => {
    const first = ids[0];
    if (first === undefined) return;
    uf.add(first);
    for (let i = 1; i < ids.length; i += 1) {
      const member = ids[i];
      if (member !== undefined) {
        uf.add(member);
        uf.union(first, member);
      }
    }
  };

  for (const prev of activePrevGangs) {
    linkMembers(prev.members);
  }
  for (const obs of activeObservations) {
    linkMembers(obs.memberIds);
  }

  // Group members, sightings, capabilities, and matched previous gangs by component root.
  interface ComponentBucket {
    readonly members: Set<CharacterId>;
    readonly sightingsByKey: Map<string, Sighting>;
    readonly capabilities: Set<Capability>;
    readonly matchedPrev: Gang[];
  }

  const buckets = new Map<CharacterId, ComponentBucket>();
  const bucketOf = (memberId: CharacterId): ComponentBucket => {
    const root = uf.find(memberId);
    let bucket = buckets.get(root);
    if (bucket === undefined) {
      bucket = {
        members: new Set<CharacterId>(),
        sightingsByKey: new Map<string, Sighting>(),
        capabilities: new Set<Capability>(),
        matchedPrev: [],
      };
      buckets.set(root, bucket);
    }
    return bucket;
  };

  const addSighting = (bucket: ComponentBucket, sighting: Sighting): void => {
    if (sighting.observedAt.getTime() <= cutoffMs) return;
    const key = `${String(sighting.systemId)}|${String(sighting.observedAt.getTime())}|${sighting.source}`;
    if (!bucket.sightingsByKey.has(key)) {
      bucket.sightingsByKey.set(key, sighting);
    }
  };

  for (const prev of activePrevGangs) {
    const first = prev.members[0];
    if (first === undefined) continue;
    const bucket = bucketOf(first);
    bucket.matchedPrev.push(prev);
    for (const member of prev.members) bucket.members.add(member);
    for (const sighting of prev.sightings) addSighting(bucket, sighting);
    for (const cap of prev.capabilities) bucket.capabilities.add(cap);
  }

  for (const obs of activeObservations) {
    const first = obs.memberIds[0];
    if (first === undefined) continue;
    const bucket = bucketOf(first);
    for (const member of obs.memberIds) bucket.members.add(member);
    addSighting(
      bucket,
      createSighting({
        systemId: obs.systemId,
        observedAt: obs.observedAt,
        source: obs.source,
      }),
    );
    for (const cap of obs.capabilities) bucket.capabilities.add(cap);
  }

  // Expired previous gangs emit GangExpired.
  for (const prev of expiredPrevGangs) {
    events.push(createGangExpired(prev, now));
  }

  const usedIds = new Set<string>(previousGangs.map((g) => g.id));
  const gangs: Gang[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.members.size < policy.minMembers) continue;
    if (bucket.sightingsByKey.size === 0) continue;

    const sortedMembers = [...bucket.members].sort((a, b) => a - b);
    const primaryPrev = pickPrimaryPreviousGang(bucket.matchedPrev);
    const id = primaryPrev !== null ? primaryPrev.id : allocateGangId(sortedMembers, usedIds);
    usedIds.add(id);

    const gang = createGang(
      {
        id,
        members: sortedMembers,
        sightings: [...bucket.sightingsByKey.values()],
        capabilities: [...bucket.capabilities],
      },
      policy,
    );
    gangs.push(gang);

    if (primaryPrev === null) {
      events.push(createGangSighted(gang, gang.lastSeen.observedAt));
    } else if (gang.lastSeen.systemId !== primaryPrev.lastSeen.systemId) {
      events.push(
        createGangMoved(
          gang,
          primaryPrev.lastSeen.systemId,
          gang.lastSeen.systemId,
          gang.lastSeen.observedAt,
        ),
      );
    } else if (
      gang.lastSeen.observedAt.getTime() > primaryPrev.lastSeen.observedAt.getTime() ||
      gang.members.length > primaryPrev.members.length ||
      gang.sightings.length > primaryPrev.sightings.length
    ) {
      events.push(createGangSighted(gang, gang.lastSeen.observedAt));
    }
  }

  gangs.sort((a, b) => {
    const timeDiff = b.lastSeen.observedAt.getTime() - a.lastSeen.observedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    const sizeDiff = b.members.length - a.members.length;
    if (sizeDiff !== 0) return sizeDiff;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return Object.freeze({
    gangs: Object.freeze(gangs),
    events: Object.freeze(events),
  });
}

function pickPrimaryPreviousGang(matched: readonly Gang[]): Gang | null {
  if (matched.length === 0) return null;
  const sorted = [...matched].sort((a, b) => {
    const sizeDiff = b.members.length - a.members.length;
    if (sizeDiff !== 0) return sizeDiff;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  return sorted[0] ?? null;
}

function allocateGangId(
  sortedMembers: readonly CharacterId[],
  usedIds: ReadonlySet<string>,
): string {
  const base = `gang-${String(sortedMembers[0])}`;
  if (!usedIds.has(base)) return base;
  let suffix = 2;
  while (usedIds.has(`${base}-${String(suffix)}`)) {
    suffix += 1;
  }
  return `${base}-${String(suffix)}`;
}

class UnionFind<T> {
  private readonly parent = new Map<T, T>();

  add(item: T): void {
    if (!this.parent.has(item)) {
      this.parent.set(item, item);
    }
  }

  find(item: T): T {
    let root = item;
    let next = this.parent.get(root);
    while (next !== undefined && next !== root) {
      root = next;
      next = this.parent.get(root);
    }
    let current = item;
    while (current !== root) {
      const parent = this.parent.get(current);
      if (parent === undefined) break;
      this.parent.set(current, root);
      current = parent;
    }
    return root;
  }

  union(a: T, b: T): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) {
      this.parent.set(rootB, rootA);
    }
  }
}
