import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { analyzeLocalPilots } from "@yomawari/domain/local/local-analyzer.service";
import type { LocalAssessment } from "@yomawari/domain/local/local-assessment.value";
import { parseLocalSnapshot } from "@yomawari/domain/local/local-snapshot.value";
import {
  LOCAL_PILOT_LOOKUP_TOKEN,
  type LocalPilotLookup,
  type LocalViewerAuth,
} from "./local-pilot-lookup.port";

/**
 * Parses pasted Local chat text, looks up each unique pilot through `LocalPilotLookup`, and
 * produces a `LocalAssessment` with verdict and risk-sorted pilot list.
 */
@injectable()
export class AnalyzeLocalUseCase {
  constructor(
    @inject(LOCAL_PILOT_LOOKUP_TOKEN) private readonly pilotLookup: LocalPilotLookup,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(text: string, auth: LocalViewerAuth | null): Promise<LocalAssessment> {
    const analyzedAt = new Date(this.now().getTime());
    const snapshot = parseLocalSnapshot(text, analyzedAt);
    if (snapshot.names.length === 0) {
      return analyzeLocalPilots([], { personalized: false, analyzedAt });
    }

    const { pilots, gangs, personalized } = await this.pilotLookup.lookupPilots(
      snapshot.names,
      auth,
      analyzedAt,
    );
    return analyzeLocalPilots(pilots, { personalized, analyzedAt, gangs: gangs ?? [] });
  }
}

export const ANALYZE_LOCAL_USECASE_TOKEN = createToken<AnalyzeLocalUseCase>(
  "local.AnalyzeLocalUseCase",
);
