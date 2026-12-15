import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { ALLIANCE_SOURCE_TOKEN, type AllianceSource } from "./alliance-source.port";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";

export interface SovereigntyHolder {
  readonly allianceId: number;
  readonly name: string;
  readonly ticker: string;
}

/** The alliance that holds one system, by name; null when none does. */
@injectable()
export class GetSovereigntyHolderUseCase {
  constructor(
    @inject(SOVEREIGNTY_SOURCE_TOKEN) private readonly sovereigntySource: SovereigntySource,
    @inject(ALLIANCE_SOURCE_TOKEN) private readonly allianceSource: AllianceSource,
  ) {}

  async execute(systemId: SystemId): Promise<SovereigntyHolder | null> {
    const map = await this.sovereigntySource.fetchSovereigntyMap();
    const allianceId = map.find((entry) => entry.systemId === systemId)?.allianceId ?? null;
    if (allianceId === null) return null;
    const { name, ticker } = await this.allianceSource.fetchAlliance(allianceId);
    return { allianceId, name, ticker };
  }
}

export const GET_SOVEREIGNTY_HOLDER_USECASE_TOKEN = createToken<GetSovereigntyHolderUseCase>(
  "diplomacy.GetSovereigntyHolderUseCase",
);
