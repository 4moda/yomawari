import type { IntelReportsResponse } from "@yomawari/shared/intel";
import type { ReportMinutes } from "@yomawari/shared/settings";
import type { ApiResult } from "./api-result.port";

/** The reports of the logged-in character's intel lines. Implemented in infrastructure. */
export interface IntelApi {
  /** React to a verified session proof attaching/ending without waiting for the next report. */
  readonly subscribeToProof?: (listener: () => void) => () => void;
  readonly getProofRevision?: () => number;
  /** Reads the reports of the last `minutes`. */
  reports(minutes: ReportMinutes, characterId?: number): Promise<ApiResult<IntelReportsResponse>>;
}
