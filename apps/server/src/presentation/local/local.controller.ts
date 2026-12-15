import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { LocalAnalyzeResponse } from "@yomawari/shared/local";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  ANALYZE_LOCAL_USECASE_TOKEN,
  type AnalyzeLocalUseCase,
} from "../../application/local/analyze-local.usecase";
import type { LocalViewerAuth } from "../../application/local/local-pilot-lookup.port";
import { LocalSnapshotTooLargeError } from "@yomawari/domain/local/local-snapshot.value";

/** Local analysis endpoints. Knows nothing about HTTP, cookies, or external API shapes. */
@injectable()
export class LocalController {
  constructor(
    @inject(ANALYZE_LOCAL_USECASE_TOKEN) private readonly analyzeLocal: AnalyzeLocalUseCase,
  ) {}

  async analyze(
    body: unknown,
    auth: LocalViewerAuth | null,
  ): Promise<LocalAnalyzeResponse | ApiErrorResponse> {
    const text = extractText(body);
    if (text === null) {
      return apiError("badRequest", "Request body must be an object with a string text field");
    }

    try {
      const assessment = await this.analyzeLocal.execute(text, auth);
      return {
        verdict: assessment.verdict,
        reasons: [...assessment.reasons],
        pilots: assessment.pilots.map((pilot) => ({
          name: pilot.name,
          characterId: pilot.characterId,
          corporationId: pilot.corporationId,
          allianceId: pilot.allianceId,
          corporationName: pilot.corporationName,
          allianceName: pilot.allianceName,
          ticker: pilot.ticker,
          securityStatus: pilot.securityStatus,
          birthday: pilot.birthday === null ? null : pilot.birthday.toISOString(),
          isNpcCorp: pilot.isNpcCorp,
          kills: pilot.kills,
          losses: pilot.losses,
          recentKillCount72h: pilot.recentKillCount72h,
          relation: pilot.relation,
          classification: pilot.classification,
          reasons: [...pilot.reasons],
        })),
        gangs: assessment.gangs.map((gang) => ({
          gangId: gang.gangId,
          memberCount: gang.memberCount,
          matchedNames: [...gang.matchedNames],
          lastSystemId: gang.lastSystemId,
          lastSystemName: gang.lastSystemName,
          lastSeenAt: gang.lastSeenAt.toISOString(),
          lastSource: gang.lastSource,
          capabilities: [...gang.capabilities],
          confidence: gang.confidence,
        })),
        personalized: assessment.personalized,
        analyzedAt: assessment.analyzedAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof LocalSnapshotTooLargeError) {
        return apiError("badRequest", error.message);
      }
      throw error;
    }
  }
}

function extractText(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const candidate = (body as Record<string, unknown>)["text"];
  return typeof candidate === "string" ? candidate : null;
}

export const LOCAL_CONTROLLER_TOKEN = createToken<LocalController>("local.LocalController");
