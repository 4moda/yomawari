import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { ContactList } from "@yomawari/domain/diplomacy/contact-list.entity";
import type { Sovereignty } from "@yomawari/domain/diplomacy/sovereignty.entity";
import {
  resolveSovereigntyRelation,
  type ViewerAffiliation,
} from "@yomawari/domain/diplomacy/standing-resolver.service";
import type { Relation } from "@yomawari/domain/diplomacy/standing.value";
import { CONTACTS_SOURCE_TOKEN, type ContactsSource } from "./contacts-source.port";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";

/** Credentials passed in from an authenticated viewer so contacts can be loaded from ESI. */
export interface SovereigntyViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

/** Resolved sovereignty relation for one held solar system. */
export interface SystemSovereigntyRelation {
  readonly systemId: SystemId;
  readonly relation: Relation;
}

/**
 * Output of `GetSovereigntyRelationsUseCase`: only systems with sovereignty, sorted by `systemId`
 * ascending. `personalized` is true only when affiliation and contacts were successfully loaded.
 */
export interface SovereigntyRelationsResult {
  readonly systems: readonly SystemSovereigntyRelation[];
  readonly personalized: boolean;
}

/**
 * Loads the sovereignty map and resolves each held system's standing relation for the viewer
 * (or falls back to all `neutral` with `personalized: false` when unauthenticated or when ESI
 * contacts cannot be loaded).
 */
@injectable()
export class GetSovereigntyRelationsUseCase {
  constructor(
    @inject(SOVEREIGNTY_SOURCE_TOKEN) private readonly sovereigntySource: SovereigntySource,
    @inject(CONTACTS_SOURCE_TOKEN) private readonly contactsSource: ContactsSource,
  ) {}

  async execute(auth: SovereigntyViewerAuth | null): Promise<SovereigntyRelationsResult> {
    const sovereigntyMap = await this.sovereigntySource.fetchSovereigntyMap();
    const held = sovereigntyMap.filter(hasSovereignty).sort((a, b) => a.systemId - b.systemId);

    if (auth === null) {
      return neutralResult(held);
    }

    let affiliation: ViewerAffiliation;
    let contacts: readonly ContactList[];
    try {
      affiliation = await this.contactsSource.fetchAffiliation(auth.characterId);
      contacts = await this.contactsSource.fetchContacts({
        characterId: auth.characterId,
        affiliation,
        accessToken: auth.accessToken,
        scopes: auth.scopes,
      });
    } catch (error) {
      // Never log accessToken; only character id and error message go into the warning.
      console.warn(
        `Could not load diplomacy contacts for character ${String(auth.characterId)}: ${messageOf(error)}`,
      );
      return neutralResult(held);
    }

    return {
      systems: held.map((sov) => ({
        systemId: sov.systemId,
        relation: resolveSovereigntyRelation(affiliation, contacts, sov),
      })),
      personalized: true,
    };
  }
}

function hasSovereignty(sov: Sovereignty): boolean {
  return sov.allianceId !== null || sov.corporationId !== null || sov.factionId !== null;
}

function neutralResult(held: readonly Sovereignty[]): SovereigntyRelationsResult {
  return {
    systems: held.map((sov) => ({ systemId: sov.systemId, relation: "neutral" })),
    personalized: false,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN = createToken<GetSovereigntyRelationsUseCase>(
  "diplomacy.GetSovereigntyRelationsUseCase",
);
