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
import { z } from "zod";
import { loadViewerStandingFor } from "./system-kills.client";
import { loadShips } from "./ship-file.client";
import { UniverseFileClient } from "./universe-file.client";

const sessionResponse = z.object({
  session: z
    .object({
      characterId: z.number().int().positive(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      scopes: z.array(z.string()),
    })
    .nullable(),
  selectionGeneration: z.number().optional(),
});
type ViewerStanding = Awaited<ReturnType<typeof loadViewerStandingFor>>;

/** Session-local intel. The current login must still own each operation after every await. */
export class LocalIntelClient {
  private board: Promise<LocalIntelBoard> | null = null;
  private generation = 0;
  private standingCache: { key: string; until: number; value: ViewerStanding } | null = null;
  private pendingStanding: Promise<ViewerStanding | null> | null = null;
  private profiles = new Map<number, ResolvedPilot>();
  private shipNames = new Map<number, string>();
  private shipGroups = new Map<number, number>();

  /** Invalidate all outstanding work whenever the login changes. */
  setSession(): void {
    this.generation += 1;
    this.standingCache = null;
    this.pendingStanding = null;
    this.board = null;
    this.profiles = new Map();
    this.shipNames = new Map();
    this.shipGroups = new Map();
  }

  constructor(private readonly currentCharacter: () => number | null) {}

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
    if (this.pendingStanding) return this.pendingStanding;
    const generation = this.generation;
    const pending = this.readStanding(characterId, generation).finally(() => {
      if (this.pendingStanding === pending) this.pendingStanding = null;
    });
    this.pendingStanding = pending;
    return pending;
  }

  private async readStanding(
    characterId: number,
    generation: number,
  ): Promise<ViewerStanding | null> {
    try {
      const signal = AbortSignal.timeout(5000);
      // Keep server-side session validation on each cycle; cached diplomacy is not authentication.
      const response = await fetch("/api/v1/sessions/current", { signal });
      if (!response.ok) throw new Error("Intel session unavailable");
      const { session, selectionGeneration } = sessionResponse.parse(await response.json());
      if (
        !session ||
        session.characterId !== characterId ||
        Date.parse(session.expiresAt) <= Date.now()
      )
        throw new Error("Intel session unavailable");
      this.requireOwner(characterId);
      if (generation !== this.generation) return null;
      const key = JSON.stringify([
        session.characterId,
        session.createdAt,
        session.expiresAt,
        [...session.scopes].sort(),
        selectionGeneration,
      ]);
      if (this.standingCache?.key === key && this.standingCache.until > Date.now())
        return this.standingCache.value;
      this.standingCache = null;
      const value = await loadViewerStandingFor(fetch, characterId, signal);
      this.requireOwner(characterId);
      if (generation !== this.generation || Date.parse(session.expiresAt) <= Date.now())
        return null;
      // Match Feed's bounded refresh/retry cadence; partial data must not become a five-minute failure.
      this.standingCache = {
        key,
        value,
        until: Math.min(
          Date.parse(session.expiresAt),
          Date.now() + (value.personalized ? 300_000 : 30_000),
        ),
      };
      return value;
    } catch {
      if (generation === this.generation) this.standingCache = null;
      return null; // Local reports remain useful without trusted standings.
    }
  }
  async reports(characterId: number, minutes: number): Promise<IntelReportsResponse> {
    const generation = this.generation;
    const owner = this.requireOwner(characterId);
    const board = await this.getBoard();
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
    let standing = await this.getStanding(characterId);
    this.requireOwner(characterId);
    if (generation !== this.generation) throw new Error("Intel session changed");
    if (standing?.characterId !== characterId) standing = null;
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
