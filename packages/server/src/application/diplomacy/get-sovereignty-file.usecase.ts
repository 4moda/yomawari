import { SOVEREIGNTY_FORMAT_VERSION, type SovereigntyFile } from "@yomawari/shared/diplomacy";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";

@injectable()
export class GetSovereigntyFileUseCase {
  constructor(@inject(SOVEREIGNTY_SOURCE_TOKEN) private readonly source: SovereigntySource) {}

  /** Only the systems that someone holds, by system id, so equal answers give equal files. */
  async execute(): Promise<SovereigntyFile> {
    const all = await this.source.fetchSovereigntyMap();
    return {
      formatVersion: SOVEREIGNTY_FORMAT_VERSION,
      sovereignties: all
        .filter(
          ({ allianceId, corporationId, factionId }) =>
            allianceId !== null || corporationId !== null || factionId !== null,
        )
        .sort((a, b) => a.systemId - b.systemId),
    };
  }
}

export const GET_SOVEREIGNTY_FILE_TOKEN = createToken<GetSovereigntyFileUseCase>(
  "diplomacy.GetSovereigntyFileUseCase",
);
