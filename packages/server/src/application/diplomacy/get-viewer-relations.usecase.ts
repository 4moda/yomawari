import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { ContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import {
  resolveRelation,
  resolveStandingBand,
  type StandingTarget,
  type ViewerAffiliation,
} from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { Relation, StandingBand } from "@yomawari/shared/domain/diplomacy/standing.value";
import { adoptContacts, CONTACTS_SOURCE_TOKEN, type ContactsSource } from "./contacts-source.port";

/** The logged-in viewer, to read their contacts with. */
export interface RelationViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export interface ViewerRelations {
  relationOf(target: StandingTarget): Relation;
  bandOf(target: StandingTarget): StandingBand;
  /** True only when the viewer's affiliation and adopted contacts were loaded. */
  readonly personalized: boolean;
}

/**
 * The viewer's relations to other players, for the contexts that ask about many of them. Never
 * rejects: without a viewer everyone is neutral; when the contacts cannot be read or personal
 * contacts are forbidden, only the own corporation and alliance are friendly, if those are known.
 */
@injectable()
export class GetViewerRelationsUseCase {
  constructor(@inject(CONTACTS_SOURCE_TOKEN) private readonly contactsSource: ContactsSource) {}

  async execute(auth: RelationViewerAuth | null): Promise<ViewerRelations> {
    let affiliation: ViewerAffiliation = { corporationId: null, allianceId: null };
    let contacts: readonly ContactList[] = [];
    let personalized = false;
    if (auth !== null) {
      try {
        affiliation = await this.contactsSource.fetchAffiliation(auth.characterId);
        const fetched = await this.contactsSource.fetchContacts({
          characterId: auth.characterId,
          affiliation,
          accessToken: auth.accessToken,
          scopes: auth.scopes,
        });
        const adopted = adoptContacts(fetched);
        if (adopted.accepted) {
          contacts = adopted.lists;
          personalized = adopted.personalized;
        } else {
          // Never log accessToken; only character id and rejection reason go into the warning.
          console.warn(
            `Could not load diplomacy contacts for character ${String(auth.characterId)}: ${adopted.reason}`,
          );
        }
      } catch (error) {
        // Never log accessToken; only character id and error message go into the warning.
        console.warn(
          `Could not load diplomacy contacts for character ${String(auth.characterId)}: ${messageOf(error)}`,
        );
      }
    }
    return {
      relationOf: (target) => resolveRelation(affiliation, contacts, target),
      bandOf: (target) => resolveStandingBand(affiliation, contacts, target),
      personalized,
    };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const GET_VIEWER_RELATIONS_USECASE_TOKEN = createToken<GetViewerRelationsUseCase>(
  "diplomacy.GetViewerRelationsUseCase",
);
