import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import { INTEL_MINUTES_PARAM, type IntelReportsResponse } from "@yomawari/shared/intel";
import { REPORT_MINUTES_CHOICES, REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import {
  GET_INTEL_REPORTS_USECASE_TOKEN,
  type GetIntelReportsUseCase,
} from "../../application/intel/get-intel-reports.usecase";
import type { IntelViewer } from "../../application/intel/intel-friend-source.port";

/** Reading the logged-in character's intel reports. Knows nothing about HTTP. */
@injectable()
export class IntelController {
  constructor(
    @inject(GET_INTEL_REPORTS_USECASE_TOKEN) private readonly getReports: GetIntelReportsUseCase,
  ) {}

  /** `characterId` is the session's: it alone decides whose reports are given. */
  async reports(
    query: Readonly<Record<string, string>>,
    characterId: CharacterId,
    viewer: IntelViewer | null,
  ): Promise<IntelReportsResponse | ApiErrorResponse> {
    const text = query[INTEL_MINUTES_PARAM] ?? String(REPORT_MINUTES_DEFAULT);
    const minutes = REPORT_MINUTES_CHOICES.find((choice) => String(choice) === text);
    if (minutes === undefined) {
      return apiError(
        "badRequest",
        `${INTEL_MINUTES_PARAM} must be one of: ${REPORT_MINUTES_CHOICES.join(", ")}`,
      );
    }
    const { reports, personalized, observedAt } = await this.getReports.execute(
      ownerIdForCharacter(characterId),
      viewer,
      minutes,
    );
    return {
      reports: reports.map(({ time, ...report }) => ({
        ...report,
        reportedAt: time.toISOString(),
      })),
      personalized,
      observedAt: observedAt.toISOString(),
    };
  }
}

export const INTEL_CONTROLLER_TOKEN = createToken<IntelController>("intel.IntelController");
