import { resolveRelation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import { createIntelDictionary } from "@yomawari/shared/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import { reportsSince } from "@yomawari/shared/domain/intel/intel-board.service";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { IngestEventDto } from "@yomawari/shared/ingest";
import type { IntelReportsResponse } from "@yomawari/shared/intel";
import { LocalIntelBoard } from "../application/local-intel-board.usecase";
import { resolveCharacterNames, type ResolvedPilot } from "./character-names.client";
import type {
  OnVerifiedKillmailSession,
  VerifiedKillmailSession,
} from "./killmail-connection.client";
import { loadViewerStandingFor } from "./system-kills.client";
import { loadShips } from "./ship-file.client";
import { UniverseFileClient } from "./universe-file.client";

type ViewerStanding = Awaited<ReturnType<typeof loadViewerStandingFor>>;

/** Session-local intel. The current login must still own each operation after every await. */
export class LocalIntelClient {
  private board: Promise<LocalIntelBoard> | null = null;
  private generation = 0;
  private standingCache: { until: number; value: ViewerStanding | null } | null = null;
  private loginCreatedAt: string | null = null;
  private proof: VerifiedKillmailSession | null = null;
  private proofRevision = 0;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly proofListeners = new Set<() => void>();
  private pendingStanding: {
    proof: VerifiedKillmailSession;
    promise: Promise<ViewerStanding | null>;
  } | null = null;
  private profiles = new Map<number, ResolvedPilot>();
  private shipNames = new Map<number, string>();
  private shipGroups = new Map<number, number>();

  /** Invalidate all outstanding work whenever the login changes. */
  setSession(createdAt: string | null = null): void {
    this.generation += 1;
    this.loginCreatedAt = createdAt;
    this.setProof(null);
    this.board = null;
    this.profiles = new Map();
    this.shipNames = new Map();
    this.shipGroups = new Map();
  }

  constructor(private readonly currentCharacter: () => number | null) {}

  readonly subscribeToProof = (listener: () => void): (() => void) => {
    this.proofListeners.add(listener);
    return () => {
      this.proofListeners.delete(listener);
    };
  };
  readonly getProofRevision = (): number => this.proofRevision;

  /** Bind the existing socket subscription to this specific local login incarnation. */
  watchSocket(): OnVerifiedKillmailSession {
    const generation = this.generation;
    return (proof) => {
      if (
        generation !== this.generation ||
        proof.createdAt !== this.loginCreatedAt ||
        proof.characterId !== this.currentCharacter() ||
        proof.expiresAt <= Date.now()
      )
        return () => undefined;
      this.setProof(proof);
      return () => {
        if (this.proof === proof) this.setProof(null);
      };
    };
  }

  private setProof(proof: VerifiedKillmailSession | null): void {
    const changed = this.proof !== proof;
    clearTimeout(this.expiryTimer);
    this.proof = proof;
    this.standingCache = null;
    this.pendingStanding = null;
    if (proof !== null) {
      const expire = () => {
        const remaining = proof.expiresAt - Date.now();
        if (remaining <= 0) this.setProof(null);
        else this.expiryTimer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
      };
      expire();
    }
    if (changed) {
      this.proofRevision += 1;
      for (const listener of this.proofListeners) listener();
    }
  }

  private hasProof(proof: VerifiedKillmailSession): boolean {
    return (
      this.proof === proof &&
      proof.characterId === this.currentCharacter() &&
      proof.expiresAt > Date.now()
    );
  }

  private requireOwner(characterId: number) {
    if (this.currentCharacter() !== characterId) throw new Error("Intel owner changed");
    return ownerIdForCharacter(toCharacterId(characterId));
  }

  private getBoard(): Promise<LocalIntelBoard> {
    const generation = this.generation;
    const profiles = this.profiles;
    const shipNames = this.shipNames;
    const shipGroups = this.shipGroups;
    this.board ??= Promise.all([
      new UniverseFileClient().load(AbortSignal.timeout(5000)),
      loadShips(),
    ])
      .then(([universe, ships]) => {
        for (const ship of ships) {
          shipGroups.set(ship.id, ship.groupId);
          const name = ship.names[0];
          if (name) shipNames.set(ship.id, name);
        }
        return new LocalIntelBoard(
          new IntelInterpreter(
            createIntelDictionary(
              universe.systems.map(({ id, name }) => ({ id: toSystemId(id), name })),
              ships,
            ),
          ),
          async (names) => {
            const result = await resolveCharacterNames(names);
            for (const pilot of result.values()) profiles.set(pilot.id, pilot);
            return result;
          },
        );
      })
      .catch((error: unknown) => {
        if (generation === this.generation) this.board = null;
        throw error;
      });
    return this.board;
  }

  async ingest(characterId: number, events: readonly IngestEventDto[]): Promise<void> {
    const generation = this.generation;
    const owner = this.requireOwner(characterId);
    if (events.some((event) => event.characterId !== characterId))
      throw new Error("Intel owner mismatch");
    const board = await this.getBoard();
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
    await board.read(
      owner,
      events
        .filter((event) => event.kind === "chat")
        .map((event) => ({
          channel: event.channel,
          speaker: event.speaker,
          text: event.text,
          time: new Date(event.timestamp),
        })),
    );
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
  }

  private getStanding(characterId: number): Promise<ViewerStanding | null> {
    const proof = this.proof;
    if (proof?.characterId !== characterId || !this.hasProof(proof)) return Promise.resolve(null);
    if (this.pendingStanding?.proof === proof) return this.pendingStanding.promise;
    const promise = this.readStanding(proof).finally(() => {
      if (this.pendingStanding?.promise === promise) this.pendingStanding = null;
    });
    this.pendingStanding = { proof, promise };
    return promise;
  }

  private async readStanding(proof: VerifiedKillmailSession): Promise<ViewerStanding | null> {
    if (this.standingCache !== null && this.standingCache.until > Date.now())
      return this.standingCache.value;
    this.standingCache = null;
    const signal = AbortSignal.timeout(5000);
    const failure = { unauthorized: false, unavailable: false };
    const checkedFetch: typeof fetch = async (...args) => {
      if (!this.hasProof(proof) || failure.unauthorized || failure.unavailable)
        throw new Error("Intel session unavailable");
      try {
        const response = await fetch(...args);
        if (response.status === 401) failure.unauthorized = true;
        if (response.status === 403) failure.unavailable = true;
        return response;
      } catch (error) {
        failure.unavailable = true;
        throw error;
      }
    };
    const value = await loadViewerStandingFor(checkedFetch, proof.characterId, signal);
    if (!this.hasProof(proof)) return null;
    if (failure.unauthorized) {
      this.setProof(null);
      return null;
    }
    // Retain the short retry for a partial or unavailable standing, without caching old relations.
    const standing = failure.unavailable ? null : value;
    this.standingCache = {
      value: standing,
      until: Math.min(proof.expiresAt, Date.now() + (standing?.personalized ? 300_000 : 30_000)),
    };
    return standing;
  }

  async reports(characterId: number, minutes: number): Promise<IntelReportsResponse> {
    const generation = this.generation;
    const owner = this.requireOwner(characterId);
    const board = await this.getBoard();
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
    const proof = this.proof;
    let standing = await this.getStanding(characterId);
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
    if (standing?.characterId !== characterId || proof === null || !this.hasProof(proof))
      standing = null;
    const now = new Date();
    const kept = reportsSince(board.reports(owner), new Date(now.getTime() - minutes * 60_000));
    return {
      observedAt: now.toISOString(),
      personalized: Boolean(
        standing?.personalized &&
        kept.every(({ report }) =>
          report.pilots.every((pilot) => this.profiles.get(pilot.id)?.corporationId != null),
        ),
      ),
      reports: kept
        .map(({ report }) => ({
          systemId: report.systemId,
          gateSystemId: report.gateSystemId,
          reportedAt: report.time.toISOString(),
          status: report.status,
          count: report.count,
          notes: report.notes,
          pilots: report.pilots.map((pilot) => ({
            characterId: pilot.id,
            name: pilot.name,
            corporationId: this.profiles.get(pilot.id)?.corporationId ?? null,
            corporationName: null,
            allianceId: this.profiles.get(pilot.id)?.allianceId ?? null,
            allianceName: null,
            ticker: null,
            friendly:
              standing !== null &&
              resolveRelation(standing.affiliation, standing.lists, {
                characterId: pilot.id,
                corporationId: this.profiles.get(pilot.id)?.corporationId ?? null,
                allianceId: this.profiles.get(pilot.id)?.allianceId ?? null,
              }) === "friendly",
          })),
          ships: [...new Set(report.shipTypeIds)].map((id) => ({
            shipTypeId: id,
            shipGroupId: this.shipGroups.get(id) ?? null,
            shipName: this.shipNames.get(id) ?? null,
            count: report.shipTypeIds.filter((ship) => ship === id).length,
          })),
        }))
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)),
    };
  }
}
