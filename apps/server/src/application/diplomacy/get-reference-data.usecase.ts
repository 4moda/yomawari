import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ALLIANCE_SOURCE_TOKEN, type AllianceSource } from "./alliance-source.port";
import { CONTACTS_SOURCE_TOKEN, type ContactsSource } from "./contacts-source.port";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";
import { PILOT_PROFILE_SOURCE_TOKEN, type PilotProfileSource } from "./pilot-profile-source.port";

@injectable()
export class GetReferenceDataUseCase {
  constructor(
    @inject(PILOT_PROFILE_SOURCE_TOKEN) private readonly pilots: PilotProfileSource,
    @inject(CONTACTS_SOURCE_TOKEN) private readonly contacts: ContactsSource,
    @inject(ALLIANCE_SOURCE_TOKEN) private readonly alliances: AllianceSource,
    @inject(SOVEREIGNTY_SOURCE_TOKEN) private readonly sovereignty: SovereigntySource,
  ) {}

  profile(characterId: CharacterId) {
    return this.pilots.fetchPilotProfileStrict(characterId);
  }

  async contactLists(auth: {
    characterId: CharacterId;
    accessToken: string;
    scopes: readonly string[];
  }) {
    const affiliation = await this.contacts.fetchAffiliation(auth.characterId);
    return this.contacts.fetchContacts({ ...auth, affiliation });
  }

  async allianceNames(ids: readonly number[]) {
    return Promise.all(
      ids.map(async (id) => ({ id, ...(await this.alliances.fetchAlliance(id)) })),
    );
  }

  async sovereignties() {
    return (await this.sovereignty.fetchSovereigntyMap()).filter(
      (item) => item.allianceId !== null || item.corporationId !== null || item.factionId !== null,
    );
  }
}

export const GET_REFERENCE_DATA_TOKEN = createToken<GetReferenceDataUseCase>(
  "diplomacy.GetReferenceDataUseCase",
);
